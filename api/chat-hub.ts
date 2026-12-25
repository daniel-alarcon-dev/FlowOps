import type { ChatMessage } from "@shared/schema";

type ChatListener = (message: ChatMessage) => void;

const listenersByEstablishment = new Map<string, Set<ChatListener>>();
const globalListeners = new Set<ChatListener>();

function listenersFor(establishment: string): Set<ChatListener> {
  const existing = listenersByEstablishment.get(establishment);
  if (existing) return existing;
  const created = new Set<ChatListener>();
  listenersByEstablishment.set(establishment, created);
  return created;
}

/** In-memory fan-out. Render runs a single instance, so this stays process-local. */
export function subscribeChat(establishment: string | undefined, listener: ChatListener): () => void {
  const bucket = establishment ? listenersFor(establishment) : globalListeners;
  bucket.add(listener);
  return () => {
    bucket.delete(listener);
    if (establishment && bucket.size === 0) {
      listenersByEstablishment.delete(establishment);
    }
  };
}

export function publishChat(message: ChatMessage): void {
  const local = listenersByEstablishment.get(message.establishment);
  if (local) {
    local.forEach((listener) => listener(message));
  }
  globalListeners.forEach((listener) => listener(message));
}

export function chatHeartbeatMs(): number {
  const raw = process.env.CHAT_SSE_HEARTBEAT_MS;
  if (!raw) return 25_000;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 50) return 25_000;
  return parsed;
}
