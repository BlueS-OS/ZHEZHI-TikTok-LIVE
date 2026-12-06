import http from "node:http";
import fsp from "node:fs/promises";
import path from "node:path";
import { spawn } from "node:child_process";
import { WebSocketServer } from "ws";
import {
  TTS_DIR,
  ROOT,
  loadConfig,
  saveConfig,
  publicConfig,
  applySettings,
} from "./src/config.js";
import {
  createModerationState,
  evaluateMessage,
  looksLikeQuestion,
  REASON_LABELS,
} from "./src/moderation.js";
import { createReplyState, pickRule, registerReply, registerAi, shouldAskAi } from "./src/rules.js";
import { applyEvent, createStats, statsSnapshot } from "./src/stats.js";
import { buildSummary, summaryPrompt } from "./src/summary.js";
import { VoiceEngine, chatSpeechText } from "./src/tts.js";
import { TikTokManager } from "./src/tiktok.js";
import { TwitchManager } from "./src/twitch.js";
import { KickManager } from "./src/kick.js";
import { Demo } from "./src/demo.js";
import { checkService } from "./src/diagnostics.js";
import { voiceStudioVoices } from "./src/voicestudio.js";
import { AlertAudioStore, AUDIO_KINDS, MAX_ALERT_AUDIO_BYTES } from "./src/alert-audio.js";
import { AlertVideoStore, VIDEO_KINDS, MAX_ALERT_VIDEO_BYTES } from "./src/alert-video.js";
import { createInteractions, applyInteraction, interactionSnapshot } from "./src/interactions.js";
import { createMinecraftBridge } from "./src/minecraft.js";
import { createMobRulesState, hasActiveGiftMobRule, matchMobRules } from "./src/mob-rules.js";
import { shouldAnnounceLike } from "./src/like-alert.js";
import { socialAnnouncement } from "./src/voice-announcements.js";
import { createCreative, creativeSnapshot, creativeAction, applyCreativeVote } from "./src/creative.js";

const VERSION = "0.2.0";
const PUBLIC_DIR = path.join(ROOT, "public");
const MAX_EVENTS = 400;
const MAX_SUGGESTIONS = 50;

const log = (message) => {
  const time = new Date().toLocaleTimeString("es-ES", { hour12: false });
  console.log(`[${time}] ${message}`);
};

let config = loadConfig();
let stats = createStats();
let interactions = createInteractions();
const creative = createCreative();
const minecraft = createMinecraftBridge();
let mobRulesState = createMobRulesState();
const events = [];
const suggestions = [];
const moderationState = createModerationState();
const replyState = createReplyState();
let clients = new Set();
let statsTimer = null;
let actualPort = config.port;
let paused = false;
const autoReplyWarned = new Set();
let wasAnyConnected = false;
let lastLikeAlertAt = 0;
let lastJoinSpeechAt = 0;

const manager = new TikTokManager(log);
const twitch = new TwitchManager(log);
const kick = new KickManager(log);
const voice = new VoiceEngine({ dir: TTS_DIR, log });
const demo = new Demo((event) => handleEvent(event, { demo: true }), log);
const alertAudio = new AlertAudioStore(path.join(ROOT, "data", "alerts"));
const alertVideo = new AlertVideoStore(path.join(ROOT, "data", "alert-videos"));

/* ------------------------------------------------------------------ */
/* Utilidades                                                          */
/* ------------------------------------------------------------------ */

const PLATFORM_LABELS = { tiktok: "TikTok", twitch: "Twitch", kick: "Kick" };

function managerFor(platform) {
  if (platform === "twitch") return twitch;
  if (platform === "kick") return kick;
  return manager;
}

function platformSnapshots() {
  return {
    tiktok: manager.snapshot(),
    twitch: twitch.snapshot(),
    kick: kick.snapshot(),
  };
}

function anyPlatformConnected() {
  return ["tiktok", "twitch", "kick"].some(
    (platform) => managerFor(platform).snapshot().state === "connected",
  );
}

function canAutoReply(platform) {
  if (platform === "twitch") return Boolean(config.twitch.botUsername && config.twitch.oauthToken);
  if (platform === "kick") return Boolean(config.kick.accessToken);
  return Boolean(config.tiktok.signApiKey && config.tiktok.sessionId);
}

function autoReplyWarning(platform) {
  if (platform === "twitch") {
    return "Las respuestas automáticas en Twitch necesitan un usuario bot y un token OAuth con chat:edit. Se muestran como sugerencia.";
  }
  if (platform === "kick") {
    return "Las respuestas automáticas en Kick necesitan un token de acceso con chat:write. Se muestran como sugerencia.";
  }
  return "Las respuestas automáticas de TikTok necesitan clave de Euler Stream y cookie sessionid. Se muestran como sugerencia.";
}

