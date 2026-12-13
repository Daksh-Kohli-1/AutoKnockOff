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
  // new column: "Sale return invoice reference" (a few spelling variants tolerated)
  salereturninvoicereference: "saleReturnRef",
  salesreturninvoicereference: "saleReturnRef",
  salereturninvoiceref: "saleReturnRef",
  salesreturninvoiceref: "saleReturnRef",
  saleinvoicereturnreference: "saleReturnRef",
  salesinvoicereturnreference: "saleReturnRef",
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
  if (!wb.worksheets.length) throw new Error("The workbook has no sheets.");

  const mapHeaders = (sheet: ExcelJS.Worksheet) => {
    const m: Partial<Record<keyof RawRow, number>> = {};
    sheet.getRow(1).eachCell((cell, col) => {
      const f = ALIASES[norm(unwrap(cell.value))];
      if (f && m[f] === undefined) m[f] = col;
    });
    // fallback: any header that looks like "sale(s) return ... invoice/ref" (e.g. "Sale Return Inv. Ref.")
    if (m.saleReturnRef === undefined) {
      sheet.getRow(1).eachCell((cell, col) => {
        const h = norm(unwrap(cell.value));
        if (m.saleReturnRef === undefined && h.includes("return") && (h.includes("ref") || h.includes("inv")))
          m.saleReturnRef = col;
      });
    }
    return m;
  };

  // Use the first sheet that has all required columns, preferring one that also has the
  // "Sale return invoice reference" column (the data may not be on the first tab).
  let ws: ExcelJS.Worksheet | undefined;
  let colMap: Partial<Record<keyof RawRow, number>> = {};
  for (const sheet of wb.worksheets) {
    const m = mapHeaders(sheet);
    if (REQUIRED.some((f) => m[f] === undefined)) continue;
    if (!ws || (colMap.saleReturnRef === undefined && m.saleReturnRef !== undefined)) {
      ws = sheet;
      colMap = m;
    }
    if (colMap.saleReturnRef !== undefined) break;
  }
  if (!ws) {
    const first = wb.worksheets[0];
    const m = mapHeaders(first);
    const missing = REQUIRED.filter((f) => m[f] === undefined);
    throw new Error(
      `Missing required column(s) in sheet "${first.name}": ${missing.join(", ")}. ` +
        `Expected headers like "Customer Account No.", "Overdue date", "Debit Amount", "Credit Amount", "FOR SORTING".`
    );
  }

  const get = (r: ExcelJS.Row, f: keyof RawRow) =>
    colMap[f] === undefined ? null : unwrap(r.getCell(colMap[f]!).value);

  const rows: RawRow[] = [];
  const warnings: string[] = [];
  if (colMap.postingDate === undefined)
    warnings.push('Column "Date" not found; Posting Date columns will be empty.');
  if (colMap.saleReturnRef === undefined)
    warnings.push('Column "Sale return invoice reference" not found; sales return credits follow the normal rule only.');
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
      saleReturnRef: toText(get(r, "saleReturnRef")),
      isOB: norm(get(r, "docType")) === "openingbalance",
    });
  });
  return { rows, warnings };
}