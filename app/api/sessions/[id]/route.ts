import { closeSession, readSignals } from "@/lib/signaling-store";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const url = new URL(request.url);
  const participant = url.searchParams.get("participant") ?? "";
  const after = Number(url.searchParams.get("after") ?? "0");
  if (!Number.isSafeInteger(after) || after < 0) return Response.json({ error: "Invalid event cursor." }, { status: 400 });
  const result = readSignals(id, participant, after);
  if ("error" in result) return Response.json({ error: result.error }, { status: result.error === "expired" ? 410 : 403 });
  return Response.json(result, { headers: { "Cache-Control": "no-store" } });
}

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const participant = new URL(request.url).searchParams.get("participant") ?? "";
  const result = closeSession(id, participant);
  if ("error" in result) return Response.json({ error: result.error }, { status: result.error === "expired" ? 410 : 403 });
  return Response.json(result, { headers: { "Cache-Control": "no-store" } });
}
