import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import WebSocket from "ws";

const MAX_SEEN = 1500;
const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

export function cleanKickChannel(value) {
  let name = String(value || "").trim();
  const url = name.match(/kick\.com\/([A-Za-z0-9_-]+)/i);
  if (url) name = url[1];
  return name
    .replace(/^@+/, "")
    .replace(/[/?#].*$/, "")
    .trim()
    .toLowerCase();
}

export function kickHeaders(referer = "https://kick.com/") {
  return {
    Accept: "application/json",
    "x-app-platform": "web",
    "User-Agent": USER_AGENT,
    Referer: referer,
    Origin: "https://kick.com",
  };
}

export function parseKickContent(content) {
  return String(content || "")
    .replace(/\[emote:\d+:([^\]]*)\]/g, "$1")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 500);
}

export function kickUserFrom(sender = {}) {
  const username = String(sender.username || sender.slug || "alguien").slice(0, 80);
  const color = String(sender.identity?.color || "");
  return {
    id: String(sender.id || ""),
    name: username,
    username: String(sender.slug || sender.username || "").slice(0, 80),
    avatar: "",
    color: /^#[0-9a-f]{6}$/i.test(color) ? color : "",
  };
}

export function normalizeKickChat(data = {}) {
  const text = parseKickContent(data.content);
  if (!text) return null;
  return {
    id: String(data.id || crypto.randomUUID()),
    at: Date.parse(data.created_at) || Date.now(),
    kind: "chat",
    user: kickUserFrom(data.sender),
    text,
    platform: "kick",
  };
}

export function normalizeKickCelebration(data = {}) {
  if (data.type !== "celebration") return null;
  const months = Number(data.metadata?.celebration?.total_months || 1) || 1;
  return {
    id: String(data.id || crypto.randomUUID()),
    at: Date.parse(data.created_at) || Date.now(),
    kind: "subscribe",
    user: kickUserFrom(data.sender),
    months,
    platform: "kick",
  };
}

export function normalizeKickSubscription(data = {}) {
  const username = data.user?.username || data.username || data.user?.slug || "alguien";
  return {
    id: String(data.id || crypto.randomUUID()),
    at: Date.parse(data.created_at) || Date.now(),
    kind: "subscribe",
    user: data.user
      ? kickUserFrom(data.user)
      : { id: String(data.user_id || ""), name: String(username).slice(0, 80), username: String(username).slice(0, 80), avatar: "", color: "" },
    months: Number(data.months || 1) || 1,
    platform: "kick",
  };
}

export function normalizeKickGiftedSubscriptions(data = {}) {
  const gifted = Array.isArray(data.gifted_usernames) ? data.gifted_usernames : [];
  const count = Number(data.gifted_total || data.gifter_total || gifted.length || 1) || 1;
  const gifter = data.gifter_username || data.gifter?.username || "alguien";
  return {
    id: String(data.id || crypto.randomUUID()),
    at: Date.now(),
    kind: "gift",
    user: {
      id: String(data.gifter?.id || ""),
      name: String(gifter).slice(0, 80),
      username: String(gifter).slice(0, 80),
      avatar: "",
      color: "",
    },
    text: "Suscripción regalada",
    gift: { name: "Suscripción regalada", count, diamonds: 0, image: "" },
    count,
    diamonds: 0,
    platform: "kick",
  };
}

export function normalizeKickHost(data = {}) {
  const viewers = Number(data.message?.numberOfViewers || data.number_of_viewers || 0) || 0;
  const username = data.user?.username || data.username || "alguien";
  return {
    id: String(data.id || crypto.randomUUID()),
    at: Date.now(),
    kind: "share",
    user: data.user
      ? kickUserFrom(data.user)
      : { id: "", name: String(username).slice(0, 80), username: String(username).slice(0, 80), avatar: "", color: "" },
    text: `Host de ${viewers} espectadores`,
    count: viewers,
    viewers,
    platform: "kick",
  };
}

