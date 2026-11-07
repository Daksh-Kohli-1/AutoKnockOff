// 1) engine output vs hand-made Sheet2; 2) month-2 carry-forward behaviour.
import ExcelJS from "exceljs";
import fs from "fs";
import { parseWorkbook } from "../src/lib/parse";
import { runKnockOff } from "../src/lib/knockoff";

const round = (x: any) => (x === null || x === undefined ? null : Math.round(x * 100) / 100);
const dstr = (v: any) => (v instanceof Date ? v.toISOString().slice(0, 10) : null);

(async () => {
  const buf = fs.readFileSync("sample/papa_knockoff_files.xlsx");
  const { rows } = await parseWorkbook(buf);
  const res = runKnockOff(rows);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as any);
  const ws = wb.getWorksheet("Sheet2")!;
  const exp: any[] = [];
  ws.eachRow((r, n) => {
    if (n === 1 || !r.getCell(1).value) return;
    const g = (c: number) => (r.getCell(c).value as any) ?? null;
    exp.push({ pd: dstr(g(3)), docNo: String(g(4)), debit: g(12), flag: g(13), cdoc: g(15) ? String(g(15)) : "", credit: g(19), ko: g(20) });
  });
  let bad = 0;
  if (exp.length !== res.rows.length) { console.log("ROW COUNT", exp.length, res.rows.length); bad++; }
  res.rows.forEach((o, i) => {
    const e = exp[i]; if (!e) return;
    const a = [o.debitPostingDate, o.debitDocNo, round(o.debitAmount), o.debitFlag === "Unadjusted Debit" ? "C/F" : null, o.creditDocNo, round(o.creditAmount), round(o.knockOff)];
    const b = [e.pd, e.docNo, round(e.debit), e.flag, e.cdoc, round(e.credit), round(e.ko)];
    if (JSON.stringify(a) !== JSON.stringify(b)) { bad++; console.log("DIFF row", i + 2, a, b); }
  });
  // credit posting date must equal raw "Date" of that credit doc
  const rawDate = new Map(rows.map((r) => [r.docNo, r.postingDate]));
  for (const o of res.rows) if (o.creditDocNo && o.creditPostingDate !== rawDate.get(o.creditDocNo)) { bad++; console.log("credit posting date mismatch", o.creditDocNo); }
  console.log(bad ? `TEST 1 FAILED (${bad})` : `TEST 1 PASS: ${res.rows.length} rows match Sheet2; posting dates OK`);

  // month 2: 100,000 payment must hit opening C/F debits oldest-overdue first
  const opening = res.carry;
  const pay = { ...rows.find((r) => r.sort === 4)!, docNo: "9999", credit: 100000, overdueDate: "2026-10-05", postingDate: "2026-10-05", rowNo: 2 };
  const m2 = runKnockOff([pay], opening);
  const ko = m2.rows.filter((r) => r.knockOff);
  const t2 = ko.length === 2 && round(ko[0].knockOff) === 85523.16 && ko[0].debitDocNo === "2612069785" &&
    round(ko[1].knockOff) === 14476.84 && ko[1].debitDocNo === "2612053275" && ko[0].source === "Opening B/F";
  const cf = m2.summary[0].unadjustedDebit;
  console.log(t2 && round(cf) === round(1122856.74 - 100000) ? `TEST 2 PASS: carry-forward applied, unadjusted debit now ${round(cf)}` : "TEST 2 FAILED " + JSON.stringify(ko.slice(0, 3)) + cf);
  // ---- test 3: mp_test.xlsx (Opening Balance rows)
  let bad3 = 0;
  if (fs.existsSync("sample/mp_test.xlsx")) {
    const { applyOpeningBalanceRule } = await import("../src/lib/openingBalance");
    const all = (await parseWorkbook(fs.readFileSync("sample/mp_test.xlsx"))).rows;
    const used = applyOpeningBalanceRule(all, new Set());
    console.log(used.warnings);
    const r3 = runKnockOff(used.rows);
    // (a) each party has OB rows only from its earliest month
    const obDates = new Map<string, Set<string>>();
    for (const r of used.rows) if (r.isOB) { if (!obDates.has(r.customerNo)) obDates.set(r.customerNo, new Set()); obDates.get(r.customerNo)!.add(r.baseLineDate!); }
    for (const [c, d] of obDates) if (d.size !== 1) { bad3++; console.log("multi OB month", c, [...d]); }
    // (b) independent check: closing balance = latest (Aug) OB + Aug..Sep txns  ==  earliest OB + all txns
    const latestOB = new Map<string, string>();
    for (const r of all) if (r.isOB && (!latestOB.has(r.customerNo) || r.baseLineDate! > latestOB.get(r.customerNo)!)) latestOB.set(r.customerNo, r.baseLineDate!);
    const signed = (r: any) => Math.round(r.debit * 100) - Math.round(r.credit * 100);
    const expNet = new Map<string, number>();
    for (const r of all) {
      const lo = latestOB.get(r.customerNo);
      if (!lo) { expNet.set(r.customerNo, (expNet.get(r.customerNo) ?? 0) + signed(r)); continue; }
      if ((r.isOB && r.baseLineDate === lo) || (!r.isOB && r.postingDate! >= lo)) expNet.set(r.customerNo, (expNet.get(r.customerNo) ?? 0) + signed(r));
    }
    let nm = 0;
    for (const s of r3.summary) {
      const got = Math.round((s.unadjustedDebit - s.unadjustedCredit) * 100);
      if (Math.abs(got - (expNet.get(s.customerNo) ?? 0)) > 2) { nm++; if (nm < 4) console.log("NET MISMATCH", s.customerNo, got, expNet.get(s.customerNo)); }
    }
    if (nm) bad3++;
    // (c) opening-balance debit is knocked off first (customer 10000010)
    const c10 = r3.rows.filter((r) => r.customerNo === "10000010");
    const firstDebit = c10[0];
    if (firstDebit.debitDocNo !== "Opening Balance" || firstDebit.source !== "Opening Balance") { bad3++; console.log("OB not first", firstDebit); }
    console.log(bad3 ? "TEST 3 FAILED" : `TEST 3 PASS: ${r3.summary.length} parties, ${r3.rows.length} rows; later OBs ignored (${used.warnings[0]}); closing balances reconcile for all parties; OB adjusted first`);
  }
  process.exit(bad || !t2 || bad3 ? 1 : 0);
})();
