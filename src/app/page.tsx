"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CustomerSummary, OutRow } from "@/lib/types";

interface ApiResult {
  rows: OutRow[];
  summary: CustomerSummary[];
  warnings: string[];
  committed: boolean;
  batchId: string | null;
  fileName: string;
  fileBase64: string;
}
interface SavedState {
  customers: { customerNo: string; customerName: string; openDebit: number; openCredit: number; debitItems: number; creditItems: number }[];
  batches: { id: string; label: string; fileName: string; createdAt: string; rowsProcessed: number; skippedDuplicates: number }[];
}

const fmt = (n: number | null) =>
  n === null || n === undefined ? "" : n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fd = (s: string | null) => (s ? s.split("-").reverse().join("-") : "");

export default function Home() {
  const [file, setFile] = useState<File | null>(null);
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  const [res, setRes] = useState<ApiResult | null>(null);
  const [saved, setSaved] = useState<SavedState | null>(null);
  const [cust, setCust] = useState("ALL");
  const [drag, setDrag] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const loadSaved = useCallback(async () => {
    const r = await fetch("/api/state", { cache: "no-store" });
    if (r.ok) setSaved(await r.json());
  }, []);
  useEffect(() => { loadSaved(); }, [loadSaved]);

  async function run(commit: boolean) {
    if (!file) return;
    setBusy(true); setErr(""); setMsg(""); setCust("ALL");
    if (!commit) setRes(null);
    try {
      const f = new FormData();
      f.append("file", file);
      f.append("commit", String(commit));
      f.append("label", label);
      const r = await fetch("/api/knockoff", { method: "POST", body: f });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Failed");
      setRes(j);
      if (commit) { setMsg("Unadjusted balances saved. They will be used as opening balance for the next upload."); await loadSaved(); }
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function undo() {
    if (!confirm("Undo the most recent saved batch? Carry-forward goes back to the previous state.")) return;
    const r = await fetch("/api/batches/undo", { method: "POST" });
    const j = await r.json();
    if (!r.ok) setErr(j.error); else { setMsg(`Undone: ${j.undone}`); setRes(null); await loadSaved(); }
  }

  async function clearAll() {
    if (!confirm("Delete ALL saved data (opening balances / carry-forward, saved batches and their Excel files)? This cannot be undone.")) return;
    setBusy(true); setErr(""); setMsg("");
    try {
      const r = await fetch("/api/clear", { method: "POST" });
      if (!r.ok) throw new Error((await r.json()).error || "Failed to clear");
      setRes(null); setFile(null); setCust("ALL");
      if (input.current) input.current.value = "";
      setMsg("All saved data cleared. You are starting from scratch.");
      await loadSaved();
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }

  function download() {
    if (!res) return;
    const bin = atob(res.fileBase64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const url = URL.createObjectURL(
      new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" })
    );
    const a = document.createElement("a");
    a.href = url; a.download = res.fileName; a.click();
    URL.revokeObjectURL(url);
  }

  const LIMIT = 500;
  const filtered = useMemo(
    () => (res ? res.rows.filter((r) => cust === "ALL" || r.customerNo === cust) : []),
    [res, cust]
  );
  const shown = useMemo(() => filtered.slice(0, LIMIT), [filtered]);
  const hasOpening = (saved?.customers.length ?? 0) > 0;

  return (
    <main>
      <h1>Knock-Off Generator</h1>
      <p className="sub">
        Upload the raw sheet. Credits are knocked off against debits party-wise using <b>FOR SORTING</b>, then{" "}
        <b>Overdue date</b>. Whatever stays unadjusted (debit or credit) can be saved and is automatically used as opening balance next time.
      </p>

      <div className="card">
        <h2>Unadjusted balances saved in application (opening balance for the next upload)</h2>
        {hasOpening ? (
          <div className="tw" style={{ maxHeight: 220 }}>
            <table>
              <thead><tr><th>Customer No.</th><th>Name</th><th>Unadjusted debit</th><th>Debit items</th><th>Unadjusted credit</th><th>Credit items</th></tr></thead>
              <tbody>
                {saved!.customers.map((c) => (
                  <tr key={c.customerNo}>
                    <td>{c.customerNo}</td><td>{c.customerName}</td>
                    <td className="n">{fmt(c.openDebit)}</td><td className="n">{c.debitItems}</td>
                    <td className="n">{fmt(c.openCredit)}</td><td className="n">{c.creditItems}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <div className="sub" style={{ margin: 0 }}>Nothing saved yet — the first upload starts from its own Opening Balance rows (or zero).</div>}
        {saved && saved.batches.length > 0 && (
          <>
            <h2 style={{ marginTop: 16 }}>Saved batches</h2>
            <div className="tw" style={{ maxHeight: 180 }}>
              <table>
                <thead><tr><th>#</th><th>Label</th><th>File</th><th>Saved on</th><th>Lines</th><th>Skipped dup.</th><th>Excel</th></tr></thead>
                <tbody>
                  {saved.batches.map((b, i) => (
                    <tr key={b.id}>
                      <td>{i + 1}</td><td>{b.label}</td><td>{b.fileName}</td>
                      <td>{new Date(b.createdAt).toLocaleString("en-IN")}</td>
                      <td className="n">{b.rowsProcessed}</td><td className="n">{b.skippedDuplicates}</td>
                      <td><a href={`/api/batches/${b.id}`}>Download</a></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="row"><button className="alt" onClick={undo}>Undo last saved batch</button></div>
          </>
        )}
        <div className="row">
          <button className="danger" disabled={busy || !saved || (saved.batches.length === 0 && saved.customers.length === 0)} onClick={clearAll}>
            Clear all saved data (reset)
          </button>
        </div>
      </div>

      <div className="card">
        <div
          className={"drop" + (drag ? " on" : "")}
          onClick={() => input.current?.click()}
          onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => { e.preventDefault(); setDrag(false); const f = e.dataTransfer.files?.[0]; if (f) { setFile(f); setRes(null); } }}
        >
          {file ? <b>{file.name}</b> : <b>Click or drop an .xlsx file here</b>}
          <small>The first sheet is read as raw data. Rows with Document Type "Opening Balance" are used as opening balance (earliest month per party).</small>
          <input ref={input} type="file" accept=".xlsx" hidden onChange={(e) => { setFile(e.target.files?.[0] ?? null); setRes(null); }} />
        </div>
        <div className="row">
          <input className="txt" placeholder="Batch label, e.g. Oct 2026 (optional)" value={label} onChange={(e) => setLabel(e.target.value)} />
          <button disabled={!file || busy} onClick={() => run(false)}>{busy ? "Processing…" : "1. Generate (preview)"}</button>
          {res && <button className="alt" onClick={download}>Download Excel</button>}
          {res && !res.committed && (
            <button disabled={busy} onClick={() => run(true)}>2. Save unadjusted balances to application</button>
          )}
        </div>
        {hasOpening && <div className="sub" style={{ margin: "10px 0 0" }}>Saved opening balance above will be included in this run.</div>}
        {err && <div className="err">{err}</div>}
        {msg && <div className="ok">{msg}</div>}
        {res && res.warnings.length > 0 && (
          <div className="warn">{res.warnings.map((w, i) => <div key={i}>{w}</div>)}</div>
        )}
      </div>

      {res && (
        <>
          <div className="card">
            <h2>Summary by party</h2>
            <div className="tw" style={{ maxHeight: 260 }}>
              <table>
                <thead><tr>
                  <th>Customer No.</th><th>Name</th><th>Opening Debit</th><th>Opening Credit</th><th>Total Debit</th><th>Total Credit</th>
                  <th>Knocked Off</th><th>Unadjusted Debit</th><th>Unadjusted Credit</th>
                </tr></thead>
                <tbody>
                  {res.summary.map((s) => (
                    <tr key={s.customerNo}>
                      <td>{s.customerNo}</td><td>{s.customerName}</td>
                      <td className="n">{fmt(s.openingDebit)}</td><td className="n">{fmt(s.openingCredit)}</td>
                      <td className="n">{fmt(s.totalDebit)}</td><td className="n">{fmt(s.totalCredit)}</td>
                      <td className="n">{fmt(s.knockedOff)}</td><td className="n">{fmt(s.unadjustedDebit)}</td>
                      <td className="n">{fmt(s.unadjustedCredit)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="card">
            <h2>Knock-off output ({filtered.length} rows{filtered.length > LIMIT ? `, showing first ${LIMIT} - pick a party or download the Excel for all` : ""})</h2>
            <div className="row" style={{ marginTop: 0, marginBottom: 12 }}>
              <label>Party: </label>
              <select value={cust} onChange={(e) => setCust(e.target.value)}>
                <option value="ALL">All parties</option>
                {res.summary.map((s) => (
                  <option key={s.customerNo} value={s.customerNo}>{s.customerNo} – {s.customerName}</option>
                ))}
              </select>
              <button className="alt" onClick={download}>Download Excel</button>
            </div>
            <div className="tw">
              <table>
                <thead><tr>
                  <th>Cust. No.</th><th>Customer Name</th><th>Posting Date (Dr)</th><th>Doc No.</th><th>Doc Type</th><th>Base Line</th>
                  <th>Product</th><th>Remark 2</th><th>Remark</th><th>Terms</th><th>Overdue date</th><th>Debit Amount</th><th>Unadjusted Debit</th>
                  <th>Posting Date (Cr)</th><th>Doc No.</th><th>Doc Type</th><th>Ref. Date</th><th>Base Line</th>
                  <th>Credit Amount</th><th>Unadjusted Credit</th><th>Knock off Amt</th><th>Source</th>
                </tr></thead>
                <tbody>
                  {shown.map((r, i) => (
                    <tr key={i} className={i === 0 || shown[i - 1].customerNo !== r.customerNo ? "first" : ""}>
                      <td>{r.customerNo}</td><td>{r.customerName}</td><td>{fd(r.debitPostingDate)}</td>
                      <td>{r.debitDocNo}</td><td>{r.debitDocType}</td><td>{fd(r.debitBaseLine)}</td>
                      <td>{r.product}</td><td>{r.remark2}</td><td>{r.remark}</td><td>{r.paymentTerms}</td><td>{fd(r.overdueDate)}</td>
                      <td className="n">{fmt(r.debitAmount)}</td>
                      <td className="cf">{r.debitFlag}</td>
                      <td>{fd(r.creditPostingDate)}</td><td>{r.creditDocNo}</td><td>{r.creditDocType}</td>
                      <td>{fd(r.creditRefDate)}</td><td>{fd(r.creditBaseLine)}</td>
                      <td className="n">{fmt(r.creditAmount)}</td><td className="ua">{r.creditFlag}</td><td className="n">{fmt(r.knockOff)}</td>
                      <td>{r.source}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </main>
  );
}
