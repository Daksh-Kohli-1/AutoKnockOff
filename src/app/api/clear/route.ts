import { NextResponse } from "next/server";
import { clearAll } from "@/lib/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Development helper: wipes every saved carry-forward / batch. */
export async function POST() {
  clearAll();
  return NextResponse.json({ cleared: true });
}