function ownUsernameFor(platform) {
  if (platform === "twitch") return String(config.twitch.botUsername || "").replace(/^@+/, "").toLowerCase();
  if (platform === "tiktok") return String(config.tiktok.username || "").replace(/^@+/, "").toLowerCase();
  return "";
}

function resolveReplyPlatform(requested) {
  if (requested === "tiktok" || requested === "twitch" || requested === "kick") return requested;
  const connected = ["tiktok", "twitch", "kick"].filter(
    (platform) => managerFor(platform).snapshot().state === "connected",
  );
  return connected.length === 1 ? connected[0] : "tiktok";
}

function publicState() {
  return {
    version: VERSION,
    node: process.version,
    config: publicConfig(config),
    status: manager.snapshot(),
    platforms: platformSnapshots(),
    stats: statsSnapshot(stats),
    votes: interactionSnapshot(interactions),
    creative: creativeSnapshot(creative),
    minecraftOnline: minecraft.online(),
    events: events.slice(0, 120),
    suggestions: suggestions.slice(0, 20),
    overlayUrls: overlayUrls(),
    alertAudio: alertAudio.urls(),
    alertVideo: alertVideo.urls(),
    demo: demo.active,
    paused,
    reasons: REASON_LABELS,
  };
}

function overlayUrls() {
  const base = `http://127.0.0.1:${actualPort}/overlay.html`;
  return {
    full: base,
    alerts: `${base}?chat=0&captions=0`,
    chat: `${base}?alerts=0&captions=0`,
    clean: `${base}?alerts=0&chat=0&captions=1`,
    likes: `http://127.0.0.1:${actualPort}/likes.html`,
    goal: `http://127.0.0.1:${actualPort}/goal.html`,
    creative: `http://127.0.0.1:${actualPort}/creative.html`,
    topBoth: `http://127.0.0.1:${actualPort}/leaderboard.html`,
    topLikes: `http://127.0.0.1:${actualPort}/leaderboard.html?board=likes`,
    topGifts: `http://127.0.0.1:${actualPort}/leaderboard.html?board=gifts`,
  };
}

function broadcast(message, roles = ["panel", "overlay"]) {
  const payload = JSON.stringify(message);
  for (const client of clients) {
    if (!roles.includes(client.role)) continue;
    if (client.ws.readyState === 1) {
      client.ws.send(payload);
    }
  }
}

function notice(level, text) {
  log(`${level}: ${text}`);
  broadcast({ type: "notice", level, text, at: Date.now() }, ["panel"]);
}

function broadcastStats() {
  statsTimer = null;
  broadcast({ type: "stats", stats: statsSnapshot(stats) });
}

function scheduleStats(immediate = false) {
  if (immediate) {
    clearTimeout(statsTimer);
    statsTimer = null;
    broadcastStats();
    return;
  }
  if (statsTimer) return;
  statsTimer = setTimeout(broadcastStats, 900);
}

function resetSession(notify = true) {
  stats = createStats();
  interactions = createInteractions();
  mobRulesState = createMobRulesState();
  minecraft.clear();
  events.length = 0;
  suggestions.length = 0;
  moderationState.users.clear();
  replyState.userCooldowns.clear();
  replyState.sent.length = 0;
  replyState.aiSent.length = 0;
  replyState.once.clear();
  autoReplyWarned.clear();
  lastLikeAlertAt = 0;
  lastJoinSpeechAt = 0;
  if (notify) {
    broadcast({ type: "reset" });
    scheduleStats(true);
  }
}

/* ------------------------------------------------------------------ */
/* Tubería de eventos                                                  */
/* ------------------------------------------------------------------ */

