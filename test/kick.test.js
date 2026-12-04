import test from "node:test";
import assert from "node:assert/strict";
import {
  buildRealtimeBody,
  cleanKickChannel,
  explainKickError,
  fetchKickRealtime,
  KickManager,
  kickUserFrom,
  normalizeKickCelebration,
  normalizeKickChat,
  normalizeKickGift,
  normalizeKickGiftedSubscriptions,
  normalizeKickHost,
  normalizeKickSubscription,
  parseKickContent,
  resolveKickChannel,
} from "../src/kick.js";
import { defaultConfig } from "../src/config.js";

test("limpia el canal de Kick desde una URL o una arroba", () => {
  assert.equal(cleanKickChannel("https://kick.com/MiCanal"), "micanal");
  assert.equal(cleanKickChannel("@MiCanal"), "micanal");
  assert.equal(cleanKickChannel(" kick.com/mi-canal?x=1 "), "mi-canal");
});

test("convierte emotes y limpia espacios invisibles", () => {
  assert.equal(parseKickContent("[emote:123:KEKW] hola\u200b  mundo "), "KEKW hola mundo");
  assert.equal(parseKickContent(""), "");
});

test("extrae el usuario y valida su color", () => {
  const user = kickUserFrom({
    id: 7,
    username: "Ana",
    slug: "ana",
    identity: { color: "#AABBCC" },
  });
  assert.equal(user.name, "Ana");
  assert.equal(user.username, "ana");
  assert.equal(user.color, "#AABBCC");

  assert.equal(kickUserFrom({ username: "Luis", identity: { color: "rojo" } }).color, "");
});

test("normaliza un mensaje de chat de Kick", () => {
  const event = normalizeKickChat({
    id: "msg-1",
    content: "[emote:1:KEKW] buenas",
    created_at: "2026-01-02T03:04:05.000Z",
    sender: { id: 9, username: "Ana", slug: "ana", identity: { color: "#112233" } },
  });
  assert.equal(event.kind, "chat");
  assert.equal(event.platform, "kick");
  assert.equal(event.id, "msg-1");
  assert.equal(event.text, "KEKW buenas");
  assert.equal(event.user.name, "Ana");
  assert.equal(event.user.color, "#112233");
  assert.equal(event.at, Date.parse("2026-01-02T03:04:05.000Z"));
});

test("convierte celebraciones, suscripciones, regalos y hosts", () => {
  const celebration = normalizeKickCelebration({
    id: "cel-1",
    type: "celebration",
    created_at: "2026-01-02T03:04:05.000Z",
    sender: { username: "Ana", slug: "ana" },
    metadata: { celebration: { total_months: 4 } },
  });
  assert.equal(celebration.kind, "subscribe");
  assert.equal(celebration.months, 4);
  assert.equal(normalizeKickCelebration({ type: "message" }), null);

  const subscription = normalizeKickSubscription({
    id: "sub-1",
    months: 2,
    user: { username: "Luis", slug: "luis" },
  });
  assert.equal(subscription.kind, "subscribe");
  assert.equal(subscription.user.name, "Luis");
  assert.equal(subscription.months, 2);

  const gifted = normalizeKickGiftedSubscriptions({
    id: "gift-1",
    gifter_username: "Ana",
    gifted_usernames: ["Luis", "Marta"],
    gifted_total: 2,
  });
  assert.equal(gifted.kind, "gift");
  assert.equal(gifted.user.name, "Ana");
  assert.equal(gifted.count, 2);

  const host = normalizeKickHost({
    id: "host-1",
    user: { username: "Canal", slug: "canal" },
    message: { numberOfViewers: 25 },
  });
  assert.equal(host.kind, "share");
  assert.equal(host.viewers, 25);

  const gift = normalizeKickGift({
    id: "kicks-1",
    sender: { username: "Ana", slug: "ana" },
    gift: { name: "Rosa", amount: 3, static_url: "https://example.com/rosa.png" },
  });
  assert.equal(gift.kind, "gift");
  assert.equal(gift.count, 3);
  assert.equal(gift.gift.name, "Rosa");
  assert.equal(gift.gift.image, "https://example.com/rosa.png");
});

test("construye el cuerpo de credenciales en tiempo real", () => {
  const body = buildRealtimeBody("cliente-1");
  assert.deepEqual(body, {
    client: { id: "cliente-1", type: "web" },
    capabilities: { accepted_providers: [{ provider: "pusher" }] },
  });
});

test("resuelve el chatroom y las credenciales de Pusher", async () => {
  const channel = await resolveKickChannel("https://kick.com/MiCanal", async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      id: 77,
      slug: "micanal",
      user: { username: "MiCanal" },
      chatroom: { id: 668 },
    }),
  }));
  assert.deepEqual(channel, {
    id: "77",
    chatroomId: "668",
    slug: "micanal",
    username: "MiCanal",
  });

  await assert.rejects(
    resolveKickChannel("nadie", async () => ({ ok: false, status: 404 })),
    /no existe/,
  );

  const credentials = await fetchKickRealtime("668", async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      data: {
        connections: [
          { provider: "pusher", credentials: { app_key: "clave", cluster: "us2" } },
        ],
      },
    }),
  }));
  assert.deepEqual(credentials, { appKey: "clave", cluster: "us2" });
});

test("explica los fallos de red, token y credenciales de Kick", () => {
  assert.match(explainKickError(new Error("connect ENOTFOUND")), /red/);
  assert.match(explainKickError(new Error("HTTP 401 unauthorized")), /token/);
  assert.match(explainKickError(new Error("Kick no entregó credenciales de Pusher")), /historial/);
});

test("rechaza conectar sin canal antes de consultar la API", async () => {
  const manager = new KickManager();
  await assert.rejects(manager.connect(defaultConfig()), /canal de Kick/);
});
