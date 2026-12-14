import type { CustomerSummary, KnockOffResult, Opening, OutRow, RawRow } from "./types";

const cents = (n: number) => Math.round(n * 100);
const money = (c: number) => c / 100;
const key = (d: string | null) => d ?? "9999-12-31";
const isOpening = (r: RawRow) => r.source === "opening" || !!r.isOB; // saved carry-forward or file opening balance

const normText = (s: unknown) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
/** Credit documents that must first be adjusted against their own invoice. */
const isSalesReturn = (r: RawRow) => normText(r.docType) === "creditnotesalesreturn";
/** Comparable form of an invoice number / reference (text compare; "123.0" == "123"). */
/** Reference shown in the output for a credit: only Credit Note Sales Return carries one. */
const shownRef = (r: RawRow) => (isSalesReturn(r) ? String(r.saleReturnRef ?? "").trim() : "");
const refKey = (s: unknown) => String(s ?? "").trim().replace(/\.0+$/, "").toLowerCase();

/**
 * Knock-off rules (per customer):
 *  - Items = saved opening balance (if any) + newly uploaded rows.
 *  - FOR SORTING = 1  -> debit items; an Opening Balance debit goes first, then Overdue date
 *  - FOR SORTING 0 (Opening Balance credit), 2, 3, 4.. -> credit items ordered by FOR SORTING, then Overdue date
 *  - A row whose amount sits in the other column than its FOR SORTING implies is treated by its amount (with a warning)
 *  - SALES RETURN RULE: a credit of Document Type "Credit Note Sales Return" that carries a
 *    "Sale return invoice reference" is adjusted ONLY by invoice number first: FOR SORTING and overdue date
 *    are NOT used for it. It is applied to every debit line (same customer) whose Document No. equals the
 *    reference. The same invoice number can appear on several lines (one per product); those lines are used
 *    in file order (saved carry-forward first, then input row order), and so are the returns themselves.
 *    The reference is written in the output column "Sale return invoice reference" on every row of that credit.
 *    Only what is left of the credit after all its invoice lines are cleared goes on to the normal rule below.
 *    Invoice lines are reserved for their return before any other credit is applied.
 *  - Normal rule: credits are applied to debits in order. A credit larger than the debit balance
 *    spills to the next debit; a debit not fully covered keeps its balance as "Unadjusted Debit".
 *  - Whatever remains open (unadjusted debits, unadjusted credits) is returned in `carry`
 *    so it can be saved as the next run's opening balance (the reference travels with the credit).
 */
