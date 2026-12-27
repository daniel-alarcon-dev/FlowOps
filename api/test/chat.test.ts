import http from "node:http";
import type { AddressInfo } from "node:net";
import bcrypt from "bcrypt";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chatMessages, users } from "@shared/schema";
import { createApp } from "../app";
import { db, pool } from "../db";
import type { ChatMessage } from "@shared/schema";

const PASSWORD = "test-password-1";
const SITE_A = "Bison Den";
const SITE_B = "Trailblazer Café";

let server: http.Server;
let baseUrl = "";

async function login(username: string): Promise<string> {
  const response = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ usernameOrEmail: username, password: PASSWORD }),
  });
  expect(response.status).toBe(200);
  const cookie = response.headers.getSetCookie().map((value) => value.split(";")[0]).join("; ");
  expect(cookie.length).toBeGreaterThan(0);
  return cookie;
}

interface OpenSse {
  messages: ChatMessage[];
  close: () => void;
  waitFor: (count: number, timeoutMs?: number) => Promise<ChatMessage[]>;
}

async function openSse(cookie: string, lastEventId?: string): Promise<OpenSse> {
  const controller = new AbortController();
  const headers: Record<string, string> = { cookie, Accept: "text/event-stream" };
  if (lastEventId) headers["Last-Event-ID"] = lastEventId;

  const response = await fetch(`${baseUrl}/api/chat/stream`, {
    headers,
    signal: controller.signal,
  });
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toMatch(/text\/event-stream/);
  expect(response.headers.get("cache-control")).toMatch(/no-transform/);

  const reader = response.body?.getReader();
  if (!reader) throw new Error("SSE body missing");

  const decoder = new TextDecoder();
  let buffer = "";
  const messages: ChatMessage[] = [];
  let reading = true;

  const pump = (async () => {
    try {
      while (reading) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const chunks = buffer.split("\n\n");
        buffer = chunks.pop() ?? "";
        for (const chunk of chunks) {
          const dataLine = chunk.split("\n").find((line) => line.startsWith("data: "));
          if (!dataLine) continue;
          messages.push(JSON.parse(dataLine.slice(6)) as ChatMessage);
        }
      }
    } catch {
      // The test closes the stream with abort().
    }
  })();

  return {
    messages,
    close: () => {
      reading = false;
      controller.abort();
    },
    waitFor: async (count, timeoutMs = 4_000) => {
      const started = Date.now();
      while (messages.length < count && Date.now() - started < timeoutMs) {
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      return messages;
    },
  };
}

beforeAll(async () => {
  process.env.CHAT_SSE_HEARTBEAT_MS = "80";
  await migrate(db, { migrationsFolder: "migrations" });
  await pool.query(`
    TRUNCATE TABLE
      daily_checks, notifications, task_completions, ingredients, sales, inventory_logs,
      chat_messages, checklist_items, weekly_tasks, timeline_events,
      menu_items, inventory, equipment, stored_images, users
    RESTART IDENTITY CASCADE
  `);
  const password = await bcrypt.hash(PASSWORD, 4);
  await db.insert(users).values([
    {
      name: "Chat Manager A",
      email: "chat-a@test.flowops",
      username: "chat-a",
      password,
      role: "manager",
      status: "active",
      establishment: SITE_A,
      isSystemAdmin: false,
    },
    {
      name: "Chat Peer A",
      email: "chat-peer-a@test.flowops",
      username: "chat-peer-a",
      password,
      role: "employee",
      status: "active",
      establishment: SITE_A,
      isSystemAdmin: false,
    },
    {
      name: "Chat Manager B",
      email: "chat-b@test.flowops",
      username: "chat-b",
      password,
      role: "manager",
      status: "active",
      establishment: SITE_B,
      isSystemAdmin: false,
    },
  ]);

  const app = await createApp();
  server = await new Promise((resolve) => {
    const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
  });
  const address = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  server.closeAllConnections?.();
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
  await pool.end();
});

describe("chat history, sender, and SSE", () => {
  it("stores sender_id and pages older messages with a cursor", async () => {
    const manager = await login("chat-a");
    await db.insert(chatMessages).values(Array.from({ length: 51 }, (_, index) => ({
      text: `History ${index}`,
      sender: "Chat Manager A",
      senderRole: "manager",
      establishment: SITE_A,
      timestamp: new Date(Date.UTC(2026, 0, 1, 0, index)),
    })));

    const first = await fetch(`${baseUrl}/api/chat?limit=50`, { headers: { cookie: manager } });
    expect(first.status).toBe(200);
    const firstPage = await first.json() as ChatMessage[];
    expect(firstPage).toHaveLength(50);
    expect(firstPage[0]?.text).toBe("History 1");
    expect(firstPage[49]?.text).toBe("History 50");

    const older = await fetch(`${baseUrl}/api/chat?limit=50&before=${firstPage[0]?.id}`, {
      headers: { cookie: manager },
    });
    expect(older.status).toBe(200);
    const olderPage = await older.json() as ChatMessage[];
    expect(olderPage.map((row) => row.text)).toEqual(["History 0"]);

    const posted = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { cookie: manager, "Content-Type": "application/json" },
      body: JSON.stringify({ text: "Sender id check" }),
    });
    expect(posted.status).toBe(201);
    const created = await posted.json() as ChatMessage;
    expect(created.senderId).toBeTruthy();
    expect(created.sender).toBe("Chat Manager A");
  });

  it("rejects an unauthenticated stream and hides another establishment", async () => {
    const anonymous = await fetch(`${baseUrl}/api/chat/stream`);
    expect(anonymous.status).toBe(401);

    const siteA = await login("chat-a");
    const peerA = await login("chat-peer-a");
    const siteB = await login("chat-b");

    const peerStream = await openSse(peerA);
    try {
      const otherStream = await openSse(siteB);
      try {
        await fetch(`${baseUrl}/api/chat`, {
          method: "POST",
          headers: { cookie: siteA, "Content-Type": "application/json" },
          body: JSON.stringify({ text: "Same site live" }),
        });

        const peerMessages = await peerStream.waitFor(1);
        expect(peerMessages.some((row) => row.text === "Same site live")).toBe(true);

        await otherStream.waitFor(1, 700);
        expect(otherStream.messages).toEqual([]);
      } finally {
        otherStream.close();
      }
    } finally {
      peerStream.close();
    }
  });

  it("replays messages missed after Last-Event-ID", async () => {
    const manager = await login("chat-a");
    const first = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { cookie: manager, "Content-Type": "application/json" },
      body: JSON.stringify({ text: "Before the cut" }),
    });
    expect(first.status).toBe(201);
    const firstMessage = await first.json() as ChatMessage;

    await new Promise((resolve) => setTimeout(resolve, 15));

    const second = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { cookie: manager, "Content-Type": "application/json" },
      body: JSON.stringify({ text: "During the cut" }),
    });
    expect(second.status).toBe(201);

    const stream = await openSse(manager, firstMessage.id);
    try {
      const replayed = await stream.waitFor(1);
      expect(replayed.some((row) => row.text === "During the cut")).toBe(true);
      expect(replayed.some((row) => row.text === "Before the cut")).toBe(false);
    } finally {
      stream.close();
    }
  });
});
