import fs from "fs";
import path from "path";
import crypto from "crypto";
import type { BatchMeta, KnockOffResult, RawRow, State } from "./types";

/** Saved carry-forward lives on disk (JSON). Set DATA_DIR to point at a persistent volume. */
const DIR = process.env.DATA_DIR || path.join(process.cwd(), "data");
const STATE = path.join(DIR, "state.json");

function ensure() {
  fs.mkdirSync(path.join(DIR, "batches"), { recursive: true });
  fs.mkdirSync(path.join(DIR, "snapshots"), { recursive: true });
}
function writeAtomic(file: string, data: string | Buffer) {
  const tmp = file + ".tmp";
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
}

export const emptyState = (): State => ({ customers: {}, batches: [] });

export function loadState(): State {
  try {
    return JSON.parse(fs.readFileSync(STATE, "utf8")) as State;
  } catch {
    return emptyState();
  }
}

/** Identity of one raw line; used to avoid processing the same line twice across uploads. */
export const rowKey = (r: RawRow) =>
  [r.customerNo, r.docNo, r.docType, r.product, r.sort, Math.round(r.debit * 100), Math.round(r.credit * 100)].join("|");

export const sha256 = (b: Buffer) => crypto.createHash("sha256").update(b).digest("hex");

export function commitBatch(
  prev: State,
  result: KnockOffResult,
  freshRows: RawRow[],
  meta: { label: string; fileName: string; fileHash: string; skippedDuplicates: number },
  xlsx: Buffer
): BatchMeta {
  ensure();
  const id = crypto.randomUUID().slice(0, 8);
  const next: State = JSON.parse(JSON.stringify(prev));

  for (const o of result.carry) {
    const c = next.customers[o.customerNo] ?? {
      customerNo: o.customerNo,
      customerName: o.customerName,
      debits: [],
      credits: [],
      processedKeys: [],
    };
    c.customerName = o.customerName || c.customerName;
    c.debits = o.debits;
    c.credits = o.credits;
    next.customers[o.customerNo] = c;
  }
  for (const r of freshRows) next.customers[r.customerNo].processedKeys.push(rowKey(r));

  const batch: BatchMeta = {
    id,
    label: meta.label || `Batch ${next.batches.length + 1}`,
    fileName: meta.fileName,
    fileHash: meta.fileHash,
    createdAt: new Date().toISOString(),
    rowsProcessed: freshRows.length,
    skippedDuplicates: meta.skippedDuplicates,
    summary: result.summary,
  };
  next.batches.push(batch);

  writeAtomic(path.join(DIR, "snapshots", id + ".json"), JSON.stringify(prev));
  writeAtomic(path.join(DIR, "batches", id + ".xlsx"), xlsx);
  writeAtomic(STATE, JSON.stringify(next));
  return batch;
}

export function undoLastBatch(): BatchMeta | null {
  const st = loadState();
  const last = st.batches[st.batches.length - 1];
  if (!last) return null;
  const snap = path.join(DIR, "snapshots", last.id + ".json");
  const prev: State = JSON.parse(fs.readFileSync(snap, "utf8"));
  writeAtomic(STATE, JSON.stringify(prev));
  fs.rmSync(snap, { force: true });
  fs.rmSync(path.join(DIR, "batches", last.id + ".xlsx"), { force: true });
  return last;
}

export function readBatchFile(id: string): Buffer | null {
  if (!/^[a-z0-9-]+$/i.test(id)) return null;
  try {
    return fs.readFileSync(path.join(DIR, "batches", id + ".xlsx"));
  } catch {
    return null;
  }
}

/** Deletes ALL saved data (carry-forward, batches, snapshots). */
export function clearAll() {
  fs.rmSync(DIR, { recursive: true, force: true });
}
