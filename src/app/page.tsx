"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties } from "react";
import type { CustomerSummary, OutRow } from "@/lib/types";

/* ───────────────────────────── types ───────────────────────────── */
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
type Mode = "light" | "dark";
type ThemeId = "ocean" | "ruby" | "gold" | "silver" | "christmas" | "diwali";

const THEMES: { id: ThemeId; label: string; sw: string }[] = [
  { id: "ocean", label: "Ocean", sw: "linear-gradient(135deg,#2563eb,#06b6d4)" },
  { id: "ruby", label: "Ruby", sw: "linear-gradient(135deg,#b3122a,#ff5a6e)" },
  { id: "gold", label: "Golden", sw: "linear-gradient(135deg,#b8860b,#f6d365)" },
  { id: "silver", label: "Silver", sw: "linear-gradient(135deg,#6b778c,#d5dbe6)" },
  { id: "christmas", label: "🎄 Christmas", sw: "linear-gradient(135deg,#c8102e 50%,#1f8a4c 50%)" },
  { id: "diwali", label: "🪔 Diwali", sw: "linear-gradient(135deg,#ff7a00,#ffc300)" },
];

/* ───────────────────────────── helpers ───────────────────────────── */
const fmt = (n: number | null) =>
  n === null || n === undefined ? "" : n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fd = (s: string | null) => (s ? s.split("-").reverse().join("-") : "");
const isSalesReturnType = (t: string) => /sales?\s*return/i.test(t || "");

/** smooth count-up for the KPI tiles */
function useCountUp(target: number, ms = 900) {
  const [v, setV] = useState(0);
  const from = useRef(0);
  useEffect(() => {
    const start = performance.now();
    const f = from.current;
    let raf = 0;
    const tick = (t: number) => {
      const p = Math.min(1, (t - start) / ms);
      const e = 1 - Math.pow(1 - p, 3);
      const val = f + (target - f) * e;
      from.current = val;
      setV(val);
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, ms]);
  return v;
}
function Num({ v }: { v: number }) {
  return <>{fmt(useCountUp(v))}</>;
}

/** falling snow / rising sparks (deterministic, so no hydration mismatch) */
function Particles({ kind }: { kind: "snow" | "spark" }) {
  const items = useMemo(
    () =>
      Array.from({ length: kind === "snow" ? 46 : 26 }, (_, i) => {
        const r = (n: number) => {
          const x = Math.sin(i * 9301 + n * 49297) * 233280;
          return x - Math.floor(x);
        };
        return {
          left: r(1) * 100,
          size: kind === "snow" ? 3 + r(2) * 6 : 2 + r(2) * 4,
          dur: (kind === "snow" ? 8 : 7) + r(3) * 8,
          delay: -r(4) * 14,
          drift: (r(5) - 0.5) * 90,
        };
      }),
    [kind]
  );
  return (
    <div className="ko-fx" aria-hidden>
      {items.map((p, i) => (
        <span
          key={i}
          className={"ko-" + kind}
          style={{ left: p.left + "%", width: p.size, height: p.size, animationDuration: p.dur + "s", animationDelay: p.delay + "s", ["--dx" as string]: p.drift + "px" } as CSSProperties}
        />
      ))}
    </div>
  );
}

function Lights() {
  const colors = ["#ff3b3b", "#ffd34d", "#3bd16f", "#4da3ff"];
  return (
    <div className="ko-lights" aria-hidden>
      {Array.from({ length: 30 }, (_, i) => (
        <span key={i} style={{ ["--c" as string]: colors[i % 4], ["--i" as string]: i } as CSSProperties} />
      ))}
    </div>
  );
}

const SunIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
  </svg>
);
const MoonIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />
  </svg>
);

