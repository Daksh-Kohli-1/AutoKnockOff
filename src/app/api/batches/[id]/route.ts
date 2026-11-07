import { NextResponse } from "next/server";
import { readBatchFile } from "@/lib/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_: Request, { params }: { params: { id: string } }) {
  const buf = readBatchFile(params.id);
  if (!buf) return NextResponse.json({ error: "Batch file not found." }, { status: 404 });
  return new NextResponse(new Uint8Array(buf), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="knockoff_${params.id}.xlsx"`,
    },
  });
}
