import { NextResponse } from "next/server";
import { FilePredictionRepository } from "@/lib/patterns/ppai/file-repo";
import type { PredictionRecord } from "@/lib/patterns/ppai/types";

const repo = new FilePredictionRepository();

export async function GET(request: Request) {
  const url = new URL(request.url);
  const symbol = url.searchParams.get("symbol") ?? undefined;
  const timeframe = url.searchParams.get("timeframe") as PredictionRecord["timeframe"] | undefined;
  const rows = await repo.list(symbol, timeframe);
  return NextResponse.json(rows);
}

export async function POST(request: Request) {
  const body = (await request.json()) as PredictionRecord;
  if (!body?.id || !body.fingerprint) return NextResponse.json({ ok: false }, { status: 400 });
  await repo.createPrediction(body);
  return NextResponse.json({ ok: true });
}
