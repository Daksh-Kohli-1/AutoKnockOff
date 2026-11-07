import type { RawRow } from "./types";

/**
 * Opening-balance rule for an uploaded file:
 *  - A party may have several "Opening Balance" rows (one per start month: Apr, Jun, Aug ...).
 *    Only the EARLIEST month's row(s) are used - later ones are just closing balances of earlier months
 *    whose transactions are already in the file.
 *  - If the party already exists in the saved data, its saved carry-forward IS the opening balance,
 *    so Opening Balance rows in the upload are ignored.
 *  - If the party has a transaction dated BEFORE its earliest Opening Balance row, the party already existed
 *    earlier with a zero opening (no row was issued), and the later Opening Balance only restates what those
 *    transactions produce - so all its Opening Balance rows are ignored (opening = zero).
 *  - A party with no Opening Balance row simply starts from zero.
 */
export function applyOpeningBalanceRule(
  rows: RawRow[],
  existingCustomers: Set<string>
): { rows: RawRow[]; warnings: string[] } {
  const dateOf = (r: RawRow) => r.baseLineDate ?? r.overdueDate ?? "9999-12-31";
  const earliest = new Map<string, string>();
  for (const r of rows) {
    if (!r.isOB) continue;
    const d = dateOf(r);
    const cur = earliest.get(r.customerNo);
    if (cur === undefined || d < cur) earliest.set(r.customerNo, d);
  }

  const firstTxn = new Map<string, string>();
  for (const r of rows) {
    if (r.isOB) continue;
    const d = r.postingDate ?? r.referenceDate ?? r.baseLineDate;
    if (!d) continue;
    const cur = firstTxn.get(r.customerNo);
    if (cur === undefined || d < cur) firstTxn.set(r.customerNo, d);
  }

  let ignoredPre = 0;
  let ignoredLater = 0;
  let ignoredExisting = 0;
  const existingParties = new Set<string>();
  const out: RawRow[] = [];
  for (const r of rows) {
    if (!r.isOB) { out.push(r); continue; }
    if (existingCustomers.has(r.customerNo)) { ignoredExisting++; existingParties.add(r.customerNo); continue; }
    const first = firstTxn.get(r.customerNo);
    if (first !== undefined && first < earliest.get(r.customerNo)!) { ignoredPre++; continue; }
    if (dateOf(r) !== earliest.get(r.customerNo)) { ignoredLater++; continue; }
    out.push(r);
  }

  const warnings: string[] = [];
  if (ignoredLater)
    warnings.push(`Opening balance: earliest month used per party; ${ignoredLater} later Opening Balance row(s) ignored.`);
  if (ignoredPre)
    warnings.push(
      `Opening balance: ${ignoredPre} Opening Balance row(s) ignored for parties whose first transaction is earlier than their first Opening Balance row (they start from zero).`
    );
  if (ignoredExisting)
    warnings.push(
      `Opening balance: ${ignoredExisting} Opening Balance row(s) of ${existingParties.size} party(ies) already in saved data were ignored (their saved carry-forward is the opening balance).`
    );
  return { rows: out, warnings };
}