function speak(event) {
  if (!config.tts.enabled || paused) return;
  const receivedAt = Date.now();
  const t = config.tts;
  let text = "";

  if (event.kind === "chat") {
    if (!t.readChat || event.hidden) return;
    if (t.onlyQuestions && !looksLikeQuestion(event.text)) return;
    if (t.skipCommands && event.text.trim().startsWith("!")) return;
    text = chatSpeechText(event, t);
  } else if (event.kind === "like" && t.readLikes) {
    text = socialAnnouncement(event);
  } else if (event.kind === "join" && t.readJoins) {
    text = socialAnnouncement(event);
  } else if (t.readAlerts && ["follow", "subscribe", "gift"].includes(event.kind)) {
    if (event.kind === "follow") text = `${event.user?.name || "Alguien"} te sigue`;
    if (event.kind === "subscribe") text = `${event.user?.name || "Alguien"} se ha suscrito`;
    if (event.kind === "gift") {
      const count = event.count > 1 ? ` por ${event.count}` : "";
      text = `${event.user?.name || "Alguien"} te envía ${event.gift?.name || "un regalo"}${count}`;
    }
  }

  if (!text) return;
  voice.enqueue(
    text,
    {
      provider: t.provider,
      voice: t.voice,
      sapiVoice: t.sapiVoice,
      voiceStudioPort: t.voiceStudioPort,
      voiceStudioVoice: t.voiceStudioVoice,
      voiceStudioModel: t.voiceStudioModel,
      rate: t.rate,
      volume: t.volume,
      maxChars: t.maxChars,
      minIntervalMs: t.minIntervalMs,
    },
    (result) => {
      broadcast({
        type: "tts",
        tts: {
          id: event.id,
          url: `/tts/${encodeURIComponent(result.fileName)}`,
          text: result.text,
          caption: event.kind === "chat" ? event.text : "",
          provider: result.provider,
          fallbackFrom: result.fallbackFrom || "",
          fallbackReason: result.fallbackReason || "",
          volume: result.provider === "voicestudio" ? config.tts.volume : 100,
          user: event.kind === "chat" ? event.user?.name || "" : "",
          kind: event.kind,
          at: Date.now(),
          sourceAt: receivedAt,
        },
      });
    },
    (error) => {
      notice("warn", `No pude generar la voz: ${error.message}`);
    },
    { kind: event.kind, maxQueue: t.maxQueue },
  );
}

function playCustomAlert(event) {
  if (paused) return;
  const kind = event.kind;
  if (!AUDIO_KINDS.has(kind)) return;
  if (config.customAudio.enabled && config.customAudio[kind]) {
    const url = alertAudio.urls()[kind];
    if (url) broadcast({ type: "alert-sound", kind, url, volume: config.customAudio.volume, at: Date.now() });
  }
  if (config.customVideo.enabled && config.customVideo[kind]) {
    const url = alertVideo.urls()[kind];
    if (url) broadcast({ type: "alert-video", kind, url, chroma: config.customVideo.chroma, sound: config.customVideo.sound, at: Date.now() });
  }
}

async function callAi(messages, { maxTokens = 120, temperature = 0.7 } = {}) {
  if (!config.ai.baseUrl) throw new Error("Falta la URL del servicio de IA");
  const headers = { "Content-Type": "application/json" };
  if (config.ai.apiKey) headers.Authorization = `Bearer ${config.ai.apiKey}`;
  const response = await fetch(`${config.ai.baseUrl}/chat/completions`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      model: config.ai.model,
      messages,
      temperature,
      max_tokens: maxTokens,
    }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`IA respondió ${response.status} ${detail.slice(0, 160)}`);
  }
  const data = await response.json();
  return String(data?.choices?.[0]?.message?.content || "").trim();
}

