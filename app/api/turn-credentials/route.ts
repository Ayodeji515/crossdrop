import { createHmac, randomUUID } from "node:crypto";

export async function GET() {
  const sharedSecret = process.env.TURN_SHARED_SECRET;
  const urls = (process.env.TURN_URLS ?? "").split(",").map((url) => url.trim()).filter(Boolean);
  if (!sharedSecret || urls.length === 0) {
    return Response.json({ configured: false }, { headers: { "Cache-Control": "no-store" } });
  }

  const expiresAt = Math.floor(Date.now() / 1000) + 60 * 60;
  const username = `${expiresAt}:${randomUUID()}`;
  const credential = createHmac("sha1", sharedSecret).update(username).digest("base64");
  return Response.json({ configured: true, iceServers: [{ urls, username, credential }] }, { headers: { "Cache-Control": "no-store" } });
}
