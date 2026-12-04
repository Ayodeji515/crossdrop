import { addSignal, signalingError, type SignalKind } from "@/lib/signaling-store";

const allowedKinds = new Set<SignalKind>(["join", "offer", "answer", "ice"]);

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const contentLength = Number(request.headers.get("content-length") ?? "0");
  if (contentLength > 48_000) return Response.json({ error: "Signaling message is too large." }, { status: 413 });
  const body = (await request.json().catch(() => null)) as { participantId?: unknown; kind?: unknown; payload?: unknown } | null;
  if (typeof body?.participantId !== "string" || body.participantId.length > 64 || typeof body.kind !== "string" || !allowedKinds.has(body.kind as SignalKind)) {
    return Response.json({ error: "Invalid signaling message." }, { status: 400 });
  }
  try {
    const result = await addSignal(id, body.participantId, body.kind as SignalKind, body.payload);
    if ("error" in result) return Response.json({ error: result.error }, { status: result.error === "expired" ? 410 : 403 });
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return signalingError(error); }
}