async function askAiReply(event) {
  const text = await callAi(
    [
      { role: "system", content: config.ai.style },
      {
        role: "user",
        content: `Comentario de ${event.user?.name || "un espectador"}: ${event.text}`,
      },
    ],
    { maxTokens: 90, temperature: 0.8 },
  );
  return text.replace(/^["'«»\s]+|["'«»\s]+$/g, "").replace(/\s+/g, " ").slice(0, 180);
}

async function deliverReply(event, response, source, ruleId = null) {
  if (paused || !response) return;
  const platform = event.platform || "tiktok";
  const item = {
    type: "suggestion",
    id: event.id,
    at: Date.now(),
    platform,
    user: event.user?.name || "alguien",
    comment: event.text,
    response,
    source,
    ruleId,
    mode: config.reply.mode,
    sent: false,
    error: "",
  };
  suggestions.unshift(item);
  if (suggestions.length > MAX_SUGGESTIONS) suggestions.length = MAX_SUGGESTIONS;
  broadcast(item, ["panel"]);

  if (config.reply.mode !== "auto") return;
  if (!canAutoReply(platform)) {
    if (!autoReplyWarned.has(platform)) {
      autoReplyWarned.add(platform);
      notice("warn", autoReplyWarning(platform));
    }
    return;
  }
  try {
    const sent = await managerFor(platform).sendMessage(response);
    item.sent = true;
    item.response = sent;
    broadcast({ type: "suggestion-sent", id: event.id, platform, sent: true }, ["panel"]);
  } catch (error) {
    item.error = error.message;
    broadcast({ type: "suggestion-sent", id: event.id, platform, sent: false, error: error.message }, ["panel"]);
    notice("warn", `No pude responder en ${PLATFORM_LABELS[platform] || "el chat"}: ${error.message}`);
  }
}

function considerReply(event) {
  if (paused || !config.reply.enabled || event.hidden) return;
  const platform = event.platform || "tiktok";
  const own = ownUsernameFor(platform);
  if (own && String(event.user?.username || "").toLowerCase() === own) return;

  const rule = pickRule(event.text, config.reply, replyState, event.user?.id, event.at);
  if (rule) {
    registerReply(replyState, rule, event.user?.id, event.at);
    deliverReply(event, rule.response, "rule", rule.id).catch(() => {});
    return;
  }

  if (shouldAskAi(event.text, config, replyState, event.at)) {
    registerAi(replyState, event.at);
    askAiReply(event)
      .then((response) => {
        if (response) return deliverReply(event, response, "ai");
        return null;
      })
      .catch((error) => notice("warn", `La IA no respondió: ${error.message}`));
  }
}

function handleEvent(raw, meta = {}) {
  if (!raw || !raw.kind) return;
  const event = {
    id: raw.id,
    at: raw.at || Date.now(),
    kind: raw.kind,
    platform: raw.platform || meta.platform || "tiktok",
    user: raw.user || { id: "", name: "alguien", username: "", avatar: "" },
    text: raw.text || "",
    gift: raw.gift || null,
    diamonds: raw.diamonds || 0,
    count: raw.count || 1,
    months: raw.months || 0,
    total: raw.total || 0,
    viewers: raw.viewers || 0,
    demo: Boolean(meta.demo),
    hidden: false,
    reasons: [],
  };

  if (event.kind === "like") {
    applyEvent(stats, event);
    triggerInteraction(event);
    triggerMobRules(event);
    scheduleStats();
    const now = Date.now();
    if (shouldAnnounceLike(lastLikeAlertAt, now)) {
      lastLikeAlertAt = now;
      events.unshift(event);
      if (events.length > MAX_EVENTS) events.length = MAX_EVENTS;
      broadcast({ type: "event", event });
      playCustomAlert(event);
      speak(event);
    }
    return;
  }

  if (event.kind === "viewers") {
    applyEvent(stats, event);
    scheduleStats();
    return;
  }

  if (event.kind === "join" && !config.overlay.showJoins && !config.tts.readJoins) {
    return;
  }

  if (event.kind === "chat") {
    const verdict = evaluateMessage(event.text, event.user.id, config.moderation, moderationState, event.at);
    event.hidden = verdict.hidden;
    event.reasons = verdict.reasons;
  }

  if (!event.hidden) {
    applyEvent(stats, event);
  }
  triggerInteraction(event);
  triggerMobRules(event);

  events.unshift(event);
  if (events.length > MAX_EVENTS) events.length = MAX_EVENTS;
  broadcast({ type: "event", event });
  playCustomAlert(event);
  scheduleStats(event.kind !== "chat");

  if (event.kind === "chat" || event.kind === "question") {
    considerReply(event);
  }
  if (event.kind === "join") {
    const now = Date.now();
    if (config.tts.readJoins && now - lastJoinSpeechAt >= 8000) {
      lastJoinSpeechAt = now;
      speak(event);
    }
  } else {
    speak(event);
  }
}

function triggerInteraction(event) {
  if (paused) return;
  if (creative.phase === "voting" && event.kind === "chat" && /^\s*!(a|b)\s*$/i.test(event.text || "")) {
    if (applyCreativeVote(creative, event)) broadcast({ type: "creative", creative: creativeSnapshot(creative) });
    return;
  }
  const result = applyInteraction(interactions, event, config.interactions);
  if (result) {
    broadcast({ type: "interaction", interaction: result });
    const customGiftRule = hasActiveGiftMobRule(config.minecraft.mobRules);
    if (config.minecraft.enabled && !(result.kind === "gift" && customGiftRule)) minecraft.enqueue(result);
  }
}

function minecraftActive() {
  return config.minecraft.enabled && (config.interactions.enabled || config.minecraft.mobRules.some((rule) => rule.enabled));
}

function triggerMobRules(event) {
  if (paused || !config.minecraft.enabled || !minecraft.online()) return;
  for (const action of matchMobRules(mobRulesState, event, config.minecraft.mobRules)) minecraft.enqueueMob(action);
}

/* ------------------------------------------------------------------ */
/* API                                                                 */
/* ------------------------------------------------------------------ */

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
  });
  res.end(body);
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 1_000_000) throw new Error("Cuerpo demasiado grande");
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

async function readAudio(req) {
  if (Number(req.headers["content-length"]) > MAX_ALERT_AUDIO_BYTES) throw new Error("El audio supera los 12 MB");
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_ALERT_AUDIO_BYTES) throw new Error("El audio supera los 12 MB");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readVideo(req) {
  if (Number(req.headers["content-length"]) > MAX_ALERT_VIDEO_BYTES) throw new Error("El vídeo supera los 30 MB");
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_ALERT_VIDEO_BYTES) throw new Error("El vídeo supera los 30 MB");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function header(value) {
  return Array.isArray(value) ? value[0] : value || "";
}

