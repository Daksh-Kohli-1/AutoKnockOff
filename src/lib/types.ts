export type Source = "opening" | "current";

export interface RawRow {
  rowNo: number;
  customerNo: string;
  customerName: string;
  postingDate: string | null; // "Date" column of raw data
  docNo: string;
  docType: string;
  referenceDate: string | null;
  baseLineDate: string | null;
  product: string;
  remark2: string;
  remark: string;
  paymentTerms: string;
  overdueDate: string | null;
  debit: number;
  credit: number;
  sort: number | null;
  saleReturnRef?: string; // "Sale return invoice reference": invoice Document No. a Credit Note Sales Return belongs to
  isOB?: boolean; // Document Type "Opening Balance" row from the uploaded file
  source?: Source; // "opening" = brought forward from a saved batch
}

export interface OutRow {
  customerNo: string;
  customerName: string;
  debitPostingDate: string | null;
  debitDocNo: string;
  debitDocType: string;
  debitBaseLine: string | null;
  product: string;
  remark2: string;
  remark: string;
  paymentTerms: string;
  overdueDate: string | null;
  debitAmount: number | null;
  debitFlag: "Unadjusted Debit" | null; // debit balance left after all credits were applied
  creditPostingDate: string | null;
  creditDocNo: string;
  creditDocType: string;
  saleReturnRef: string; // sale return invoice reference of the credit (blank if none)
  creditRefDate: string | null;
  creditBaseLine: string | null;
  creditAmount: number | null;
  creditFlag: "Unadjusted Credit" | null; // credit left after all debits were adjusted
  knockOff: number | null;
  source: "Opening B/F" | "Opening Balance" | "Current" | "";
  isTotal?: boolean; // closing "Total" row of a party (sum of Credit Amount and Knock off Amt)
}

export interface CustomerSummary {
  customerNo: string;
  customerName: string;
  openingDebit: number;
  openingCredit: number;
  totalDebit: number; // opening + new
  totalCredit: number;
  knockedOff: number;
  unadjustedDebit: number;
  unadjustedCredit: number;
}

/** Items still open for one customer after a run (becomes next run's opening balance). */
export interface Opening {
  customerNo: string;
  customerName: string;
  debits: RawRow[];
  credits: RawRow[];
}

export interface KnockOffResult {
  rows: OutRow[];
  summary: CustomerSummary[];
  warnings: string[];
  carry: Opening[];
}

export interface CustomerState extends Opening {
  processedKeys: string[];
}

export interface BatchMeta {
  id: string;
  label: string;
  fileName: string;
  fileHash: string;
  createdAt: string;
  rowsProcessed: number;
  skippedDuplicates: number;
  summary: CustomerSummary[];
}

export interface State {
  customers: Record<string, CustomerState>;
  batches: BatchMeta[];
}