export function normalizeKickGift(data = {}) {
  const sender = data.sender || data.user || {};
  const gift = data.gift || {};
  const amount = Number(gift.amount || data.amount || data.kicks || data.count || 1) || 1;
  const name = String(gift.name || data.gift_name || "Regalo de Kick").slice(0, 80);
  return {
    id: String(data.id || data.gift_transaction_id || crypto.randomUUID()),
    at: Date.now(),
    kind: "gift",
    user: kickUserFrom(sender),
    text: name,
    gift: {
      name,
      count: amount,
      diamonds: 0,
      image: String(gift.static_url || gift.image_url || gift.image || ""),
    },
    count: amount,
    diamonds: 0,
    platform: "kick",
  };
}

export function buildRealtimeBody(clientId = crypto.randomUUID()) {
  return {
    client: { id: clientId, type: "web" },
    capabilities: { accepted_providers: [{ provider: "pusher" }] },
  };
}

export async function resolveKickChannel(slug, fetchImpl = fetch) {
  const channel = cleanKickChannel(slug);
  if (!channel) throw new Error("Escribe el canal de Kick (sin @)");
  const response = await fetchImpl(
    `https://kick.com/api/v2/channels/${encodeURIComponent(channel)}`,
    { headers: kickHeaders(`https://kick.com/${channel}`), signal: AbortSignal.timeout(15_000) },
  );
  if (response.status === 404) throw new Error("Ese canal de Kick no existe.");
  if (!response.ok) throw new Error(`Kick respondió HTTP ${response.status} al buscar el canal.`);
  const data = await response.json().catch(() => null);
  const chatroomId = data?.chatroom?.id;
  if (!chatroomId) throw new Error("Ese canal de Kick no tiene chat disponible.");
  return {
    id: String(data.id || ""),
    chatroomId: String(chatroomId),
    slug: String(data.slug || channel),
    username: String(data.user?.username || data.slug || channel),
  };
}

export async function fetchKickRealtime(chatroomId, fetchImpl = fetch) {
  const response = await fetchImpl(
    `https://web.kick.com/api/v1/realtime/channels/${encodeURIComponent(chatroomId)}/chat/connection`,
    {
      method: "POST",
      headers: { ...kickHeaders(), "Content-Type": "application/json" },
      body: JSON.stringify(buildRealtimeBody()),
      signal: AbortSignal.timeout(15_000),
    },
  );
  if (!response.ok) throw new Error(`Kick no entregó credenciales en tiempo real (HTTP ${response.status}).`);
  const data = await response.json().catch(() => null);
  const connection =
    data?.data?.connections?.find((item) => item?.provider === "pusher") ||
    data?.data?.connections?.[0];
  const credentials = connection?.credentials;
  if (!credentials?.app_key || !credentials?.cluster) {
    throw new Error("Kick no entregó credenciales de Pusher.");
  }
  return { appKey: String(credentials.app_key), cluster: String(credentials.cluster) };
}

export function explainKickError(error) {
  const message = String(error?.message || error || "");
  if (/\b(ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ECONNREFUSED|ECONNRESET|ENETUNREACH)\b/i.test(message)) {
    return "Zhezhi no pudo llegar a Kick por la red. Comprueba Internet, DNS y el firewall.";
  }
  if (/404|no existe|no tiene chat/i.test(message)) {
    return "Ese canal de Kick no existe o no tiene chat disponible.";
  }
  if (/401|403|token|unauthorized|forbidden/i.test(message)) {
    return "Kick rechazó el token de acceso. Revisa que tenga el permiso chat:write y que no haya caducado.";
  }
  if (/429|rate limit/i.test(message)) {
    return "Kick limitó las peticiones. Espera unos minutos antes de reintentar.";
  }
  if (/credenciales|Pusher/i.test(message)) {
    return "Kick no entregó credenciales para el chat en tiempo real. Zhezhi intentará leer el historial como respaldo.";
  }
  return message || "No se pudo conectar al chat de Kick.";
}