async function handleApi(req, res, url) {
  const method = req.method || "GET";

  if (method === "POST" || method === "DELETE") {
    const token = header(req.headers["x-directo"]);
    if (token !== "1") {
      sendJson(res, 403, { error: "Falta la cabecera X-Directo" });
      return true;
    }
    const origin = header(req.headers.origin);
    if (origin && !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin)) {
      sendJson(res, 403, { error: "Origen no permitido" });
      return true;
    }
  }

  if (method === "GET" && url.pathname === "/api/state") {
    sendJson(res, 200, publicState());
    return true;
  }

  if (method === "POST" && url.pathname === "/api/creative") {
    try {
      const snapshot = creativeAction(creative, await readJson(req));
      broadcast({ type: "creative", creative: snapshot });
      sendJson(res, 200, { creative: snapshot });
    } catch (error) {
      sendJson(res, 400, { error: error.message });
    }
    return true;
  }

  if (method === "GET" && url.pathname === "/api/health") {
    sendJson(res, 200, { ok: true, version: VERSION, status: manager.snapshot().state, platforms: platformSnapshots() });
    return true;
  }

  if (method === "GET" && url.pathname === "/api/minecraft/poll") {
    if (header(req.headers["x-directo"]) !== "1" || header(req.headers.origin)) {
      sendJson(res, 403, { error: "Solo puente local" });
      return true;
    }
    const actions = minecraft.poll();
    sendJson(res, 200, { actions: !paused && minecraftActive() ? actions : [] });
    return true;
  }

  if (method === "GET" && url.pathname === "/api/minecraft/status") {
    sendJson(res, 200, { connected: minecraft.online(), enabled: minecraftActive(), paused, lastDelivery: minecraft.lastDelivery() });
    return true;
  }

  const audioRoute = /^\/api\/alert-audio\/(follow|gift|like)$/.exec(url.pathname);
  if (audioRoute && ["POST", "DELETE"].includes(method)) {
    try {
      const files = method === "DELETE"
        ? await alertAudio.remove(audioRoute[1])
        : await alertAudio.save(audioRoute[1], await readAudio(req));
      broadcast({ type: "alert-audio-files", audio: files });
      sendJson(res, 200, { ok: true, audio: files });
    } catch (error) {
      sendJson(res, error.message.includes("12 MB") ? 413 : 400, { error: error.message });
    }
    return true;
  }

  const videoRoute = /^\/api\/alert-video\/(follow|gift|like)$/.exec(url.pathname);
  if (videoRoute && ["POST", "DELETE"].includes(method)) {
    try {
      const files = method === "DELETE"
        ? await alertVideo.remove(videoRoute[1])
        : await alertVideo.save(videoRoute[1], await readVideo(req));
      broadcast({ type: "alert-video-files", video: files });
      sendJson(res, 200, { ok: true, video: files });
    } catch (error) {
      sendJson(res, error.message.includes("30 MB") ? 413 : 400, { error: error.message });
    }
    return true;
  }

  if (method === "GET" && url.pathname === "/api/diagnostics") {
    const [tiktok, signing, twitchCheck, kickCheck] = await Promise.all([
      checkService("https://www.tiktok.com/"),
      checkService("https://api.eulerstream.com/"),
      checkService("https://www.twitch.tv/"),
      checkService("https://kick.com/"),
    ]);
    sendJson(res, 200, {
      tiktok,
      signing,
      twitch: twitchCheck,
      kick: kickCheck,
      lastFailure: manager.snapshot().diagnostic,
      platforms: platformSnapshots(),
    });
    return true;
  }

  if (method === "GET" && url.pathname === "/api/voices") {
    try {
      const voices = await voice.listVoices();
      sendJson(res, 200, voices);
    } catch (error) {
      sendJson(res, 500, { error: error.message });
    }
    return true;
  }

  if (method === "GET" && url.pathname === "/api/voicestudio/voices") {
    try {
      sendJson(res, 200, { voices: await voiceStudioVoices(config.tts.voiceStudioPort) });
    } catch (error) {
      sendJson(res, 503, { error: `No pude conectar con VoiceStudio: ${error.message}. Ábrelo y espera a que termine de iniciar.` });
    }
    return true;
  }

  if (method === "POST" && url.pathname === "/api/settings") {
    try {
      const patch = await readJson(req);
      config = saveConfig(applySettings(config, patch));
      if (patch?.minecraft?.mobRules !== undefined) { mobRulesState = createMobRulesState(); minecraft.clearActions(); }
      if (!minecraftActive()) minecraft.clear();
      manager.updateConfig(config);
      twitch.updateConfig(config);
      kick.updateConfig(config);
      autoReplyWarned.clear();
      broadcast({ type: "settings", config: publicConfig(config) });
      sendJson(res, 200, { ok: true, config: publicConfig(config) });
    } catch (error) {
      sendJson(res, 400, { error: error.message });
    }
    return true;
  }

  if (method === "POST" && url.pathname === "/api/connect") {
    try {
      const body = await readJson(req);
       if (body?.username || body?.roomId !== undefined) {
         config = saveConfig(
           applySettings(config, { tiktok: {
             ...(body?.username ? { username: String(body.username) } : {}),
             ...(body?.roomId !== undefined ? { roomId: String(body.roomId) } : {}),
           } }),
        );
        broadcast({ type: "settings", config: publicConfig(config) });
      }
      demo.stop();
      await manager.connect(config);
      sendJson(res, 200, { ok: true, status: manager.snapshot(), platforms: platformSnapshots() });
    } catch (error) {
      sendJson(res, 400, { error: error.message, status: manager.snapshot(), platforms: platformSnapshots() });
    }
    return true;
  }

  if (method === "POST" && url.pathname === "/api/disconnect") {
    await manager.disconnect();
    sendJson(res, 200, { ok: true, status: manager.snapshot(), platforms: platformSnapshots() });
    return true;
  }

  const connectRoute = /^\/api\/connect\/(twitch|kick)$/.exec(url.pathname);
  if (method === "POST" && connectRoute) {
    const platform = connectRoute[1];
    try {
      const body = await readJson(req);
      if (body?.channel) {
        config = saveConfig(applySettings(config, {
          [platform]: { channel: String(body.channel) },
        }));
        broadcast({ type: "settings", config: publicConfig(config) });
      }
      demo.stop();
      const target = managerFor(platform);
      target.updateConfig(config);
      await target.connect(config);
      sendJson(res, 200, { ok: true, status: target.snapshot(), platforms: platformSnapshots() });
    } catch (error) {
      sendJson(res, 400, { error: error.message, status: managerFor(platform).snapshot(), platforms: platformSnapshots() });
    }
    return true;
  }

  const disconnectRoute = /^\/api\/disconnect\/(twitch|kick)$/.exec(url.pathname);
  if (method === "POST" && disconnectRoute) {
    const platform = disconnectRoute[1];
    const target = managerFor(platform);
    await target.disconnect();
    sendJson(res, 200, { ok: true, status: target.snapshot(), platforms: platformSnapshots() });
    return true;
  }

  if (method === "POST" && url.pathname === "/api/demo") {
    const body = await readJson(req);
    if (body?.on === false) demo.stop();
    else if (body?.kind) demo.emitKind(String(body.kind), { tier: body?.tier });
    else demo.start(Number(body?.intervalMs) || 3200);
    sendJson(res, 200, { ok: true, demo: demo.active });
    return true;
  }

  if (method === "POST" && url.pathname === "/api/pause") {
    const body = await readJson(req);
    paused = body?.toggle ? !paused : Boolean(body?.paused);
    if (paused) minecraft.clear();
    broadcast({ type: "pause", paused, at: Date.now() });
    sendJson(res, 200, { ok: true, paused });
    return true;
  }

  if (method === "GET" && url.pathname === "/api/config/export") {
    sendJson(res, 200, {
      app: "Zhezhi",
      version: VERSION,
      exportedAt: new Date().toISOString(),
      config: publicConfig(config),
    });
    return true;
  }

  if (method === "POST" && url.pathname === "/api/config/import") {
    try {
      const body = await readJson(req);
      const incoming = body?.config && typeof body.config === "object" ? body.config : body;
      if (!incoming || typeof incoming !== "object" || Array.isArray(incoming)) {
        throw new Error("El archivo no contiene una configuración válida");
      }
      config = saveConfig(applySettings(config, incoming));
      manager.updateConfig(config);
      twitch.updateConfig(config);
      kick.updateConfig(config);
      autoReplyWarned.clear();
      broadcast({ type: "settings", config: publicConfig(config) });
      sendJson(res, 200, { ok: true, config: publicConfig(config) });
    } catch (error) {
      sendJson(res, 400, { error: error.message });
    }
    return true;
  }

  if (method === "POST" && url.pathname === "/api/session/reset") {
    resetSession();
    sendJson(res, 200, { ok: true });
    return true;
  }

  if (method === "POST" && url.pathname === "/api/tts/test") {
    const body = await readJson(req);
    const text = String(body?.text || "Hola, esta es mi voz para el directo.").slice(0, 300);
    const id = `prueba-${Date.now()}`;
    voice.enqueue(
      text,
      {
        provider: config.tts.provider,
        voice: config.tts.voice,
        sapiVoice: config.tts.sapiVoice,
        voiceStudioPort: config.tts.voiceStudioPort,
        voiceStudioVoice: config.tts.voiceStudioVoice,
        voiceStudioModel: config.tts.voiceStudioModel,
        rate: config.tts.rate,
        volume: config.tts.volume,
        maxChars: 300,
        minIntervalMs: 0,
      },
      (result) => {
        broadcast({
          type: "tts",
          tts: {
            id,
            url: `/tts/${encodeURIComponent(result.fileName)}`,
            text: result.text,
            caption: result.text,
            provider: result.provider,
            fallbackFrom: result.fallbackFrom || "",
            fallbackReason: result.fallbackReason || "",
            volume: result.provider === "voicestudio" ? config.tts.volume : 100,
            user: "Prueba",
            kind: "test",
            at: Date.now(),
            sourceAt: Date.now(),
          },
        });
      },
      (error) => notice("warn", `La prueba de voz falló: ${error.message}`),
      { kind: "test" },
    );
    sendJson(res, 202, { ok: true });
    return true;
  }

  if (method === "POST" && url.pathname === "/api/reply/send") {
    try {
      const body = await readJson(req);
      const platform = resolveReplyPlatform(body?.platform);
      const sent = await managerFor(platform).sendMessage(String(body?.text || ""));
      sendJson(res, 200, { ok: true, sent, platform });
    } catch (error) {
      sendJson(res, 400, { error: error.message });
    }
    return true;
  }

  if (method === "POST" && url.pathname === "/api/moderation/test") {
    const body = await readJson(req);
    const verdict = evaluateMessage(
      String(body?.text || ""),
      "prueba",
      config.moderation,
      createModerationState(),
    );
    sendJson(res, 200, { ...verdict, labels: REASON_LABELS });
    return true;
  }

  if (method === "POST" && url.pathname === "/api/summary") {
    const body = await readJson(req);
    const summary = buildSummary(events, { windowMinutes: config.summary.windowMinutes });
    let ai = null;
    let aiError = "";
    if (body?.ai) {
      if (!config.ai.enabled) aiError = "La IA está desactivada en Ajustes.";
      else {
        const sample = events
          .filter((e) => e.kind === "chat" && !e.hidden)
          .slice(0, 18)
          .map((e) => `${e.user?.name || "alguien"}: ${e.text}`)
          .reverse();
        try {
          ai = await callAi(
            [
              {
                role: "system",
                content:
                  "Eres un copiloto de directos en TikTok, Twitch o Kick. Eres breve, concreto y no inventas datos.",
              },
              { role: "user", content: summaryPrompt(summary, sample) },
            ],
            { maxTokens: 350, temperature: 0.4 },
          );
        } catch (error) {
          aiError = error.message;
        }
      }
    }
    sendJson(res, 200, { summary, ai, aiError });
    return true;
  }

  return false;
}

