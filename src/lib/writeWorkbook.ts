import ExcelJS from "exceljs";
import type { KnockOffResult } from "./types";

const FONT = "Arial";
const asDate = (s: string | null) => (s ? new Date(s + "T00:00:00Z") : null);
const asNumOrText = (s: string) => (s !== "" && /^\d+$/.test(s) && s.length < 16 ? Number(s) : s || null);

const NAVY = "FF1F3864";
function styleHeader(row: ExcelJS.Row) {
  row.eachCell({ includeEmpty: true }, (cell) => {
    cell.font = { name: FONT, bold: true, size: 10, color: { argb: "FFFFFFFF" } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: NAVY } };
    cell.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
  });
  row.height = 30;
}

export async function buildWorkbook(res: KnockOffResult): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Knock Off", { views: [{ state: "frozen", ySplit: 1 }] });

  const D = "dd-mm-yyyy";
  const M = "#,##0.00";
  const cols: { header: string; width: number; fmt?: string }[] = [
    { header: "Customer Account No.", width: 20 }, // 1
    { header: "Customer Name", width: 28 }, // 2
    { header: "Posting Date(debit)", width: 15, fmt: D }, // 3
    { header: "Documnet No.", width: 14 }, // 4
    { header: "Documnet Type", width: 16 }, // 5
    { header: "BASE LINE DATE", width: 15, fmt: D }, // 6
    { header: "PRODUCT", width: 15 }, // 7
    { header: "REMARK 2", width: 18 }, // 8
    { header: "REMARK", width: 20 }, // 9
    { header: "Payment Terms", width: 13 }, // 10
    { header: "Overdue date", width: 14, fmt: D }, // 11
    { header: "Debit Amount", width: 16, fmt: M }, // 12
    { header: "Unadjusted Debit", width: 17 }, // 13
    { header: "Posting Date (Credit)", width: 15, fmt: D }, // 14
    { header: "Documnet No.", width: 14 }, // 15
    { header: "Documnet Type", width: 22 }, // 16
    { header: "Reference Date", width: 15, fmt: D }, // 17
    { header: "BASE LINE DATE", width: 15, fmt: D }, // 18
    { header: "Sale return invoice reference", width: 20 }, // 19 (new, between BASE LINE DATE and Credit Amount)
    { header: "Credit Amount", width: 16, fmt: M }, // 20
    { header: "Unadjusted Credit", width: 18 }, // 21
    { header: "Knock off Amt", width: 16, fmt: M }, // 22
    { header: "Source", width: 14 }, // 23
  ];
  const COL_DEBIT_FLAG = 13;
  const COL_CREDIT_FLAG = 21;
  ws.columns = cols.map((c) => ({ width: c.width }));
  styleHeader(ws.addRow(cols.map((c) => c.header)));

  let prevCust = "";
  for (const r of res.rows) {
    const row = ws.addRow([
      Number(r.customerNo) || r.customerNo,
      r.customerName,
      asDate(r.debitPostingDate),
      asNumOrText(r.debitDocNo),
      r.debitDocType || null,
      asDate(r.debitBaseLine),
      r.product || null,
      r.remark2 || null,
      r.remark || null,
      r.paymentTerms || null,
      asDate(r.overdueDate),
      r.debitAmount,
      r.debitFlag,
      asDate(r.creditPostingDate),
      asNumOrText(r.creditDocNo),
      r.creditDocType || null,
      asDate(r.creditRefDate),
      asDate(r.creditBaseLine),
      r.isTotal ? "Total" : asNumOrText(r.saleReturnRef),
      r.creditAmount,
      r.creditFlag,
      r.knockOff,
      r.source || null,
    ]);
    row.eachCell({ includeEmpty: true }, (cell, c) => {
      cell.font = { name: FONT, size: 10 };
      const f = cols[c - 1]?.fmt;
      if (f) cell.numFmt = f;
      if (r.customerNo !== prevCust) cell.border = { top: { style: "medium", color: { argb: NAVY } } };
    });
    if (r.isTotal) {
      // closing row of the party: ID + name + the word Total + both totals, highlighted in yellow
      const YELLOW = { type: "pattern" as const, pattern: "solid" as const, fgColor: { argb: "FFFFFF00" } };
      for (const c of [1, 2]) row.getCell(c).font = { name: FONT, size: 10, bold: true };
      for (const c of [19, 20, 22]) {
        const cell = row.getCell(c);
        cell.fill = YELLOW;
        cell.font = { name: FONT, size: 10, bold: true, color: { argb: "FF000000" } };
        cell.border = { top: { style: "thin" }, bottom: { style: "thin" }, left: { style: "thin" }, right: { style: "thin" } };
      }
      row.getCell(19).alignment = { horizontal: "center" };
    }
    if (r.debitFlag) row.getCell(COL_DEBIT_FLAG).font = { name: FONT, size: 10, bold: true, color: { argb: "FFC00000" } };
    if (r.creditFlag) row.getCell(COL_CREDIT_FLAG).font = { name: FONT, size: 10, bold: true, color: { argb: "FF7F6000" } };
    prevCust = r.customerNo;
  }
  ws.autoFilter = { from: "A1", to: "W1" };

  const sm = wb.addWorksheet("Summary", { views: [{ state: "frozen", ySplit: 1 }] });
  const sh = ["Customer Account No.", "Customer Name", "Opening Debit", "Opening Credit", "Total Debit", "Total Credit", "Knocked Off", "Unadjusted Debit", "Unadjusted Credit"];
  sm.columns = [22, 30, 18, 18, 18, 18, 18, 22, 20].map((width) => ({ width }));
  styleHeader(sm.addRow(sh));
  for (const s of res.summary) {
    const r = sm.addRow([
      Number(s.customerNo) || s.customerNo, s.customerName, s.openingDebit, s.openingCredit,
      s.totalDebit, s.totalCredit, s.knockedOff, s.unadjustedDebit, s.unadjustedCredit,
    ]);
    r.eachCell({ includeEmpty: true }, (cell, c) => {
      cell.font = { name: FONT, size: 10 };
      if (c >= 3) cell.numFmt = M;
    });
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}