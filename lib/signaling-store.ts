import { randomUUID } from "node:crypto";

export type SignalKind = "join" | "offer" | "answer" | "ice";

export type SignalEvent = {
  id: number;
  sender: string;
  kind: SignalKind;
  payload: unknown;
  createdAt: number;
};

type Session = {
  id: string;
  owner: string;
  guest: string | null;
  expiresAt: number;
  events: SignalEvent[];
  nextEventId: number;
};

type Store = Map<string, Session>;

const globalStore = globalThis as typeof globalThis & { crossDropSessions?: Store };
const sessions: Store = (globalStore.crossDropSessions ??= new Map<string, Session>());
const SESSION_TTL_MS = 10 * 60 * 1000;

function pruneExpired() {
  const now = Date.now();
  for (const [id, session] of sessions) {
    if (session.expiresAt <= now) sessions.delete(id);
  }
}

export function createSession(owner: string) {
  pruneExpired();
  const id = randomUUID();
  const expiresAt = Date.now() + SESSION_TTL_MS;
  sessions.set(id, { id, owner, guest: null, expiresAt, events: [], nextEventId: 1 });
  return { id, expiresAt };
}

export function getSession(id: string) {
  pruneExpired();
  return sessions.get(id) ?? null;
}

export function closeSession(id: string, owner: string) {
  const session = getSession(id);
  if (!session) return { error: "expired" as const };
  if (session.owner !== owner) return { error: "unauthorized" as const };
  sessions.delete(id);
  return { closed: true };
}

export function addSignal(id: string, sender: string, kind: SignalKind, payload: unknown) {
  const session = getSession(id);
  if (!session) return { error: "expired" as const };

  let role: "owner" | "guest";
  if (sender === session.owner) {
    role = "owner";
  } else if (kind === "join" && (!session.guest || session.guest === sender)) {
    session.guest = sender;
    role = "guest";
  } else if (sender === session.guest) {
    role = "guest";
  } else {
    return { error: "unauthorized" as const };
  }

  session.events.push({ id: session.nextEventId++, sender, kind, payload, createdAt: Date.now() });
  if (session.events.length > 100) session.events.splice(0, session.events.length - 100);
  return { role };
}

export function readSignals(id: string, participant: string, after: number) {
  const session = getSession(id);
  if (!session) return { error: "expired" as const };
  if (participant !== session.owner && participant !== session.guest) return { error: "unauthorized" as const };
  return {
    expiresAt: session.expiresAt,
    connected: Boolean(session.guest),
    events: session.events.filter((event) => event.id > after && event.sender !== participant),
  };
}
