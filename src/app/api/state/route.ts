import { NextResponse } from "next/server";
import { loadState } from "@/lib/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const st = loadState();
  const sum = (a: { debit: number; credit: number }[], k: "debit" | "credit") =>
    Math.round(a.reduce((s, x) => s + Math.round(x[k] * 100), 0)) / 100;
  const customers = Object.values(st.customers)
    .filter((c) => c.debits.length || c.credits.length)
    .map((c) => ({
      customerNo: c.customerNo,
      customerName: c.customerName,
      openDebit: sum(c.debits, "debit"),
      openCredit: sum(c.credits, "credit"),
      debitItems: c.debits.length,
      creditItems: c.credits.length,
    }));
  const batches = st.batches.map(({ summary, ...b }) => b);
  return NextResponse.json({ customers, batches });
}
