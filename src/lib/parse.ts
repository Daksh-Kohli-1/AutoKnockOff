import ExcelJS from "exceljs";
import type { RawRow } from "./types";

const norm = (s: unknown) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

// header aliases (normalised) -> field. Tolerates the "Documnet" typo in the source file.
const ALIASES: Record<string, keyof RawRow> = {
  customeraccountno: "customerNo",
  customername: "customerName",
  documnetno: "docNo",
  documentno: "docNo",
  documnettype: "docType",
  documenttype: "docType",
  referencedate: "referenceDate",
  baselinedate: "baseLineDate",
  product: "product",
  remark2: "remark2",
  remark: "remark",
  paymentterms: "paymentTerms",
  overduedate: "overdueDate",
  debitamount: "debit",
  creditamount: "credit",
  forsorting: "sort",
  date: "postingDate",
};

const REQUIRED: (keyof RawRow)[] = [
  "customerNo",
  "overdueDate",
  "debit",
  "credit",
  "sort",
];

function unwrap(v: ExcelJS.CellValue): unknown {
  if (v && typeof v === "object" && !(v instanceof Date)) {
    const o = v as any;
    if ("result" in o) return o.result;
    if ("richText" in o) return o.richText.map((t: any) => t.text).join("");
    if ("text" in o) return o.text;
  }
  return v;
}

const toText = (v: unknown) => (v === null || v === undefined ? "" : String(v).trim());

function toNum(v: unknown): number {
  if (typeof v === "number") return v;
  if (v === null || v === undefined || v === "") return 0;
  const n = Number(String(v).replace(/,/g, "").trim());
  return Number.isFinite(n) ? n : 0;
}

function toDate(v: unknown): string | null {
  if (v instanceof Date && !isNaN(v.getTime())) return v.toISOString().slice(0, 10);
  if (typeof v === "string" && v.trim()) {
    const s = v.trim();
    if (/^\d{8}$/.test(s)) return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
    const d = new Date(s);
    if (!isNaN(d.getTime())) return d.toISOString().slice(0, 10);
  }
  return null;
}

/** Reads the first worksheet of the uploaded workbook (raw data). */
export async function parseWorkbook(
  data: ArrayBuffer | Buffer
): Promise<{ rows: RawRow[]; warnings: string[] }> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(data as ArrayBuffer);
  const ws = wb.worksheets[0];
  if (!ws) throw new Error("The workbook has no sheets.");

  const colMap: Partial<Record<keyof RawRow, number>> = {};
  ws.getRow(1).eachCell((cell, col) => {
    const f = ALIASES[norm(unwrap(cell.value))];
    if (f && colMap[f] === undefined) colMap[f] = col;
  });
  const missing = REQUIRED.filter((f) => colMap[f] === undefined);
  if (missing.length)
    throw new Error(
      `Missing required column(s) in first sheet: ${missing.join(", ")}. ` +
        `Expected headers like "Customer Account No.", "Overdue date", "Debit Amount", "Credit Amount", "FOR SORTING".`
    );

  const get = (r: ExcelJS.Row, f: keyof RawRow) =>
    colMap[f] === undefined ? null : unwrap(r.getCell(colMap[f]!).value);

  const rows: RawRow[] = [];
  const warnings: string[] = [];
  if (colMap.postingDate === undefined)
    warnings.push('Column "Date" not found; Posting Date columns will be empty.');
  ws.eachRow({ includeEmpty: false }, (r, rowNo) => {
    if (rowNo === 1) return;
    const cust = toText(get(r, "customerNo"));
    if (!cust) return;
    const debit = toNum(get(r, "debit"));
    const credit = toNum(get(r, "credit"));
    let sort: number | null = null;
    const sv = get(r, "sort");
    if (sv !== null && sv !== "" && Number.isFinite(Number(sv))) sort = Number(sv);
    if (sort === null) {
      sort = debit > 0 ? 1 : 2;
      warnings.push(`Row ${rowNo}: "FOR SORTING" is empty; treated as ${sort === 1 ? "debit (1)" : "credit (2)"}.`);
    }
    rows.push({
      rowNo,
      customerNo: cust,
      customerName: toText(get(r, "customerName")),
      postingDate: toDate(get(r, "postingDate")),
      docNo: toText(get(r, "docNo")),
      docType: toText(get(r, "docType")),
      referenceDate: toDate(get(r, "referenceDate")),
      baseLineDate: toDate(get(r, "baseLineDate")),
      product: toText(get(r, "product")),
      remark2: toText(get(r, "remark2")),
      remark: toText(get(r, "remark")),
      paymentTerms: toText(get(r, "paymentTerms")),
      overdueDate: toDate(get(r, "overdueDate")),
      debit,
      credit,
      sort,
      isOB: norm(get(r, "docType")) === "openingbalance",
    });
  });
  return { rows, warnings };
}
