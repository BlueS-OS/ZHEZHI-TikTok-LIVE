import test from "node:test";
import assert from "node:assert/strict";
import { applySettings, defaultConfig, normalizeConfig, publicConfig } from "../src/config.js";

test("normaliza valores fuera de rango", () => {
  const cfg = normalizeConfig({
    port: 12,
    tts: { rate: 999, volume: -20, maxQueue: 999 },
    overlay: { chatMax: 0 },
  });
  assert.equal(cfg.port, 1024);
  assert.equal(cfg.tts.rate, 100);
  assert.equal(cfg.tts.volume, 0);
  assert.equal(cfg.tts.maxQueue, 50);
  assert.equal(cfg.overlay.chatMax, 1);
});

test("elimina reglas incompletas", () => {
  const cfg = normalizeConfig({
    reply: { rules: [{ pattern: "", response: "x" }, { pattern: "!ok", response: "vale" }] },
  });
  assert.equal(cfg.reply.rules.length, 1);
  assert.equal(cfg.reply.rules[0].pattern, "!ok");
});

test("no borra secretos cuando el campo llega vacío", () => {
  const base = defaultConfig();
  base.tiktok.signApiKey = "clave";
  base.tiktok.sessionId = "sesion";
  const next = applySettings(base, { tiktok: { username: "nuevo", signApiKey: "" } });
  assert.equal(next.tiktok.signApiKey, "clave");
  assert.equal(next.tiktok.username, "nuevo");
});

test("borra secretos con la bandera explícita", () => {
  const base = defaultConfig();
  base.ai.apiKey = "sk-test";
  const next = applySettings(base, { ai: { clearApiKey: true } });
  assert.equal(next.ai.apiKey, "");
});

test("la configuración pública no expone secretos", () => {
  const base = defaultConfig();
  base.tiktok.signApiKey = "clave";
  base.tiktok.sessionId = "sesion";
  base.ai.apiKey = "sk";
  const pub = publicConfig(base);
  assert.equal(pub.tiktok.signApiKey, "");
  assert.equal(pub.tiktok.sessionId, "");
  assert.equal(pub.ai.apiKey, "");
  assert.equal(pub.tiktok.hasSignApiKey, true);
  assert.equal(pub.ai.hasApiKey, true);
});

test("normaliza la disposición del overlay y las metas", () => {
  const cfg = normalizeConfig({
    overlay: {
      scale: 9,
      safeArea: -4,
      alertsPosition: "middle",
      chatPosition: "bottom-right",
      captionsPosition: "top-left",
      chatWidth: 100,
      chatSize: 999,
      performance: true,
    },
    goals: { followers: -5, likes: 1500, diamonds: 25, label: "  Directo  " },
  });
  assert.equal(cfg.overlay.scale, 1.8);
  assert.equal(cfg.overlay.safeArea, 0);
  assert.equal(cfg.overlay.alertsPosition, "top-center");
  assert.equal(cfg.overlay.chatPosition, "bottom-right");
  assert.equal(cfg.overlay.captionsPosition, "top-left");
  assert.equal(cfg.overlay.chatWidth, 240);
  assert.equal(cfg.overlay.chatSize, 30);
  assert.equal(cfg.overlay.performance, true);
  assert.equal(cfg.goals.followers, 0);
  assert.equal(cfg.goals.likes, 1500);
  assert.equal(cfg.goals.diamonds, 25);
  assert.equal(cfg.goals.label, "Directo");
});

test("quita la arroba del usuario", () => {
  const cfg = normalizeConfig({ tiktok: { username: "@MiCanal" } });
  assert.equal(cfg.tiktok.username, "MiCanal");
});

test("normaliza los canales de Twitch y Kick desde URLs", () => {
  const cfg = normalizeConfig({
    twitch: { channel: "https://twitch.tv/MiCanal?x=1", botUsername: "@Bot" },
    kick: { channel: "https://kick.com/MiCanal" },
  });
  assert.equal(cfg.twitch.channel, "micanal");
  assert.equal(cfg.twitch.botUsername, "bot");
  assert.equal(cfg.kick.channel, "micanal");
  assert.equal(cfg.twitch.autoConnect, false);
  assert.equal(cfg.kick.autoConnect, false);
});

test("no expone los tokens de Twitch y Kick en la configuración pública", () => {
  const base = defaultConfig();
  base.twitch.oauthToken = "oauth:secreto";
  base.kick.accessToken = "token-secreto";
  const pub = publicConfig(base);
  assert.equal(pub.twitch.oauthToken, "");
  assert.equal(pub.kick.accessToken, "");
  assert.equal(pub.twitch.hasOAuthToken, true);
  assert.equal(pub.kick.hasAccessToken, true);
});

test("conserva y borra los tokens de Twitch y Kick con las banderas", () => {
  const base = defaultConfig();
  base.twitch.oauthToken = "oauth:secreto";
  base.kick.accessToken = "token-secreto";

  const kept = applySettings(base, {
    twitch: { channel: "nuevo", oauthToken: "" },
    kick: { channel: "nuevo", accessToken: "" },
  });
  assert.equal(kept.twitch.oauthToken, "oauth:secreto");
  assert.equal(kept.kick.accessToken, "token-secreto");
  assert.equal(kept.twitch.channel, "nuevo");
  assert.equal(kept.kick.channel, "nuevo");

  const cleared = applySettings(base, {
    twitch: { clearOAuthToken: true },
    kick: { clearAccessToken: true },
  });
  assert.equal(cleared.twitch.oauthToken, "");
  assert.equal(cleared.kick.accessToken, "");
});