/* ------------------------------------------------------------------ */
/* HTTP                                                                */
/* ------------------------------------------------------------------ */

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
};

async function serveFile(res, filePath, cache = false) {
  try {
    const data = await fsp.readFile(filePath);
    res.writeHead(200, {
      "Content-Type": MIME[path.extname(filePath).toLowerCase()] || "application/octet-stream",
      "Content-Length": data.length,
      "Cache-Control": cache ? "public, max-age=3600" : "no-store",
      "X-Content-Type-Options": "nosniff",
    });
    res.end(data);
  } catch {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("No encontrado");
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", `http://127.0.0.1:${actualPort}`);

  try {
    if (url.pathname.startsWith("/api/")) {
      const handled = await handleApi(req, res, url);
      if (!handled) sendJson(res, 404, { error: "Ruta desconocida" });
      return;
    }

    if (url.pathname.startsWith("/tts/")) {
      const name = path.basename(decodeURIComponent(url.pathname.slice(5)));
      if (!/^[\w.-]+\.(mp3|wav)$/.test(name)) {
        res.writeHead(400).end("Nombre no válido");
        return;
      }
      await serveFile(res, path.join(TTS_DIR, name), true);
      return;
    }

    const alertFile = /^\/alert-audio\/(follow|gift|like)\.(mp3|wav)$/.exec(url.pathname);
    if (alertFile) {
      const current = alertAudio.file(alertFile[1]);
      if (current?.ext === alertFile[2]) await serveFile(res, current.filePath);
      else res.writeHead(404).end("No encontrado");
      return;
    }

    const videoFile = /^\/alert-video\/(follow|gift|like)\.(mp4|webm)$/.exec(url.pathname);
    if (videoFile) {
      const current = alertVideo.file(videoFile[1]);
      if (current?.ext === videoFile[2]) await serveFile(res, current.filePath);
      else res.writeHead(404).end("No encontrado");
      return;
    }

    if (url.pathname === "/" || url.pathname === "/panel" || url.pathname === "/index.html") {
      await serveFile(res, path.join(PUBLIC_DIR, "index.html"));
      return;
    }
    if (url.pathname === "/overlay" || url.pathname === "/overlay.html") {
      await serveFile(res, path.join(PUBLIC_DIR, "overlay.html"));
      return;
    }

    const relative = path.normalize(decodeURIComponent(url.pathname)).replace(/^([/\\])+/, "");
    const target = path.resolve(PUBLIC_DIR, relative);
    if (!target.startsWith(`${PUBLIC_DIR}${path.sep}`)) {
      res.writeHead(403).end("Prohibido");
      return;
    }
    await serveFile(res, target);
  } catch (error) {
    log(`HTTP: ${error.message}`);
    if (!res.headersSent) {
      res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Error interno");
    }
  }
});

