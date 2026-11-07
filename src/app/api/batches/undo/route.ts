import { NextResponse } from "next/server";
import { undoLastBatch } from "@/lib/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Reverts the most recent saved batch (restores previous carry-forward). */
export async function POST() {
  const b = undoLastBatch();
  if (!b) return NextResponse.json({ error: "No saved batch to undo." }, { status: 404 });
  return NextResponse.json({ undone: b.label });
}
