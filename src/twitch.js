import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import WebSocket from "ws";

export const TWITCH_IRC_URL = "wss://irc-ws.chat.twitch.tv:443";
const MAX_SEEN = 1500;

export function cleanTwitchChannel(value) {
  let name = String(value || "").trim();
  const url = name.match(/twitch\.tv\/([A-Za-z0-9_]+)/i);
  if (url) name = url[1];
  return name
    .replace(/^#+/, "")
    .replace(/^@+/, "")
    .replace(/[/?#].*$/, "")
    .trim()
    .toLowerCase();
}

export function cleanTwitchLogin(value) {
  return cleanTwitchChannel(value);
}

export function normalizeTwitchToken(value) {
  const token = String(value || "").trim();
  if (!token) return "";
  return token.startsWith("oauth:") ? token : `oauth:${token}`;
}

export function buildTwitchLogin(cfg) {
  const channel = cleanTwitchChannel(cfg?.twitch?.channel);
  const botUsername = cleanTwitchLogin(cfg?.twitch?.botUsername);
  const token = normalizeTwitchToken(cfg?.twitch?.oauthToken);
  const authenticated = Boolean(botUsername && token);
  return {
    channel,
    authenticated,
    username: authenticated ? botUsername : "",
    pass: authenticated ? token : "",
    nick: authenticated ? botUsername : `justinfan${Math.floor(10_000 + Math.random() * 80_000)}`,
  };
}

function unescapeTag(value) {
  return String(value || "").replace(/\\([\\:srn])/g, (_, char) => ({
    "\\": "\\",
    ":": ";",
    s: " ",
    r: "\r",
    n: "\n",
  })[char] || char);
}

export function parseIrcLine(line) {
  let rest = String(line || "").replace(/[\r\n]+$/, "");
  if (!rest) return null;
  const tags = {};
  if (rest.startsWith("@")) {
    const space = rest.indexOf(" ");
    if (space === -1) return null;
    for (const part of rest.slice(1, space).split(";")) {
      if (!part) continue;
      const eq = part.indexOf("=");
      const key = eq === -1 ? part : part.slice(0, eq);
      tags[key] = unescapeTag(eq === -1 ? "" : part.slice(eq + 1));
    }
    rest = rest.slice(space + 1);
  }

  let prefix = "";
  if (rest.startsWith(":")) {
    const space = rest.indexOf(" ");
    if (space === -1) return null;
    prefix = rest.slice(1, space);
    rest = rest.slice(space + 1);
  }

  const trailingAt = rest.indexOf(" :");
  let paramsPart = rest;
  let trailing = null;
  if (trailingAt !== -1) {
    paramsPart = rest.slice(0, trailingAt);
    trailing = rest.slice(trailingAt + 2);
  }
  const [command, ...params] = paramsPart.split(" ").filter((part) => part !== "");
  return {
    tags,
    prefix,
    command: String(command || "").toUpperCase(),
    params,
    trailing,
  };
}

export function parseIrcLines(input) {
  return String(input || "")
    .split(/\r?\n/)
    .map(parseIrcLine)
    .filter(Boolean);
}

function loginFromPrefix(prefix) {
  const match = /^([^!@\s]+)/.exec(String(prefix || ""));
  return match ? match[1] : "";
}

export function twitchUserFromTags(tags = {}, prefix = "") {
  return {
    id: String(tags["user-id"] || ""),
    name: String(tags["display-name"] || tags.login || loginFromPrefix(prefix) || "alguien").slice(0, 80),
    username: String(tags.login || loginFromPrefix(prefix) || "").slice(0, 80),
    avatar: "",
  };
}

export function normalizeTwitchMessage(parsed) {
  if (!parsed || parsed.command !== "PRIVMSG") return null;
  const text = String(parsed.trailing || "").slice(0, 500);
  if (!text) return null;
  return {
    id: String(parsed.tags.id || crypto.randomUUID()),
    at: Number(parsed.tags["tmi-sent-ts"]) || Date.now(),
    kind: "chat",
    user: twitchUserFromTags(parsed.tags, parsed.prefix),
    text,
    platform: "twitch",
  };
}

export function normalizeTwitchUserNotice(tags = {}, trailing = "") {
  const msgId = String(tags["msg-id"] || "");
  if (!msgId) return null;
  const id = String(tags.id || crypto.randomUUID());
  const at = Number(tags["tmi-sent-ts"]) || Date.now();
  const user = twitchUserFromTags(tags);
  const months = Number(
    tags["msg-param-cumulative-months"] ||
    tags["msg-param-months"] ||
    tags["msg-param-gift-months"] ||
    1,
  ) || 1;

  if (["sub", "resub", "giftpaidupgrade", "primepaidupgrade"].includes(msgId)) {
    return { id, at, kind: "subscribe", user, months, platform: "twitch" };
  }

  if (msgId === "subgift" || msgId === "anonsubgift") {
    const recipient = tags["msg-param-recipient-display-name"] || tags["msg-param-recipient-user-name"] || "alguien";
    return {
      id,
      at,
      kind: "subscribe",
      user: {
        id: String(tags["msg-param-recipient-id"] || ""),
        name: String(recipient).slice(0, 80),
        username: String(tags["msg-param-recipient-user-name"] || "").slice(0, 80),
        avatar: "",
      },
      months,
      platform: "twitch",
    };
  }

  if (msgId === "submysterygift" || msgId === "anonsubmysterygift") {
    const count = Number(tags["msg-param-mass-gift-count"] || 1) || 1;
    return {
      id,
      at,
      kind: "gift",
      user,
      text: "Suscripción regalada",
      gift: { name: "Suscripción regalada", count, diamonds: 0, image: "" },
      count,
      diamonds: 0,
      platform: "twitch",
    };
  }

  if (msgId === "raid") {
    const viewers = Number(tags["msg-param-viewerCount"] || 0) || 0;
    return {
      id,
      at,
      kind: "share",
      user,
      text: `Raid de ${viewers} espectadores`,
      count: viewers,
      viewers,
      platform: "twitch",
    };
  }

  if (msgId === "announcement") {
    return {
      id,
      at,
      kind: "chat",
      user,
      text: String(trailing || tags["msg-param-announcement"] || "").slice(0, 500),
      platform: "twitch",
    };
  }

  return null;
}

export function explainTwitchError(error) {
  const message = String(error?.message || error || "");
  if (/\b(ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ECONNREFUSED|ECONNRESET|ENETUNREACH)\b/i.test(message)) {
    return "Zhezhi no pudo llegar al chat de Twitch por la red. Comprueba Internet, DNS y el firewall.";
  }
  if (/login authentication failed|improperly formatted auth|invalid nick/i.test(message)) {
    return "Twitch rechazó el token OAuth. Revisa el usuario bot y el token en Ajustes; debe incluir el permiso chat:edit.";
  }
  if (/msg_channel_suspended|channel suspended/i.test(message)) {
    return "Ese canal de Twitch está suspendido o no disponible.";
  }
  if (/msg_banned|banned from/i.test(message)) {
    return "La cuenta del bot está bloqueada en ese canal de Twitch.";
  }
  if (/timeout|no confirmó/i.test(message)) {
    return "Twitch no confirmó la conexión a tiempo. Comprueba el nombre del canal e inténtalo de nuevo.";
  }
  return message || "No se pudo conectar al chat de Twitch.";
}

export class TwitchManager extends EventEmitter {
  constructor(log = () => {}) {
    super();
    this.log = log;
    this.socket = null;
    this.login = null;
    this.lastConfig = null;
    this.manualStop = true;
    this.retryTimer = null;
    this.retries = 0;
    this.seen = new Set();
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

  #isOwnChannel(parsed) {
    return (parsed?.params || []).some(
      (param) => String(param).replace(/^#/, "").toLowerCase() === this.login?.channel,
    );
  }

  #handleNotice(parsed) {
    const text = String(parsed.trailing || "");
    const msgId = String(parsed.tags["msg-id"] || "");
    if (/login authentication failed|improperly formatted auth|invalid nick/i.test(text)) {
      const error = new Error(text);
      this.manualStop = true;
      this.#setStatus({ state: "error", error: explainTwitchError(error) });
      this.#failReady(error);
      this.socket?.close();
      return;
    }
    if (msgId === "msg_channel_suspended" || /suspended/i.test(text)) {
      const error = new Error("msg_channel_suspended");
      this.manualStop = true;
      this.#setStatus({ state: "error", error: explainTwitchError(error) });
      this.#failReady(error);
      this.socket?.close();
      return;
    }
    if (this.status.state === "connected" && text) {
      this.emit("warning", { text });
    }
  }

  #handleLine(parsed) {
    if (!parsed) return;

    if (parsed.command === "PING") {
      this.socket?.send("PONG :tmi.twitch.tv");
      return;
    }

    if (parsed.command === "RECONNECT") {
      this.log("Twitch: el servidor pidió reconectar");
      this.socket?.close();
      return;
    }

    if (parsed.command === "001") {
      this.log(`Twitch: autenticado como ${this.login?.nick || "anónimo"}`);
      return;
    }

    if (parsed.command === "366") {
      if (this.#isOwnChannel(parsed)) {
        this.retries = 0;
        this.#setStatus({
          state: "connected",
          error: "",
          diagnostic: null,
          since: Date.now(),
          attempt: 0,
        });
        this.log(`Twitch: conectado a #${this.login.channel}`);
        this.emit("system", { text: `Conectado a twitch.tv/${this.login.channel}` });
        this.#resolveReady();
      }
      return;
    }

    if (parsed.command === "NOTICE") {
      this.#handleNotice(parsed);
      return;
    }

    if (parsed.command === "PRIVMSG") {
      this.#accept(normalizeTwitchMessage(parsed));
      return;
    }

    if (parsed.command === "USERNOTICE") {
      this.#accept(normalizeTwitchUserNotice(parsed.tags, parsed.trailing));
    }
  }

  #onData(raw) {
    const text = Buffer.isBuffer(raw) ? raw.toString("utf8") : String(raw || "");
    for (const parsed of parseIrcLines(text)) this.#handleLine(parsed);
  }

  async connect(cfg, { retry = false } = {}) {
    this.lastConfig = cfg;
    const login = buildTwitchLogin(cfg);
    if (!login.channel) throw new Error("Escribe el canal de Twitch (sin @)");
    if (this.socket && this.status.state === "connected") throw new Error("Ya hay una conexión abierta con Twitch");

    clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.manualStop = false;
    if (!retry) this.retries = 0;
    this.login = login;

    this.#setStatus({
      state: retry ? "reconnecting" : "connecting",
      username: login.channel,
      roomId: "",
      error: "",
      diagnostic: null,
      attempt: this.retries,
      mode: login.authenticated ? "authenticated" : "anonymous",
    });

    const ready = new Promise((resolve, reject) => {
      this.ready = { resolve, reject };
    });
    this.readyTimer = setTimeout(() => {
      this.#failReady(new Error("Twitch no confirmó la conexión a tiempo."));
    }, 15_000);

    const socket = new WebSocket(TWITCH_IRC_URL);
    this.socket = socket;

    socket.on("open", () => {
      socket.send("CAP REQ :twitch.tv/tags twitch.tv/commands");
      if (login.pass) socket.send(`PASS ${login.pass}`);
      socket.send(`NICK ${login.nick}`);
      socket.send(`JOIN #${login.channel}`);
    });

    socket.on("message", (data) => this.#onData(data));

    socket.on("error", (error) => {
      this.log(`Twitch: ${error.message}`);
      this.#failReady(error);
    });

    socket.on("close", (code, reason) => {
      if (this.socket === socket) this.socket = null;
      const detail = String(reason || "") || (code ? `código ${code}` : "sin motivo");
      if (this.manualStop) {
        if (this.status.state !== "error") {
          this.#setStatus({ state: "idle", roomId: "", error: "", since: 0, mode: "" });
        }
        this.#failReady(new Error("Conexión cancelada"));
        return;
      }
      if (this.status.state !== "connected") {
        this.#failReady(new Error(`Conexión cerrada (${detail})`));
      }
      this.#scheduleRetry(`Se cortó la conexión con Twitch (${detail})`);
    });

    try {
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
      const friendly = explainTwitchError(error);
      if (retry && !this.manualStop) {
        this.#scheduleRetry(friendly);
        return;
      }
      this.manualStop = true;
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
      this.#setStatus({ state: "error", error: friendly, roomId: "", mode: "" });
      this.log(`Twitch: ${friendly}`);
      throw new Error(friendly);
    }
  }

  #scheduleRetry(reason) {
    if (this.manualStop) return;
    if (this.retries >= 5) {
      this.#setStatus({ state: "error", error: `${reason}. Me rindo tras 5 intentos.` });
      return;
    }
    this.retries += 1;
    const delay = Math.min(30_000, 5000 * this.retries);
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
    const clean = String(text || "").replace(/\s+/g, " ").trim().slice(0, 450);
    if (!clean) throw new Error("La respuesta está vacía");
    if (this.status.state !== "connected" || !this.socket) throw new Error("No hay conexión con Twitch");
    if (!this.login?.authenticated) {
      throw new Error("Para escribir en Twitch hace falta un usuario bot y un token OAuth con permiso chat:edit.");
    }
    this.socket.send(`PRIVMSG #${this.login.channel} :${clean}`);
    return clean;
  }
}