const wss = new WebSocketServer({ noServer: true });

server.on("upgrade", (req, socket, head) => {
  const url = new URL(req.url || "/", `http://127.0.0.1:${actualPort}`);
  if (url.pathname !== "/ws") {
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => {
    const role = url.searchParams.get("role") === "overlay" ? "overlay" : "panel";
    const client = { ws, role };
    clients.add(client);
    ws.send(JSON.stringify({ type: "hello", role, version: VERSION }));
    ws.on("close", () => clients.delete(client));
    ws.on("error", () => clients.delete(client));
    ws.on("message", (data) => {
      try {
        const message = JSON.parse(data.toString());
        if (message?.type === "ping") ws.send(JSON.stringify({ type: "pong", at: Date.now() }));
      } catch {
        // Ignorar mensajes raros.
      }
    });
  });
});

/* ------------------------------------------------------------------ */
/* Arranque                                                            */
/* ------------------------------------------------------------------ */

function wireManager(platform, instance) {
  instance.on("status", (status) => {
    const connected = anyPlatformConnected();
    if (connected && !wasAnyConnected) {
      resetSession(false);
      broadcast({ type: "reset" });
      scheduleStats(true);
    }
    wasAnyConnected = connected;
    broadcast({ type: "platform-status", platform, status });
    if (platform === "tiktok") broadcast({ type: "status", status });
  });
  instance.on("live", (event) => handleEvent(event));
  instance.on("system", ({ text }) => notice("info", `${PLATFORM_LABELS[platform]}: ${text}`));
  instance.on("warning", ({ text }) => notice("warn", `${PLATFORM_LABELS[platform]}: ${text}`));
}

