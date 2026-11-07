import { NextRequest, NextResponse } from "next/server";
import { parseWorkbook } from "@/lib/parse";
import { runKnockOff } from "@/lib/knockoff";
import { buildWorkbook } from "@/lib/writeWorkbook";
import { commitBatch, loadState, rowKey, sha256 } from "@/lib/store";
import { applyOpeningBalanceRule } from "@/lib/openingBalance";
import type { RawRow } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * POST multipart: file (.xlsx), commit ("true" to save carry-forward), label (optional)
 * Without commit it is a preview: nothing is saved.
 */
export async function POST(req: NextRequest) {
  try {
    const form = await req.formData();
    const file = form.get("file");
    const commit = form.get("commit") === "true";
    const label = String(form.get("label") ?? "").trim();
    if (!(file instanceof File)) return NextResponse.json({ error: "No file uploaded." }, { status: 400 });
    if (!/\.xlsx$/i.test(file.name)) return NextResponse.json({ error: "Please upload an .xlsx file." }, { status: 400 });

    const buf = Buffer.from(await file.arrayBuffer());
    const fileHash = sha256(buf);
    const state = loadState();
    const prevBatch = state.batches.find((b) => b.fileHash === fileHash);
    if (commit && prevBatch)
      return NextResponse.json(
        { error: `This exact file was already saved as "${prevBatch.label}". Undo that batch first if you want to re-save it.` },
        { status: 409 }
      );

    const { rows: parsed, warnings: pw } = await parseWorkbook(buf);
    const rows = parsed;
    if (!rows.length) return NextResponse.json({ error: "No data rows found in the first sheet." }, { status: 400 });

    // opening-balance rule (earliest month per party; ignored for parties already saved)
    const ob = applyOpeningBalanceRule(parsed, new Set(Object.keys(state.customers)));

    // skip lines already processed in earlier saved batches (prevents double counting)
    const seenBy = new Map<string, Set<string>>();
    const fresh: RawRow[] = [];
    const skipped: RawRow[] = [];
    for (const r of ob.rows) {
      let seen = seenBy.get(r.customerNo);
      if (!seen) { seen = new Set(state.customers[r.customerNo]?.processedKeys ?? []); seenBy.set(r.customerNo, seen); }
      if (seen.has(rowKey(r))) skipped.push(r);
      else fresh.push(r);
    }

    const openings = Object.values(state.customers).filter((c) => c.debits.length || c.credits.length);
    const result = runKnockOff(fresh, openings);
    const warnings = [...pw, ...ob.warnings, ...result.warnings];
    if (prevBatch) warnings.unshift(`This exact file was already saved earlier as "${prevBatch.label}".`);
    if (skipped.length)
      warnings.unshift(
        `${skipped.length} line(s) were already processed in earlier saved batches and were skipped (docs: ${[
          ...new Set(skipped.map((r) => r.docNo)),
        ].slice(0, 8).join(", ")}${skipped.length > 8 ? ", …" : ""}).`
      );
    result.warnings = warnings;

    const xlsx = await buildWorkbook(result);
    let batchId: string | null = null;
    if (commit) {
      if (!fresh.length)
        return NextResponse.json({ error: "Nothing new to save: all lines were already processed." }, { status: 409 });
      batchId = commitBatch(state, result, fresh, { label, fileName: file.name, fileHash, skippedDuplicates: skipped.length }, xlsx).id;
    }

    return NextResponse.json({
      rows: result.rows,
      summary: result.summary,
      warnings,
      committed: commit,
      batchId,
      fileName: file.name.replace(/\.xlsx$/i, "") + "_knockoff.xlsx",
      fileBase64: xlsx.toString("base64"),
    });
  } catch (e: any) {
    return NextResponse.json({ error: e?.message ?? "Processing failed." }, { status: 500 });
  }
}