export class KickManager extends EventEmitter {
  constructor(log = () => {}) {
    super();
    this.log = log;
    this.socket = null;
    this.channel = null;
    this.lastConfig = null;
    this.manualStop = true;
    this.retryTimer = null;
    this.pollTimer = null;
    this.pollErrors = 0;
    this.retries = 0;
    this.seen = new Set();
    this.giftChunks = new Set();
    this.ready = null;
    this.readyTimer = null;
    this.status = {
      state: "idle",
      username: "",
      roomId: "",
      error: "",
      diagnostic: null,
      since: 0,
      attempt: 0,
      mode: "",
    };
  }

  snapshot() {
    return { ...this.status };
  }

  updateConfig(cfg) {
    this.lastConfig = cfg;
  }

  #setStatus(patch) {
    this.status = { ...this.status, ...patch };
    this.emit("status", this.snapshot());
  }

  #remember(id) {
    if (!id) return true;
    if (this.seen.has(id)) return false;
    this.seen.add(id);
    if (this.seen.size > MAX_SEEN) {
      const first = this.seen.values().next().value;
      if (first) this.seen.delete(first);
    }
    return true;
  }

  #accept(event) {
    if (!event || !event.kind) return;
    if (!this.#remember(event.id)) return;
    this.emit("live", event);
  }

  #resolveReady() {
    if (!this.ready) return;
    clearTimeout(this.readyTimer);
    this.readyTimer = null;
    const { resolve } = this.ready;
    this.ready = null;
    resolve();
  }

  #failReady(error) {
    if (!this.ready) return;
    clearTimeout(this.readyTimer);
    this.readyTimer = null;
    const { reject } = this.ready;
    this.ready = null;
    reject(error);
  }

  #channels() {
    if (!this.channel) return [];
    return [...new Set([
      `chatrooms.${this.channel.chatroomId}.v2`,
      `chatroom_${this.channel.chatroomId}`,
      `chatrooms.${this.channel.chatroomId}`,
      this.channel.id ? `channel_${this.channel.id}` : "",
    ].filter(Boolean))];
  }

  #onPusher(raw) {
    let message;
    try {
      message = JSON.parse(raw.toString());
    } catch {
      return;
    }
    const event = String(message?.event || "");
    const data = message?.data;

    if (event === "pusher:ping") {
      this.socket?.send(JSON.stringify({ event: "pusher:pong", data: {} }));
      return;
    }

    if (event === "pusher_internal:subscription_succeeded") {
      if (message.channel === `chatrooms.${this.channel?.chatroomId}.v2`) {
        this.retries = 0;
        this.pollErrors = 0;
        this.#setStatus({
          state: "connected",
          error: "",
          diagnostic: null,
          since: Date.now(),
          attempt: 0,
          mode: "realtime",
        });
        this.log(`Kick: conectado a ${this.channel.slug}`);
        this.emit("system", { text: `Conectado a kick.com/${this.channel.slug}` });
        this.#resolveReady();
      }
      return;
    }

    if (event === "pusher:error") {
      const text = typeof data === "string" ? data : data?.message || "Error de Pusher";
      this.log(`Kick: ${text}`);
      if (this.status.state !== "connected") this.#failReady(new Error(text));
      return;
    }

    let payload = data;
    if (typeof data === "string") {
      try {
        payload = JSON.parse(data);
      } catch {
        return;
      }
    }
    if (!payload) return;

    if (event === "App\\Events\\ChatMessageEvent") {
      const celebration = normalizeKickCelebration(payload);
      if (celebration) {
        this.#accept(celebration);
        return;
      }
      this.#accept(normalizeKickChat(payload));
      return;
    }

    if (event === "App\\Events\\SubscriptionEvent") {
      this.#accept(normalizeKickSubscription(payload));
      return;
    }

    if (event === "GiftedSubscriptionsEvent") {
      const chunks = payload.chunk_details;
      const correlation = chunks?.correlation_id;
      if (chunks && correlation) {
        if (chunks.chunk_index !== chunks.total_chunks - 1) return;
        if (this.giftChunks.has(correlation)) return;
        this.giftChunks.add(correlation);
        if (this.giftChunks.size > 200) {
          const first = this.giftChunks.values().next().value;
          if (first) this.giftChunks.delete(first);
        }
      }
      this.#accept(normalizeKickGiftedSubscriptions(payload));
      return;
    }

    if (event === "App\\Events\\StreamHostedEvent") {
      this.#accept(normalizeKickHost(payload));
      return;
    }

    if (event === "KicksGifted") {
      this.#accept(normalizeKickGift(payload));
    }
  }

  #connectPusher(credentials) {
    const url = `wss://ws-${credentials.cluster}.pusher.com/app/${credentials.appKey}?protocol=7&client=js&version=8.4.0&flash=false`;
    const socket = new WebSocket(url);
    this.socket = socket;

    socket.on("open", () => {
      this.log("Kick: conectado a Pusher");
      for (const channel of this.#channels()) {
        socket.send(JSON.stringify({ event: "pusher:subscribe", data: { auth: "", channel } }));
      }
    });
    socket.on("message", (data) => this.#onPusher(data));
    socket.on("error", (error) => this.log(`Kick: ${error.message}`));
    socket.on("close", () => {
      if (this.socket === socket) this.socket = null;
      if (this.manualStop) return;
      if (this.status.state !== "connected") {
        this.#failReady(new Error("Conexión cerrada con Kick"));
      }
      this.#scheduleRetry("Se cortó la conexión con Kick");
    });
  }

  #startPolling(chatroomId) {
    clearInterval(this.pollTimer);
    this.pollTimer = setInterval(() => this.#poll(chatroomId), 2500);
    this.#setStatus({ mode: "polling" });
    this.#poll(chatroomId, true);
  }

  async #poll(chatroomId, first = false) {
    if (this.manualStop) return;
    try {
      const response = await fetch(
        `https://web.kick.com/api/v1/chat/${encodeURIComponent(chatroomId)}/history`,
        {
          headers: kickHeaders(`https://kick.com/${this.channel?.slug || ""}`),
          signal: AbortSignal.timeout(15_000),
        },
      );
      if (!response.ok) throw new Error(`Kick respondió HTTP ${response.status} al leer el historial.`);
      const data = await response.json().catch(() => null);
      const messages = Array.isArray(data?.data?.messages) ? [...data.data.messages].reverse() : [];
      this.pollErrors = 0;
      if (first) {
        for (const message of messages) this.#remember(message.id);
        this.retries = 0;
        this.#setStatus({
          state: "connected",
          error: "",
          diagnostic: null,
          since: Date.now(),
          attempt: 0,
          mode: "polling",
        });
        this.log(`Kick: leyendo el historial de ${this.channel?.slug || chatroomId}`);
        this.emit("system", { text: `Conectado a kick.com/${this.channel?.slug || chatroomId} (modo respaldo)` });
        this.#resolveReady();
        return;
      }
      for (const message of messages) this.#accept(normalizeKickChat(message));
    } catch (error) {
      this.pollErrors += 1;
      if (this.pollErrors >= 5) {
        const friendly = explainKickError(error);
        this.#setStatus({ state: "error", error: friendly, mode: "" });
        this.#failReady(new Error(friendly));
      }
    }
  }

  async connect(cfg, { retry = false } = {}) {
    this.lastConfig = cfg;
    const slug = cleanKickChannel(cfg?.kick?.channel);
    if (!slug) throw new Error("Escribe el canal de Kick (sin @)");
    if (this.socket && this.status.state === "connected") throw new Error("Ya hay una conexión abierta con Kick");

    clearTimeout(this.retryTimer);
    this.retryTimer = null;
    clearInterval(this.pollTimer);
    this.pollTimer = null;
    this.pollErrors = 0;
    this.manualStop = false;
    if (!retry) this.retries = 0;

    this.#setStatus({
      state: retry ? "reconnecting" : "connecting",
      username: slug,
      roomId: "",
      error: "",
      diagnostic: null,
      attempt: this.retries,
      mode: "",
    });

    const ready = new Promise((resolve, reject) => {
      this.ready = { resolve, reject };
    });
    this.readyTimer = setTimeout(() => {
      this.#failReady(new Error("Kick no confirmó la conexión a tiempo."));
    }, 15_000);

    try {
      const channel = await resolveKickChannel(slug);
      this.channel = channel;
      this.#setStatus({ username: channel.slug, roomId: channel.chatroomId });
      let credentials;
      try {
        credentials = await fetchKickRealtime(channel.chatroomId);
      } catch (error) {
        this.log(`Kick: sin tiempo real (${error.message}); usando historial.`);
        this.#startPolling(channel.chatroomId);
        await ready;
        return;
      }
      this.#connectPusher(credentials);
      await ready;
    } catch (error) {
      clearTimeout(this.readyTimer);
      this.readyTimer = null;
      this.ready = null;
      const socket = this.socket;
      this.socket = null;
      if (socket) {
        socket.removeAllListeners("close");
        socket.removeAllListeners("error");
        try {
          socket.close();
        } catch {
          // Ya estaba cerrada.
        }
      }
      const friendly = explainKickError(error);
      if (retry && !this.manualStop) {
        this.#scheduleRetry(friendly);
        return;
      }
      this.manualStop = true;
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
      clearInterval(this.pollTimer);
      this.pollTimer = null;
      this.#setStatus({ state: "error", error: friendly, roomId: "", mode: "" });
      this.log(`Kick: ${friendly}`);
      throw new Error(friendly);
    }
  }

  #scheduleRetry(reason) {
    if (this.manualStop) return;
    clearInterval(this.pollTimer);
    this.pollTimer = null;
    if (this.retries >= 5) {
      this.#setStatus({ state: "error", error: `${reason}. Me rindo tras 5 intentos.` });
      return;
    }
    this.retries += 1;
    const delay = Math.min(30_000, 4000 * this.retries);
    this.#setStatus({
      state: "reconnecting",
      error: reason,
      attempt: this.retries,
      nextRetryAt: Date.now() + delay,
    });
    clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => {
      this.socket = null;
      this.connect(this.lastConfig, { retry: true }).catch(() => {});
    }, delay);
  }

  async disconnect() {
    this.manualStop = true;
    clearTimeout(this.retryTimer);
    this.retryTimer = null;
    clearInterval(this.pollTimer);
    this.pollTimer = null;
    const socket = this.socket;
    this.socket = null;
    if (socket) {
      try {
        socket.close();
      } catch {
        // Ya estaba cerrada.
      }
    }
    if (this.status.state !== "connected") {
      this.#failReady(new Error("Conexión cancelada"));
    }
    this.#setStatus({ state: "idle", roomId: "", error: "", since: 0, mode: "" });
  }

  async sendMessage(text) {
    const cfg = this.lastConfig;
    const clean = String(text || "").replace(/\s+/g, " ").trim().slice(0, 450);
    if (!clean) throw new Error("La respuesta está vacía");
    if (!cfg?.kick?.accessToken) {
      throw new Error("Para escribir en Kick hace falta un token de acceso con permiso chat:write.");
    }
    const channel = this.channel || await resolveKickChannel(cleanKickChannel(cfg?.kick?.channel));
    const broadcaster = /^\d+$/.test(channel.id) ? Number(channel.id) : channel.id;
    const response = await fetch("https://api.kick.com/public/v1/chat", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${cfg.kick.accessToken}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({ type: "user", content: clean, broadcaster_user_id: broadcaster }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      throw new Error(`Kick rechazó el mensaje (HTTP ${response.status})${detail ? `: ${detail.slice(0, 140)}` : ""}`);
    }
    return clean;
  }
}
