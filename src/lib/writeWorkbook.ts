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
    { header: "Customer Account No.", width: 20 },
    { header: "Customer Name", width: 28 },
    { header: "Posting Date(debit)", width: 15, fmt: D },
    { header: "Documnet No.", width: 14 },
    { header: "Documnet Type", width: 16 },
    { header: "BASE LINE DATE", width: 15, fmt: D },
    { header: "PRODUCT", width: 15 },
    { header: "REMARK 2", width: 18 },
    { header: "REMARK", width: 20 },
    { header: "Payment Terms", width: 13 },
    { header: "Overdue date", width: 14, fmt: D },
    { header: "Debit Amount", width: 16, fmt: M },
    { header: "Unadjusted Debit", width: 17 },
    { header: "Posting Date (Credit)", width: 15, fmt: D },
    { header: "Documnet No.", width: 14 },
    { header: "Documnet Type", width: 22 },
    { header: "Reference Date", width: 15, fmt: D },
    { header: "BASE LINE DATE", width: 15, fmt: D },
    { header: "Credit Amount", width: 16, fmt: M },
    { header: "Unadjusted Credit", width: 18 },
    { header: "Knock off Amt", width: 16, fmt: M },
    { header: "Source", width: 14 },
  ];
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
      r.creditAmount,
      r.creditFlag,
      r.knockOff,
      r.source,
    ]);
    row.eachCell({ includeEmpty: true }, (cell, c) => {
      cell.font = { name: FONT, size: 10 };
      const f = cols[c - 1]?.fmt;
      if (f) cell.numFmt = f;
      if (r.customerNo !== prevCust) cell.border = { top: { style: "medium", color: { argb: NAVY } } };
    });
    if (r.debitFlag) row.getCell(13).font = { name: FONT, size: 10, bold: true, color: { argb: "FFC00000" } };
    if (r.creditFlag) row.getCell(20).font = { name: FONT, size: 10, bold: true, color: { argb: "FF7F6000" } };
    prevCust = r.customerNo;
  }
  ws.autoFilter = { from: "A1", to: "V1" };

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