/* ───────────────────────────── page ───────────────────────────── */
export default function Home() {
  const [theme, setTheme] = useState<ThemeId>("ocean");
  const [mode, setMode] = useState<Mode>("light");
  const [ready, setReady] = useState(false);

  const [file, setFile] = useState<File | null>(null);
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  const [res, setRes] = useState<ApiResult | null>(null);
  const [saved, setSaved] = useState<SavedState | null>(null);
  const [cust, setCust] = useState("ALL");
  const [srOnly, setSrOnly] = useState(false);
  const [warnOpen, setWarnOpen] = useState(false);
  const [drag, setDrag] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  // remember theme + mode (falls back to the system light/dark setting)
  useEffect(() => {
    try {
      const t = localStorage.getItem("ko-theme") as ThemeId | null;
      const m = localStorage.getItem("ko-mode") as Mode | null;
      if (t && THEMES.some((x) => x.id === t)) setTheme(t);
      if (m === "light" || m === "dark") setMode(m);
      else if (window.matchMedia?.("(prefers-color-scheme: dark)").matches) setMode("dark");
    } catch {}
    setReady(true);
  }, []);
  useEffect(() => {
    if (!ready) return;
    try {
      localStorage.setItem("ko-theme", theme);
      localStorage.setItem("ko-mode", mode);
    } catch {}
  }, [theme, mode, ready]);

  const loadSaved = useCallback(async () => {
    const r = await fetch("/api/state", { cache: "no-store" });
    if (r.ok) setSaved(await r.json());
  }, []);
  useEffect(() => { loadSaved(); }, [loadSaved]);

  async function run(commit: boolean) {
    if (!file) return;
    setBusy(true); setErr(""); setMsg(""); setCust("ALL"); setWarnOpen(false);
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
    () =>
      res
        ? res.rows.filter(
            (r) =>
              (cust === "ALL" || r.customerNo === cust) &&
              (!srOnly || !!r.saleReturnRef || isSalesReturnType(r.creditDocType))
          )
        : [],
    [res, cust, srOnly]
  );
  const shown = useMemo(() => filtered.slice(0, LIMIT), [filtered]);
  const hasOpening = (saved?.customers.length ?? 0) > 0;

  const totals = useMemo(() => {
    const t = { debit: 0, credit: 0, knocked: 0, udebit: 0, ucredit: 0, sr: 0 };
    if (!res) return t;
    for (const s of res.summary) {
      t.debit += s.totalDebit; t.credit += s.totalCredit; t.knocked += s.knockedOff;
      t.udebit += s.unadjustedDebit; t.ucredit += s.unadjustedCredit;
    }
    t.sr = res.rows.filter((r) => !!r.saleReturnRef && r.knockOff !== null).length;
    return t;
  }, [res]);

  const fx: "snow" | "spark" | null =
    theme === "christmas" ? "snow" : theme === "gold" || theme === "diwali" || theme === "ruby" ? "spark" : null;
  const warnShown = res ? (res.warnings.length <= 3 || warnOpen ? res.warnings : []) : [];

  return (
    <div className="ko-root" data-theme={theme} data-mode={mode}>
      <style dangerouslySetInnerHTML={{ __html: CSS }} />
      <div className="ko-blob b1" />
      <div className="ko-blob b2" />
      {theme === "christmas" && <Lights />}
      {fx && <Particles key={theme} kind={fx} />}

      <div className="ko-wrap" role="main">
        {/* ── header ── */}
        <header className="ko-top">
          <div className="ko-brand">
            <div className="ko-logo" aria-hidden>
              <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                <path d="M4 12l5 5L20 6" />
              </svg>
            </div>
            <div>
              <h1>Knock-Off Generator</h1>
              <p className="ko-sub">
                Upload the raw sheet. Credits are knocked off against debits party-wise using <b>FOR SORTING</b>, then <b>Overdue date</b>.
                A <b>Credit Note Sales Return</b> is adjusted first against the invoice number in <b>Sale return invoice reference</b>{" "}
                (matched with Document No., all product lines in file order); only the amount left over follows the normal rule.
                Whatever stays unadjusted can be saved and is automatically used as opening balance next time.
              </p>
            </div>
          </div>
          <div className="ko-ctl">
            <div className="ko-themes" role="group" aria-label="Theme">
              {THEMES.map((t) => (
                <button
                  key={t.id}
                  className={"ko-chip" + (theme === t.id ? " on" : "")}
                  onClick={() => setTheme(t.id)}
                  title={t.label}
                >
                  <i style={{ ["--sw" as string]: t.sw } as CSSProperties} />
                  {t.label}
                </button>
              ))}
            </div>
            <button
              className="ko-mode"
              onClick={() => setMode(mode === "dark" ? "light" : "dark")}
              aria-label={mode === "dark" ? "Switch to light mode" : "Switch to dark mode"}
              title={mode === "dark" ? "Light mode" : "Dark mode"}
            >
              <span key={mode} className="ko-ico">{mode === "dark" ? <SunIcon /> : <MoonIcon />}</span>
            </button>
          </div>
        </header>

        {/* ── saved balances ── */}
        <section className="ko-card" style={{ animationDelay: "60ms" }}>
          <h2 className="ko-h2">Unadjusted balances saved in application (opening balance for the next upload)</h2>
          {hasOpening ? (
            <div className="ko-tw" style={{ maxHeight: 220 }}>
              <table>
                <thead><tr><th>Customer No.</th><th>Name</th><th>Unadjusted debit</th><th>Debit items</th><th>Unadjusted credit</th><th>Credit items</th></tr></thead>
                <tbody>
                  {saved!.customers.map((c, i) => (
                    <tr key={c.customerNo} style={{ ["--i" as string]: Math.min(i, 30) } as CSSProperties}>
                      <td>{c.customerNo}</td><td>{c.customerName}</td>
                      <td className="n">{fmt(c.openDebit)}</td><td className="n">{c.debitItems}</td>
                      <td className="n">{fmt(c.openCredit)}</td><td className="n">{c.creditItems}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="ko-muted">Nothing saved yet — the first upload starts from its own Opening Balance rows (or zero).</div>
          )}
          {saved && saved.batches.length > 0 && (
            <>
              <h2 className="ko-h2" style={{ marginTop: 18 }}>Saved batches</h2>
              <div className="ko-tw" style={{ maxHeight: 180 }}>
                <table>
                  <thead><tr><th>#</th><th>Label</th><th>File</th><th>Saved on</th><th>Lines</th><th>Skipped dup.</th><th>Excel</th></tr></thead>
                  <tbody>
                    {saved.batches.map((b, i) => (
                      <tr key={b.id} style={{ ["--i" as string]: Math.min(i, 30) } as CSSProperties}>
                        <td>{i + 1}</td><td>{b.label}</td><td>{b.fileName}</td>
                        <td>{new Date(b.createdAt).toLocaleString("en-IN")}</td>
                        <td className="n">{b.rowsProcessed}</td><td className="n">{b.skippedDuplicates}</td>
                        <td><a className="ko-link" href={`/api/batches/${b.id}`}>Download</a></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="ko-row"><button className="ko-btn alt" onClick={undo}>↶ Undo last saved batch</button></div>
            </>
          )}
          <div className="ko-row">
            <button className="ko-btn danger" disabled={busy || !saved || (saved.batches.length === 0 && saved.customers.length === 0)} onClick={clearAll}>
              Clear all saved data (reset)
            </button>
          </div>
        </section>

        {/* ── upload ── */}
        <section className="ko-card" style={{ animationDelay: "140ms" }}>
          {busy && <div className="ko-bar" />}
          <div
            className={"ko-drop" + (drag ? " on" : "") + (file ? " has" : "")}
            onClick={() => input.current?.click()}
            onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => { e.preventDefault(); setDrag(false); const f = e.dataTransfer.files?.[0]; if (f) { setFile(f); setRes(null); } }}
          >
            <div className="ico" aria-hidden>
              <svg width="38" height="38" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 16V4M7 9l5-5 5 5" /><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3" />
              </svg>
            </div>
            {file ? <b>{file.name}</b> : <b>Click or drop an .xlsx file here</b>}
            <small>
              The sheet that has the required columns (including “Sale return invoice reference”) is read as raw data. Rows with Document Type
              “Opening Balance” are used as opening balance (earliest month per party).
            </small>
            <input ref={input} type="file" accept=".xlsx" hidden onChange={(e) => { setFile(e.target.files?.[0] ?? null); setRes(null); }} />
          </div>
          <div className="ko-row">
            <input className="ko-txt" placeholder="Batch label, e.g. Oct 2026 (optional)" value={label} onChange={(e) => setLabel(e.target.value)} />
            <button className="ko-btn" disabled={!file || busy} onClick={() => run(false)}>
              {busy && <span className="ko-spin" />}{busy ? "Processing…" : "1. Generate (preview)"}
            </button>
            {res && <button className="ko-btn alt" onClick={download}>⬇ Download Excel</button>}
            {res && !res.committed && (
              <button className="ko-btn" disabled={busy} onClick={() => run(true)}>2. Save unadjusted balances to application</button>
            )}
          </div>
          {hasOpening && <div className="ko-muted" style={{ marginTop: 10 }}>Saved opening balance above will be included in this run.</div>}
          {err && <div className="ko-msg err">{err}</div>}
          {msg && <div className="ko-msg ok">{msg}</div>}
          {res && res.warnings.length > 0 && (
            <div className="ko-msg warn">
              {res.warnings.length > 3 && (
                <button className="ko-warnbtn" onClick={() => setWarnOpen(!warnOpen)}>
                  ⚠ {res.warnings.length} warnings — {warnOpen ? "hide" : "show"}
                </button>
              )}
              {warnShown.map((w, i) => <div key={i}>{w}</div>)}
            </div>
          )}
        </section>

        {res && (
          <>
            {/* ── KPI tiles ── */}
            <div className="ko-kpis">
              {[
                ["Total debit", totals.debit],
                ["Total credit", totals.credit],
                ["Knocked off", totals.knocked],
                ["Unadjusted debit", totals.udebit],
                ["Unadjusted credit", totals.ucredit],
              ].map(([l, v], i) => (
                <div className="ko-kpi" key={l as string} style={{ animationDelay: i * 70 + "ms" }}>
                  <small>{l as string}</small>
                  <strong><Num v={v as number} /></strong>
                </div>
              ))}
              <div className="ko-kpi" style={{ animationDelay: "350ms" }}>
                <small>Sales-return knock-offs by invoice</small>
                <strong>{totals.sr}</strong>
              </div>
            </div>

            {/* ── summary ── */}
            <section className="ko-card" style={{ animationDelay: "120ms" }}>
              <h2 className="ko-h2">Summary by party</h2>
              <div className="ko-tw" style={{ maxHeight: 260 }}>
                <table>
                  <thead><tr>
                    <th>Customer No.</th><th>Name</th><th>Opening Debit</th><th>Opening Credit</th><th>Total Debit</th><th>Total Credit</th>
                    <th>Knocked Off</th><th>Unadjusted Debit</th><th>Unadjusted Credit</th>
                  </tr></thead>
                  <tbody>
                    {res.summary.map((s, i) => (
                      <tr key={s.customerNo} style={{ ["--i" as string]: Math.min(i, 30) } as CSSProperties}>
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
            </section>

            {/* ── output ── */}
            <section className="ko-card" style={{ animationDelay: "200ms" }}>
              <h2 className="ko-h2">
                Knock-off output ({filtered.length} rows{filtered.length > LIMIT ? `, showing first ${LIMIT} - pick a party or download the Excel for all` : ""})
              </h2>
              <div className="ko-row" style={{ marginTop: 0, marginBottom: 14 }}>
                <label className="ko-lbl">Party</label>
                <select className="ko-sel" value={cust} onChange={(e) => setCust(e.target.value)}>
                  <option value="ALL">All parties</option>
                  {res.summary.map((s) => (
                    <option key={s.customerNo} value={s.customerNo}>{s.customerNo} – {s.customerName}</option>
                  ))}
                </select>
                <label className="ko-check">
                  <input type="checkbox" checked={srOnly} onChange={(e) => setSrOnly(e.target.checked)} />
                  <span>Sales returns only</span>
                </label>
                <button className="ko-btn alt" onClick={download}>⬇ Download Excel</button>
              </div>
              <div className="ko-tw">
                <table>
                  <thead><tr>
                    <th>Cust. No.</th><th>Customer Name</th><th>Posting Date (Dr)</th><th>Doc No.</th><th>Doc Type</th><th>Base Line</th>
                    <th>Product</th><th>Remark 2</th><th>Remark</th><th>Terms</th><th>Overdue date</th><th>Debit Amount</th><th>Unadjusted Debit</th>
                    <th>Posting Date (Cr)</th><th>Doc No.</th><th>Doc Type</th><th>Ref. Date</th><th>Base Line</th>
                    <th>Sale return invoice reference</th>
                    <th>Credit Amount</th><th>Knock off Amt</th><th>Unadjusted Credit</th><th>Source</th>
                  </tr></thead>
                  <tbody>
                    {shown.map((r, i) => (
                      <tr
                        key={i}
                        className={(i === 0 || shown[i - 1].customerNo !== r.customerNo ? "first" : "") + (r.isTotal ? " tot" : "")}
                        style={{ ["--i" as string]: Math.min(i, 30) } as CSSProperties}
                      >
                        <td>{r.customerNo}</td><td>{r.customerName}</td><td>{fd(r.debitPostingDate)}</td>
                        <td>{r.debitDocNo}</td><td>{r.debitDocType}</td><td>{fd(r.debitBaseLine)}</td>
                        <td>{r.product}</td><td>{r.remark2}</td><td>{r.remark}</td><td>{r.paymentTerms}</td><td>{fd(r.overdueDate)}</td>
                        <td className="n">{fmt(r.debitAmount)}</td>
                        <td className="cf">{r.debitFlag}</td>
                        <td>{fd(r.creditPostingDate)}</td><td>{r.creditDocNo}</td><td>{r.creditDocType}</td>
                        <td>{fd(r.creditRefDate)}</td><td>{fd(r.creditBaseLine)}</td>
                        <td className={r.isTotal ? "yl" : ""}>{r.isTotal ? "Total" : r.saleReturnRef ? <span className="ko-pill">{r.saleReturnRef}</span> : null}</td>
                        <td className={"n" + (r.isTotal ? " yl" : "")}>{fmt(r.creditAmount)}</td><td className={"n" + (r.isTotal ? " yl" : "")}>{fmt(r.knockOff)}</td><td className="ua">{r.creditFlag}</td>
                        <td>{r.source}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        )}
      </div>
    </div>
  );
}

/* ───────────────────────────── styles (themes, light/dark, animation) ───────────────────────────── */
const CSS = `
body{margin:0}
.ko-root,.ko-root *{box-sizing:border-box}
.ko-root{
  position:relative;min-height:100vh;overflow-x:hidden;color:var(--text);
  font-family:Inter,system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;
  background:
    radial-gradient(1100px 600px at 8% -10%,color-mix(in srgb,var(--accent) 20%,transparent),transparent 60%),
    radial-gradient(900px 600px at 105% 0%,color-mix(in srgb,var(--accent2) 18%,transparent),transparent 60%),
    var(--bg);
  transition:background .5s ease,color .3s ease;
}

/* ---- modes ---- */
.ko-root[data-mode="light"]{
  color-scheme:light;
  --bg:#f3f5fb;--surface:rgba(255,255,255,.82);--surface-solid:#fff;--input:#fff;
  --text:#142038;--muted:#5b6882;--border:rgba(20,32,56,.12);--shadow:0 12px 34px rgba(20,32,56,.08);
  --row-alt:rgba(20,32,56,.03);--bad:#c0262d;--good:#157347;--warn:#9a6700;--snow:#bcd3ee;
}
.ko-root[data-mode="dark"]{
  color-scheme:dark;
  --bg:#0b0f1d;--surface:rgba(22,28,48,.74);--surface-solid:#161c30;--input:#10162a;
  --text:#e9edf8;--muted:#9aa6c4;--border:rgba(255,255,255,.1);--shadow:0 14px 40px rgba(0,0,0,.45);
  --row-alt:rgba(255,255,255,.035);--bad:#ff7b84;--good:#4ade80;--warn:#fbbf24;--snow:#ffffff;
}

/* ---- themes ---- */
.ko-root[data-theme="ocean"]{--accent:#2563eb;--accent2:#06b6d4;--on-accent:#fff;--glow:rgba(37,99,235,.35);--spark:#7dd3fc}
.ko-root[data-theme="ruby"]{--accent:#c0152f;--accent2:#ff5a6e;--on-accent:#fff;--glow:rgba(220,38,60,.38);--spark:#ff4d5e}
.ko-root[data-theme="gold"]{--accent:#b98a10;--accent2:#f4cf5c;--on-accent:#2a1d00;--glow:rgba(212,160,23,.42);--spark:#ffd34d}
.ko-root[data-theme="silver"]{--accent:#5f6b80;--accent2:#aab4c6;--on-accent:#fff;--glow:rgba(120,134,158,.4);--spark:#dfe5ee}
.ko-root[data-theme="silver"][data-mode="dark"]{--accent:#aeb8ca;--accent2:#e5eaf3;--on-accent:#0f1420}
.ko-root[data-theme="christmas"]{--accent:#c8102e;--accent2:#1f8a4c;--on-accent:#fff;--glow:rgba(200,16,46,.38);--spark:#ffd34d}
.ko-root[data-theme="diwali"]{--accent:#ff7a00;--accent2:#ffc300;--on-accent:#2a1500;--glow:rgba(255,140,0,.45);--spark:#ffb020}
.ko-root{--grad:linear-gradient(120deg,var(--accent),var(--accent2))}

/* ---- ambient background ---- */
.ko-blob{position:fixed;width:46vmax;height:46vmax;border-radius:50%;filter:blur(90px);opacity:.28;pointer-events:none;z-index:0;
  animation:ko-float 20s ease-in-out infinite alternate}
.ko-blob.b1{left:-14vmax;top:30vh;background:var(--accent)}
.ko-blob.b2{right:-16vmax;bottom:-12vmax;background:var(--accent2);animation-delay:-8s}
.ko-fx{position:fixed;inset:0;pointer-events:none;z-index:0;overflow:hidden}
.ko-snow{position:absolute;top:-12px;border-radius:50%;background:var(--snow);opacity:.85;box-shadow:0 0 6px var(--snow);animation:ko-snow linear infinite}
.ko-spark{position:absolute;bottom:-10px;border-radius:50%;background:var(--spark);box-shadow:0 0 10px 2px var(--spark);opacity:0;animation:ko-spark ease-in infinite}
.ko-lights{position:fixed;top:0;left:0;right:0;height:30px;display:flex;justify-content:space-between;padding:0 8px;pointer-events:none;z-index:3}
.ko-lights::before{content:"";position:absolute;left:0;right:0;top:3px;height:2px;background:#2d4a33;opacity:.7}
.ko-lights span{position:relative;top:4px;width:10px;height:15px;border-radius:50% 50% 50% 50%/60% 60% 40% 40%;background:var(--c);
  box-shadow:0 0 12px 3px var(--c);animation:ko-blink 1.8s ease-in-out infinite;animation-delay:calc(var(--i)*-.23s)}

/* ---- layout ---- */
.ko-wrap{position:relative;z-index:1;max-width:1560px;margin:0 auto;padding:34px 24px 90px}
.ko-top{display:flex;justify-content:space-between;align-items:flex-start;gap:20px;flex-wrap:wrap;animation:ko-rise .6s cubic-bezier(.2,.8,.2,1) both}
.ko-brand{display:flex;gap:16px;align-items:flex-start;flex:1 1 520px;min-width:0}
.ko-logo{flex:none;width:52px;height:52px;border-radius:16px;display:grid;place-items:center;color:var(--on-accent);background:var(--grad);
  box-shadow:0 8px 24px var(--glow);animation:ko-pulse 3.2s ease-in-out infinite}
.ko-root h1{margin:0;font-size:clamp(26px,4vw,40px);font-weight:800;letter-spacing:-.02em;line-height:1.1;
  background:linear-gradient(90deg,var(--accent),var(--accent2),var(--accent));background-size:200% auto;
  -webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent;color:transparent;animation:ko-shine 6s linear infinite}
.ko-sub{margin:10px 0 0;color:var(--muted);line-height:1.6;font-size:14px;max-width:960px}
.ko-sub b{color:var(--text)}
.ko-muted{color:var(--muted);font-size:14px}

/* ---- theme + mode controls ---- */
.ko-ctl{display:flex;gap:10px;align-items:center;flex-wrap:wrap}
.ko-themes{display:flex;gap:4px;flex-wrap:wrap;padding:5px;border-radius:999px;background:var(--surface);border:1px solid var(--border);backdrop-filter:blur(12px);box-shadow:var(--shadow)}
.ko-chip{display:flex;align-items:center;gap:7px;border:0;background:transparent;color:var(--muted);padding:7px 12px;border-radius:999px;cursor:pointer;
  font:600 12.5px/1 inherit;font-family:inherit;transition:background .25s,color .25s,transform .2s,box-shadow .25s}
.ko-chip i{width:13px;height:13px;border-radius:50%;background:var(--sw);box-shadow:0 0 0 2px var(--surface-solid),0 0 0 3px var(--border)}
.ko-chip:hover{color:var(--text);transform:translateY(-1px)}
.ko-chip.on{background:var(--grad);color:var(--on-accent);box-shadow:0 6px 16px var(--glow)}
.ko-mode{width:42px;height:42px;border-radius:50%;border:1px solid var(--border);background:var(--surface);color:var(--text);cursor:pointer;display:grid;place-items:center;
  backdrop-filter:blur(12px);box-shadow:var(--shadow);transition:transform .25s,border-color .25s}
.ko-mode:hover{transform:rotate(18deg) scale(1.08);border-color:var(--accent)}
.ko-ico{display:grid;animation:ko-spin-in .5s cubic-bezier(.2,.8,.2,1) both}

/* ---- cards ---- */
.ko-card{position:relative;overflow:hidden;margin-top:20px;padding:22px 24px;border-radius:20px;background:var(--surface);backdrop-filter:blur(14px);
  border:1px solid var(--border);box-shadow:var(--shadow);animation:ko-rise .65s cubic-bezier(.2,.8,.2,1) both;transition:border-color .3s,box-shadow .3s}
.ko-card:hover{border-color:color-mix(in srgb,var(--accent) 38%,var(--border))}
.ko-h2{display:flex;align-items:center;gap:10px;margin:0 0 14px;font-size:16px;font-weight:700}
.ko-h2::before{content:"";width:5px;height:18px;border-radius:4px;background:var(--grad)}
.ko-row{display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin-top:16px}
.ko-link{color:var(--accent);font-weight:600;text-decoration:none}
.ko-link:hover{text-decoration:underline}

/* ---- KPI tiles ---- */
.ko-kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:14px;margin-top:20px}
.ko-kpi{position:relative;overflow:hidden;padding:16px 18px 14px;border-radius:16px;background:var(--surface);backdrop-filter:blur(12px);border:1px solid var(--border);
  box-shadow:var(--shadow);animation:ko-rise .6s cubic-bezier(.2,.8,.2,1) both;transition:transform .25s,box-shadow .25s}
.ko-kpi::before{content:"";position:absolute;left:0;top:0;right:0;height:3px;background:var(--grad)}
.ko-kpi:hover{transform:translateY(-4px);box-shadow:0 16px 34px var(--glow)}
.ko-kpi small{display:block;color:var(--muted);font-size:11.5px;font-weight:600;text-transform:uppercase;letter-spacing:.06em}
.ko-kpi strong{display:block;margin-top:6px;font-size:22px;font-weight:800;font-variant-numeric:tabular-nums}

/* ---- tables ---- */
.ko-tw{overflow:auto;max-height:560px;border:1px solid var(--border);border-radius:14px;background:var(--surface-solid)}
.ko-root table{border-collapse:separate;border-spacing:0;width:100%;font-size:12.5px;background:transparent;color:var(--text)}
.ko-root th{position:sticky;top:0;z-index:2;padding:11px 12px;text-align:center;white-space:nowrap;font-weight:700;font-size:12px;color:var(--on-accent);
  background:var(--grad);border:0}
.ko-root td{padding:8px 12px;white-space:nowrap;border:0;border-bottom:1px solid var(--border);background:transparent;color:var(--text)}
.ko-root tbody tr{animation:ko-row .45s ease both;animation-delay:calc(var(--i,0)*16ms);transition:background .15s}
.ko-root tbody tr:nth-child(even){background:var(--row-alt)}
.ko-root tbody tr:hover{background:color-mix(in srgb,var(--accent) 13%,transparent)}
.ko-root tr.first td{border-top:2px solid var(--accent)}
.ko-root td.n{text-align:right;font-variant-numeric:tabular-nums}
.ko-root td.cf{color:var(--bad);font-weight:700}
.ko-root td.ua{color:var(--warn);font-weight:700}
.ko-root tr.tot td{font-weight:800}
.ko-root td.yl{background:#ffe600;color:#1a1400;text-align:center}
.ko-root td.yl.n{text-align:right}
.ko-pill{display:inline-block;padding:3px 10px;border-radius:999px;font-weight:700;font-size:12px;color:var(--text);
  background:color-mix(in srgb,var(--accent) 20%,transparent);border:1px solid color-mix(in srgb,var(--accent) 55%,transparent);animation:ko-pop .4s cubic-bezier(.2,.9,.3,1.4) both}

/* ---- upload ---- */
.ko-drop{position:relative;overflow:hidden;display:flex;flex-direction:column;align-items:center;gap:8px;text-align:center;padding:34px 20px;cursor:pointer;border-radius:18px;
  border:2px dashed color-mix(in srgb,var(--accent) 60%,transparent);background:color-mix(in srgb,var(--accent) 6%,transparent);
  transition:transform .25s,background .25s,box-shadow .25s,border-color .25s}
.ko-drop::after{content:"";position:absolute;top:0;left:-60%;width:40%;height:100%;background:linear-gradient(100deg,transparent,rgba(255,255,255,.28),transparent);transform:skewX(-18deg);transition:left .7s}
.ko-drop:hover::after{left:130%}
.ko-drop:hover,.ko-drop.on{transform:scale(1.01);background:color-mix(in srgb,var(--accent) 13%,transparent);box-shadow:0 0 0 5px color-mix(in srgb,var(--accent) 18%,transparent)}
.ko-drop.has{border-style:solid}
.ko-drop .ico{color:var(--accent);animation:ko-bob 2.6s ease-in-out infinite}
.ko-drop b{font-size:16px}
.ko-drop small{max-width:760px;color:var(--muted);line-height:1.5}

/* ---- inputs & buttons ---- */
.ko-lbl{font-size:13px;font-weight:600;color:var(--muted)}
.ko-txt,.ko-sel{padding:11px 14px;min-width:240px;border-radius:12px;border:1px solid var(--border);background:var(--input);color:var(--text);font:inherit;font-size:14px;outline:none;
  transition:border-color .2s,box-shadow .2s}
.ko-sel{min-width:220px}
.ko-txt:focus,.ko-sel:focus{border-color:var(--accent);box-shadow:0 0 0 4px color-mix(in srgb,var(--accent) 22%,transparent)}
.ko-check{display:flex;align-items:center;gap:8px;font-size:13.5px;font-weight:600;cursor:pointer;user-select:none}
.ko-check input{accent-color:var(--accent);width:17px;height:17px}
.ko-btn{position:relative;overflow:hidden;border:0;border-radius:12px;padding:11px 18px;font:700 14px/1.2 inherit;font-family:inherit;cursor:pointer;color:var(--on-accent);
  background:var(--grad);background-size:200% 100%;box-shadow:0 8px 20px var(--glow);transition:transform .15s,box-shadow .25s,background-position .45s}
.ko-btn:hover:not(:disabled){transform:translateY(-2px);background-position:100% 0;box-shadow:0 12px 26px var(--glow)}
.ko-btn:active:not(:disabled){transform:translateY(0) scale(.97)}
.ko-btn:disabled{opacity:.5;cursor:not-allowed;box-shadow:none}
.ko-btn.alt{background:transparent;color:var(--text);border:1px solid var(--border);box-shadow:none}
.ko-btn.alt:hover:not(:disabled){border-color:var(--accent);background:color-mix(in srgb,var(--accent) 10%,transparent);box-shadow:none}
.ko-btn.danger{background:transparent;color:var(--bad);border:1px solid color-mix(in srgb,var(--bad) 55%,transparent);box-shadow:none}
.ko-btn.danger:hover:not(:disabled){background:color-mix(in srgb,var(--bad) 12%,transparent);box-shadow:none}
.ko-spin{display:inline-block;width:14px;height:14px;margin-right:9px;vertical-align:-2px;border:2px solid currentColor;border-right-color:transparent;border-radius:50%;animation:ko-rot .7s linear infinite}
.ko-bar{position:absolute;left:0;top:0;right:0;height:3px;overflow:hidden}
.ko-bar::after{content:"";position:absolute;top:0;bottom:0;width:38%;background:var(--grad);border-radius:3px;animation:ko-slide 1.1s ease-in-out infinite}

/* ---- messages ---- */
.ko-msg{margin-top:14px;padding:12px 15px;border-radius:12px;font-size:13.5px;line-height:1.55;border:1px solid;animation:ko-slide-in .4s cubic-bezier(.2,.8,.2,1) both}
.ko-msg.err{color:var(--bad);background:color-mix(in srgb,var(--bad) 11%,transparent);border-color:color-mix(in srgb,var(--bad) 40%,transparent)}
.ko-msg.ok{color:var(--good);background:color-mix(in srgb,var(--good) 11%,transparent);border-color:color-mix(in srgb,var(--good) 40%,transparent)}
.ko-msg.warn{color:var(--warn);background:color-mix(in srgb,var(--warn) 11%,transparent);border-color:color-mix(in srgb,var(--warn) 40%,transparent);max-height:260px;overflow:auto}
.ko-warnbtn{border:0;background:transparent;color:inherit;font:700 13.5px inherit;font-family:inherit;cursor:pointer;padding:0 0 6px;text-decoration:underline}

/* ---- keyframes ---- */
@keyframes ko-rise{from{opacity:0;transform:translateY(20px)}to{opacity:1;transform:none}}
@keyframes ko-row{from{opacity:0;transform:translateX(-8px)}to{opacity:1;transform:none}}
@keyframes ko-pop{from{opacity:0;transform:scale(.6)}to{opacity:1;transform:none}}
@keyframes ko-shine{to{background-position:200% center}}
@keyframes ko-float{from{transform:translate(0,0) scale(1)}to{transform:translate(6vmax,-5vmax) scale(1.15)}}
@keyframes ko-pulse{0%,100%{box-shadow:0 8px 24px var(--glow)}50%{box-shadow:0 8px 36px var(--glow),0 0 0 8px color-mix(in srgb,var(--accent) 14%,transparent)}}
@keyframes ko-bob{0%,100%{transform:translateY(0)}50%{transform:translateY(-7px)}}
@keyframes ko-rot{to{transform:rotate(360deg)}}
@keyframes ko-slide{0%{left:-40%}100%{left:100%}}
@keyframes ko-slide-in{from{opacity:0;transform:translateY(-8px)}to{opacity:1;transform:none}}
@keyframes ko-spin-in{from{opacity:0;transform:rotate(-120deg) scale(.5)}to{opacity:1;transform:none}}
@keyframes ko-snow{0%{transform:translate(0,-6vh)}100%{transform:translate(var(--dx),108vh)}}
@keyframes ko-spark{0%{opacity:0;transform:translate(0,0) scale(.6)}15%{opacity:.95}100%{opacity:0;transform:translate(var(--dx),-85vh) scale(1.2)}}
@keyframes ko-blink{0%,100%{opacity:1}50%{opacity:.3}}

@media (max-width:700px){.ko-wrap{padding:24px 14px 70px}.ko-card{padding:18px 16px}.ko-txt,.ko-sel{min-width:100%}}
@media (prefers-reduced-motion:reduce){
  .ko-root *,.ko-root *::before,.ko-root *::after{animation-duration:.001ms !important;animation-iteration-count:1 !important;transition-duration:.001ms !important}
  .ko-fx,.ko-blob{display:none}
}
`;