wireManager("tiktok", manager);
wireManager("twitch", twitch);
wireManager("kick", kick);

async function listen(port) {
  return new Promise((resolve, reject) => {
    const onError = (error) => {
      server.removeListener("listening", onListening);
      reject(error.code === "EADDRINUSE"
        ? new Error(`El puerto ${port} ya está ocupado. Cierra las otras ventanas de Zhezhi y vuelve a abrirlo.`)
        : error);
    };
    const onListening = () => {
      server.removeListener("error", onError);
      resolve(port);
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(port, "127.0.0.1");
  });
}

async function main() {
  await voice.init();
  const wanted = Number(process.env.PORT) || config.port;
  actualPort = await listen(wanted);
  log(`Panel:   http://127.0.0.1:${actualPort}/`);
  log(`Overlay: http://127.0.0.1:${actualPort}/overlay.html`);
  log(`Datos en ${ROOT}`);

  if (process.env.ZHEZHI_OPEN_BROWSER === "1") {
    const browser = spawn("cmd.exe", ["/c", "start", "", `http://127.0.0.1:${actualPort}/`], {
      windowsHide: true,
      detached: true,
      stdio: "ignore",
    });
    browser.on("error", (error) => log(`No pude abrir el navegador: ${error.message}`));
    browser.unref();
  }

  if (config.tiktok.autoConnect && config.tiktok.username) {
    setTimeout(() => {
      manager.connect(config).catch((error) => notice("warn", error.message));
    }, 1200);
  }
  if (config.twitch.autoConnect && config.twitch.channel) {
    setTimeout(() => {
      twitch.connect(config).catch((error) => notice("warn", error.message));
    }, 1600);
  }
  if (config.kick.autoConnect && config.kick.channel) {
    setTimeout(() => {
      kick.connect(config).catch((error) => notice("warn", error.message));
    }, 2000);
  }
}

const shutdown = async () => {
  log("Cerrando…");
  demo.stop();
  voice.stop();
  await Promise.allSettled([manager.disconnect(), twitch.disconnect(), kick.disconnect()]);
  for (const client of clients) {
    try {
      client.ws.close();
    } catch {
      // Nada.
    }
  }
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1500);
};

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

main().catch((error) => {
  console.error("No pude arrancar:", error);
  process.exit(1);
});