export function runKnockOff(raw: RawRow[], openings: Opening[] = []): KnockOffResult {
  const warnings: string[] = [];
  const out: OutRow[] = [];
  const summary: CustomerSummary[] = [];
  const carry: Opening[] = [];

  const rawBy = new Map<string, RawRow[]>();
  for (const r of raw) {
    if (!rawBy.has(r.customerNo)) rawBy.set(r.customerNo, []);
    rawBy.get(r.customerNo)!.push(r);
  }
  const openBy = new Map<string, Opening>();
  for (const o of openings) openBy.set(o.customerNo, o);
  const order = [...rawBy.keys(), ...[...openBy.keys()].filter((k) => !rawBy.has(k))];

  for (const custNo of order) {
    const op = openBy.get(custNo);
    const items: RawRow[] = [
      ...(op ? [...op.debits, ...op.credits].map((r) => ({ ...r, source: "opening" as const })) : []),
      ...(rawBy.get(custNo) ?? []).map((r) => ({ ...r, source: "current" as const })),
    ];
    const custName = rawBy.get(custNo)?.[0]?.customerName || op?.customerName || "";

    // classify every item as debit or credit (opening balance rows follow their amount)
    const debits: RawRow[] = [];
    const credits: RawRow[] = [];
    for (const r of items) {
      const want: "d" | "c" = r.isOB ? (r.debit > 0 ? "d" : "c") : r.sort === 1 ? "d" : "c";
      if (want === "d" && r.debit > 0) debits.push({ ...r, sort: r.isOB ? r.sort : 1 });
      else if (want === "c" && r.credit > 0) credits.push(r);
      else if (want === "d" && r.credit > 0) {
        warnings.push(`Customer ${custNo}, row ${r.rowNo}: sort=1 but only Credit Amount ${r.credit}; treated as credit.`);
        credits.push({ ...r, sort: 2 });
      } else if (want === "c" && r.debit > 0) {
        warnings.push(`Customer ${custNo}, row ${r.rowNo} (${r.docType} ${r.docNo}): sort=${r.sort} but amount is in Debit Amount ${r.debit}; treated as debit.`);
        debits.push({ ...r, sort: 1 });
      } else if (!r.isOB) {
        warnings.push(`Customer ${custNo}, row ${r.rowNo}: both amounts are zero; skipped.`);
      }
    }
    // opening balance debit goes first, then earliest overdue date (stable: opening carry-forward, then input order)
    debits.sort(
      (a, b) =>
        Number(!a.isOB) - Number(!b.isOB) || key(a.overdueDate).localeCompare(key(b.overdueDate))
    );
    credits.sort(
      (a, b) =>
        (a.sort as number) - (b.sort as number) || key(a.overdueDate).localeCompare(key(b.overdueDate))
    );

    const credLeft = credits.map((c) => cents(c.credit));
    const credShown = credits.map(() => false);
    const emitted: { row: OutRow; ci: number; take: number }[] = []; // every knock-off row of this customer
    const debLeft = debits.map((d) => cents(d.debit));
    let knocked = 0;
    let carried = 0;
    const carryDebits: RawRow[] = [];
    const lab = (r: RawRow) =>
      r.source === "opening" ? ("Opening B/F" as const) : r.isOB ? ("Opening Balance" as const) : ("Current" as const);

    // ---- Phase 1: sales return credits -> their own invoice lines (by Document No.), file order, no sort/date ----
    const fileOrder = (x: RawRow, y: RawRow) =>
      Number(x.source !== "opening") - Number(y.source !== "opening") || x.rowNo - y.rowNo;
    const debitsByDoc = new Map<string, number[]>(); // doc no -> debit indexes
    debits.forEach((d, i) => {
      const k = refKey(d.docNo);
      if (!k) return;
      if (!debitsByDoc.has(k)) debitsByDoc.set(k, []);
      debitsByDoc.get(k)!.push(i);
    });
    for (const list of debitsByDoc.values()) list.sort((i, j) => fileOrder(debits[i], debits[j]));

    const alloc: { ci: number; take: number }[][] = debits.map(() => []);
    const invoiceMatched = new Set<number>(); // sales return credits actually knocked off against their invoice
    const returnIdx = credits
      .map((c, i) => i)
      .filter((i) => isSalesReturn(credits[i]) && refKey(credits[i].saleReturnRef))
      .sort((i, j) => fileOrder(credits[i], credits[j]));
    for (const ci of returnIdx) {
      const c = credits[ci];
      const idxs = debitsByDoc.get(refKey(c.saleReturnRef));
      if (!idxs) {
        warnings.push(
          `Customer ${custNo}, row ${c.rowNo} (${c.docType} ${c.docNo}): invoice reference ${c.saleReturnRef} not found in debits; adjusted by normal rule.`
        );
        continue;
      }
      for (const di of idxs) {
        if (credLeft[ci] === 0) break;
        if (debLeft[di] === 0) continue;
        const take = Math.min(debLeft[di], credLeft[ci]);
        alloc[di].push({ ci, take });
        invoiceMatched.add(ci);
        debLeft[di] -= take;
        credLeft[ci] -= take;
      }
    }

    const debitBase = (d: RawRow) => ({
      customerNo: d.customerNo,
      customerName: custName,
      debitPostingDate: d.postingDate,
      debitDocNo: d.docNo,
      debitDocType: d.docType,
      debitBaseLine: d.baseLineDate,
      product: d.product,
      remark2: d.remark2,
      remark: d.remark,
      paymentTerms: d.paymentTerms,
      overdueDate: d.overdueDate,
      source: lab(d),
    });
    const blankCredit = {
      creditPostingDate: null,
      creditDocNo: "",
      creditDocType: "",
      saleReturnRef: "",
      creditRefDate: null,
      creditBaseLine: null,
      creditAmount: null,
      creditFlag: null,
      knockOff: null,
    };

    const startIdx = out.length; // first output row of this customer (for the Total row)

    // ---- Phase 2: per debit -> its reserved sales return allocations, then the normal credit sequence ----
    let cp = 0; // pointer for the normal sequence
    for (let di = 0; di < debits.length; di++) {
      const d = debits[di];
      const total = cents(d.debit);
      let first = true;

      const emit = (ci: number, take: number) => {
        const c = credits[ci];
        const row: OutRow = {
          ...debitBase(d),
          debitAmount: first ? money(total) : null,
          debitFlag: null,
          creditFlag: null,
          creditPostingDate: c.postingDate,
          creditDocNo: c.docNo,
          creditDocType: c.docType,
          saleReturnRef: shownRef(c), // repeated on every row of this sales return credit
          creditRefDate: c.referenceDate,
          creditBaseLine: c.baseLineDate,
          // normal credits (and sales returns whose invoice was not found): full amount on the first knock-off row;
          // sales returns knocked off against their invoice: set afterwards on the largest knock-off row
          creditAmount: invoiceMatched.has(ci) || credShown[ci] ? null : money(cents(c.credit)),
          knockOff: money(take),
        };
        out.push(row);
        credShown[ci] = true;
        emitted.push({ row, ci, take });
        first = false;
        knocked += take;
      };

      // 2a. invoice-matched sales returns (already reserved in phase 1)
      for (const a of alloc[di]) emit(a.ci, a.take);

      // 2b. normal rule for whatever is still open on this debit
      let remaining = debLeft[di];
      while (remaining > 0 && cp < credits.length) {
        if (credLeft[cp] === 0) {
          cp++;
          continue;
        }
        const take = Math.min(remaining, credLeft[cp]);
        emit(cp, take);
        remaining -= take;
        credLeft[cp] -= take;
        if (credLeft[cp] === 0) cp++;
      }

      if (remaining > 0) {
        out.push({ ...debitBase(d), debitAmount: first ? money(total) : money(remaining), debitFlag: "Unadjusted Debit", ...blankCredit });
        carried += remaining;
        carryDebits.push({ ...d, debit: money(remaining), credit: 0, source: "opening" });
      }
    }

    // Credit Note Sales Return that was matched with its invoice: show the full credit amount once, on the row where the largest part of it is knocked off
    const biggest = new Map<number, { row: OutRow; take: number }>();
    for (const e of emitted) {
      if (!invoiceMatched.has(e.ci)) continue;
      const cur = biggest.get(e.ci);
      if (!cur || e.take > cur.take) biggest.set(e.ci, { row: e.row, take: e.take });
    }
    for (const [ci, b] of biggest) b.row.creditAmount = money(cents(credits[ci].credit));

    // credits (or what is left of them) that found no debit to adjust against
    let unadjusted = 0;
    const carryCredits: RawRow[] = [];
    for (let ci = 0; ci < credits.length; ci++) {
      if (credLeft[ci] === 0) continue;
      const c = credits[ci];
      out.push({
        customerNo: c.customerNo,
        customerName: custName,
        debitPostingDate: null,
        debitDocNo: "",
        debitDocType: "",
        debitBaseLine: null,
        product: "",
        remark2: "",
        remark: "",
        paymentTerms: "",
        overdueDate: null,
        debitAmount: null,
        debitFlag: null,
        creditFlag: "Unadjusted Credit",
        creditPostingDate: c.postingDate,
        creditDocNo: c.docNo,
        creditDocType: c.docType,
        saleReturnRef: shownRef(c),
        creditRefDate: c.referenceDate,
        creditBaseLine: c.baseLineDate,
        // untouched credit: full amount shown here; partly used credit: its full amount is already shown on its knock-off row
        creditAmount: credShown[ci] ? null : money(credLeft[ci]),
        knockOff: money(credLeft[ci]), // the unadjusted part counts in Knock off Amt so both columns total the same
        source: lab(c),
      });
      unadjusted += credLeft[ci];
      // reference is kept (spread) so a leftover return can still match its invoice in a later run
      carryCredits.push({ ...c, debit: 0, credit: money(credLeft[ci]), source: "opening" });
    }

    // closing Total row of the party: Credit Amount total must equal Knock off Amt total
    const part = out.slice(startIdx);
    if (part.length) {
      const totCredit = part.reduce((s, r) => s + cents(r.creditAmount ?? 0), 0);
      const totKnock = part.reduce((s, r) => s + cents(r.knockOff ?? 0), 0);
      if (totCredit !== totKnock)
        warnings.push(`Customer ${custNo}: Credit Amount total ${money(totCredit)} and Knock off Amt total ${money(totKnock)} do not match.`);
      out.push({
        customerNo: custNo,
        customerName: custName,
        debitPostingDate: null,
        debitDocNo: "",
        debitDocType: "",
        debitBaseLine: null,
        product: "",
        remark2: "",
        remark: "",
        paymentTerms: "",
        overdueDate: null,
        debitAmount: null,
        debitFlag: null,
        creditPostingDate: null,
        creditDocNo: "",
        creditDocType: "",
        saleReturnRef: "",
        creditRefDate: null,
        creditBaseLine: null,
        creditAmount: money(totCredit),
        creditFlag: null,
        knockOff: money(totKnock),
        source: "",
        isTotal: true,
      });
    }

    summary.push({
      customerNo: custNo,
      customerName: custName,
      openingDebit: money(debits.filter(isOpening).reduce((s, d) => s + cents(d.debit), 0)),
      openingCredit: money(credits.filter(isOpening).reduce((s, c) => s + cents(c.credit), 0)),
      totalDebit: money(debits.reduce((s, d) => s + cents(d.debit), 0)),
      totalCredit: money(credits.reduce((s, c) => s + cents(c.credit), 0)),
      knockedOff: money(knocked),
      unadjustedDebit: money(carried),
      unadjustedCredit: money(unadjusted),
    });
    carry.push({ customerNo: custNo, customerName: custName, debits: carryDebits, credits: carryCredits });
  }

  return { rows: out, summary, warnings, carry };
}