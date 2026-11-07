import type { CustomerSummary, KnockOffResult, Opening, OutRow, RawRow } from "./types";

const cents = (n: number) => Math.round(n * 100);
const money = (c: number) => c / 100;
const key = (d: string | null) => d ?? "9999-12-31";
const isOpening = (r: RawRow) => r.source === "opening" || !!r.isOB; // saved carry-forward or file opening balance

/**
 * Knock-off rules (per customer):
 *  - Items = saved opening balance (if any) + newly uploaded rows.
 *  - FOR SORTING = 1  -> debit items; an Opening Balance debit goes first, then Overdue date
 *  - FOR SORTING 0 (Opening Balance credit), 2, 3, 4.. -> credit items ordered by FOR SORTING, then Overdue date
 *  - A row whose amount sits in the other column than its FOR SORTING implies is treated by its amount (with a warning)
 *  - Credits are applied to debits in that order. A credit larger than the debit balance
 *    spills to the next debit; a debit not fully covered keeps its balance as "Unadjusted Debit".
 *  - Whatever remains open (unadjusted debits, unadjusted credits) is returned in `carry`
 *    so it can be saved as the next run's opening balance.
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
    let ci = 0;
    let knocked = 0;
    let carried = 0;
    const carryDebits: RawRow[] = [];
    const lab = (r: RawRow) =>
      r.source === "opening" ? ("Opening B/F" as const) : r.isOB ? ("Opening Balance" as const) : ("Current" as const);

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
      creditRefDate: null,
      creditBaseLine: null,
      creditAmount: null,
      creditFlag: null,
      knockOff: null,
    };

    for (const d of debits) {
      const total = cents(d.debit);
      let remaining = total;
      let first = true;

      while (remaining > 0 && ci < credits.length) {
        const c = credits[ci];
        const take = Math.min(remaining, credLeft[ci]);
        out.push({
          ...debitBase(d),
          debitAmount: first ? money(total) : null,
          debitFlag: null,
          creditFlag: null,
          creditPostingDate: c.postingDate,
          creditDocNo: c.docNo,
          creditDocType: c.docType,
          creditRefDate: c.referenceDate,
          creditBaseLine: c.baseLineDate,
          creditAmount: credShown[ci] ? null : money(cents(c.credit)),
          knockOff: money(take),
        });
        credShown[ci] = true;
        first = false;
        remaining -= take;
        credLeft[ci] -= take;
        knocked += take;
        if (credLeft[ci] === 0) ci++;
      }

      if (remaining > 0) {
        out.push({ ...debitBase(d), debitAmount: money(remaining), debitFlag: "Unadjusted Debit", ...blankCredit });
        carried += remaining;
        carryDebits.push({ ...d, debit: money(remaining), credit: 0, source: "opening" });
      }
    }

    // credits that found no debit to adjust against
    let unadjusted = 0;
    const carryCredits: RawRow[] = [];
    for (; ci < credits.length; ci++) {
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
        creditRefDate: c.referenceDate,
        creditBaseLine: c.baseLineDate,
        creditAmount: money(credLeft[ci]),
        knockOff: null,
        source: lab(c),
      });
      unadjusted += credLeft[ci];
      carryCredits.push({ ...c, debit: 0, credit: money(credLeft[ci]), source: "opening" });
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
