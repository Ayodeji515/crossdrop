import { randomUUID } from "node:crypto";

export type SignalKind = "join" | "offer" | "answer" | "ice";
export type SignalEvent = { id: number; sender: string; kind: SignalKind; payload: unknown; createdAt: number };
type Session = { id: string; owner: string; guest: string | null; expiresAt: number; events: SignalEvent[]; nextEventId: number };
type DbSession = { id: string; owner: string; guest: string | null; expires_at: string };
type Store = Map<string, Session>;

const globalStore = globalThis as typeof globalThis & { crossDropSessions?: Store };
const sessions = (globalStore.crossDropSessions ??= new Map<string, Session>());
const ttl = 10 * 60 * 1000;

export function signalingError(cause: unknown) {
  const error = cause instanceof Error ? cause.message : "Signaling service is unavailable.";
  return Response.json({ error }, { status: 503, headers: { "Cache-Control": "no-store" } });
}

function config() {
  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (url && key) return { url: url.replace(/\/$/, ""), key };
  if (process.env.VERCEL) throw new Error("Add SUPABASE_URL and SUPABASE_SECRET_KEY to the Vercel server environment.");
  return null;
}

async function db<T>(path: string, init: RequestInit = {}): Promise<T> {
  const { url, key } = config()!;
  const headers = new Headers(init.headers);
  headers.set("apikey", key);
  headers.set("Content-Type", "application/json");
  if (!key.startsWith("sb_secret_")) headers.set("Authorization", `Bearer ${key}`);
  const response = await fetch(`${url}/rest/v1/${path}`, {
    ...init,
    headers,
    cache: "no-store",
  });
  if (!response.ok) {
    if (response.status === 401) throw new Error("Supabase rejected the key. Set SUPABASE_SECRET_KEY to an sb_secret_ key from the same project as the URL, then redeploy Vercel.");
    if (response.status === 404) throw new Error("CrossDrop signaling tables were not found. Run the Supabase migration, then redeploy.");
    throw new Error(`Supabase signaling request failed (${response.status}).`);
  }
  const body = await response.text();
  return body ? JSON.parse(body) as T : null as T;
}

function localSession(id: string) {
  const session = sessions.get(id);
  if (session && session.expiresAt <= Date.now()) sessions.delete(id);
  return sessions.get(id) ?? null;
}

async function remoteSession(id: string) {
  const rows = await db<DbSession[]>(`crossdrop_sessions?select=id,owner,guest,expires_at&id=eq.${id}&expires_at=gt.${encodeURIComponent(new Date().toISOString())}`);
  return rows[0] ?? null;
}

export async function createSession(owner: string) {
  const expiresAt = Date.now() + ttl;
  const session = { id: randomUUID(), owner, guest: null, expiresAt };
  const backend = config();
  if (backend) {
    await db("crossdrop_sessions?on_conflict=id", {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ id: session.id, owner, expires_at: new Date(expiresAt).toISOString() }),
    });
    await db(`crossdrop_sessions?expires_at=lt.${encodeURIComponent(new Date().toISOString())}`, { method: "DELETE" });
  } else {
    for (const [id, item] of sessions) if (item.expiresAt <= Date.now()) sessions.delete(id);
    sessions.set(session.id, { ...session, events: [], nextEventId: 1 });
  }
  return { id: session.id, expiresAt };
}

export async function closeSession(id: string, owner: string) {
  const backend = config();
  if (!backend) {
    const session = localSession(id);
    if (!session) return { error: "expired" as const };
    if (session.owner !== owner) return { error: "unauthorized" as const };
    sessions.delete(id);
    return { closed: true as const };
  }
  const session = await remoteSession(id);
  if (!session) return { error: "expired" as const };
  if (session.owner !== owner) return { error: "unauthorized" as const };
  await db(`crossdrop_sessions?id=eq.${id}`, { method: "DELETE" });
  return { closed: true as const };
}

export async function addSignal(id: string, sender: string, kind: SignalKind, payload: unknown) {
  const backend = config();
  if (!backend) {
    const session = localSession(id);
    if (!session) return { error: "expired" as const };
    let role: "owner" | "guest";
    if (sender === session.owner) role = "owner";
    else if (kind === "join" && (!session.guest || session.guest === sender)) { session.guest = sender; role = "guest"; }
    else if (sender === session.guest) role = "guest";
    else return { error: "unauthorized" as const };
    session.events.push({ id: session.nextEventId++, sender, kind, payload, createdAt: Date.now() });
    if (session.events.length > 100) session.events.splice(0, session.events.length - 100);
    return { role };
  }

  let session = await remoteSession(id);
  if (!session) return { error: "expired" as const };
  let role: "owner" | "guest";
  if (sender === session.owner) role = "owner";
  else if (kind === "join" && (!session.guest || session.guest === sender)) {
    if (!session.guest) {
      const params = new URLSearchParams({ id: `eq.${id}`, "or": `(guest.is.null,guest.eq.${sender})`, select: "id" });
      const updated = await db<{ id: string }[]>(`crossdrop_sessions?${params}`, { method: "PATCH", headers: { Prefer: "return=representation" }, body: JSON.stringify({ guest: sender }) });
      if (!updated.length) return { error: "unauthorized" as const };
      session = { ...session, guest: sender };
    }
    role = "guest";
  } else if (sender === session.guest) role = "guest";
  else return { error: "unauthorized" as const };

  await db("crossdrop_signals", {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({ session_id: id, sender, kind, payload }),
  });
  return { role };
}

export async function readSignals(id: string, participant: string, after: number) {
  const backend = config();
  if (!backend) {
    const session = localSession(id);
    if (!session) return { error: "expired" as const };
    if (participant !== session.owner && participant !== session.guest) return { error: "unauthorized" as const };
    return { expiresAt: session.expiresAt, connected: Boolean(session.guest), events: session.events.filter((event) => event.id > after && event.sender !== participant) };
  }
  const session = await remoteSession(id);
  if (!session) return { error: "expired" as const };
  if (participant !== session.owner && participant !== session.guest) return { error: "unauthorized" as const };
  const params = new URLSearchParams({ select: "id,sender,kind,payload,created_at", session_id: `eq.${id}`, id: `gt.${after}`, sender: `neq.${participant}`, order: "id.asc", limit: "100" });
  const events = await db<{ id: number; sender: string; kind: SignalKind; payload: unknown; created_at: string }[]>(`crossdrop_signals?${params}`);
  return {
    expiresAt: new Date(session.expires_at).getTime(),
    connected: Boolean(session.guest),
    events: events.map(({ id: eventId, sender, kind, payload, created_at }) => ({ id: eventId, sender, kind, payload, createdAt: new Date(created_at).getTime() })),
  };
}
