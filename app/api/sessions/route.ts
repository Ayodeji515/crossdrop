import { createSession, signalingError } from "@/lib/signaling-store";

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { participantId?: unknown } | null;
  if (typeof body?.participantId !== "string" || body.participantId.length > 64) {
    return Response.json({ error: "A valid participant ID is required." }, { status: 400 });
  }
  try { return Response.json(await createSession(body.participantId), { headers: { "Cache-Control": "no-store" } }); }
  catch (error) { return signalingError(error); }
}
