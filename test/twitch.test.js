import test from "node:test";
import assert from "node:assert/strict";
import {
  buildTwitchLogin,
  cleanTwitchChannel,
  explainTwitchError,
  normalizeTwitchMessage,
  normalizeTwitchToken,
  normalizeTwitchUserNotice,
  parseIrcLine,
  parseIrcLines,
  TwitchManager,
} from "../src/twitch.js";
import { defaultConfig } from "../src/config.js";

test("limpia el canal de Twitch desde una URL o una arroba", () => {
  assert.equal(cleanTwitchChannel("https://twitch.tv/MiCanal"), "micanal");
  assert.equal(cleanTwitchChannel("@MiCanal"), "micanal");
  assert.equal(cleanTwitchChannel("#MiCanal"), "micanal");
  assert.equal(cleanTwitchChannel(" twitch.tv/micanal?x=1 "), "micanal");
});

test("normaliza el token OAuth sin duplicar el prefijo", () => {
  assert.equal(normalizeTwitchToken("abc"), "oauth:abc");
  assert.equal(normalizeTwitchToken("oauth:abc"), "oauth:abc");
  assert.equal(normalizeTwitchToken("  "), "");
});

test("construye el login anónimo y el autenticado", () => {
  const anonymous = buildTwitchLogin({ twitch: { channel: "@Canal" } });
  assert.equal(anonymous.channel, "canal");
  assert.equal(anonymous.authenticated, false);
  assert.match(anonymous.nick, /^justinfan\d{5}$/);
  assert.equal(anonymous.pass, "");

  const authenticated = buildTwitchLogin({
    twitch: { channel: "canal", botUsername: "@Bot", oauthToken: "tok" },
  });
  assert.equal(authenticated.channel, "canal");
  assert.equal(authenticated.authenticated, true);
  assert.equal(authenticated.nick, "bot");
  assert.equal(authenticated.pass, "oauth:tok");
});

test("parsea etiquetas, prefijo y texto de IRC", () => {
  const parsed = parseIrcLine(
    "@display-name=Alguien\\sX;id=abc;tmi-sent-ts=1700000000000;user-id=42;login=alguien " +
    ":alguien!alguien@alguien.tmi.twitch.tv PRIVMSG #canal :hola mundo",
  );
  assert.equal(parsed.command, "PRIVMSG");
  assert.equal(parsed.tags["display-name"], "Alguien X");
  assert.equal(parsed.tags.id, "abc");
  assert.deepEqual(parsed.params, ["#canal"]);
  assert.equal(parsed.trailing, "hola mundo");
  assert.equal(parsed.prefix, "alguien!alguien@alguien.tmi.twitch.tv");
});

test("separa varias líneas IRC y descarta las vacías", () => {
  const lines = parseIrcLines("PING :tmi.twitch.tv\r\n\r\n:alguien!x@y JOIN #canal\r\n");
  assert.equal(lines.length, 2);
  assert.equal(lines[0].command, "PING");
  assert.equal(lines[1].command, "JOIN");
});

test("normaliza un mensaje de chat con sus datos de usuario", () => {
  const parsed = parseIrcLine(
    "@display-name=Ana;id=msg-1;tmi-sent-ts=1700000000000;user-id=7;login=ana " +
    ":ana!ana@ana.tmi.twitch.tv PRIVMSG #canal :buenas",
  );
  const event = normalizeTwitchMessage(parsed);
  assert.equal(event.kind, "chat");
  assert.equal(event.platform, "twitch");
  assert.equal(event.id, "msg-1");
  assert.equal(event.at, 1700000000000);
  assert.equal(event.text, "buenas");
  assert.equal(event.user.name, "Ana");
  assert.equal(event.user.username, "ana");
  assert.equal(event.user.id, "7");
});

test("convierte USERNOTICE de suscripción, regalo, raid y anuncio", () => {
  const sub = normalizeTwitchUserNotice({
    "msg-id": "sub",
    id: "sub-1",
    "display-name": "Ana",
    login: "ana",
    "tmi-sent-ts": "1700000000000",
    "msg-param-cumulative-months": "6",
  });
  assert.equal(sub.kind, "subscribe");
  assert.equal(sub.months, 6);
  assert.equal(sub.platform, "twitch");

  const gift = normalizeTwitchUserNotice({
    "msg-id": "subgift",
    id: "gift-1",
    "display-name": "Bot",
    "msg-param-recipient-display-name": "Luis",
    "msg-param-recipient-user-name": "luis",
    "msg-param-gift-months": "3",
  });
  assert.equal(gift.kind, "subscribe");
  assert.equal(gift.user.name, "Luis");
  assert.equal(gift.months, 3);

  const mystery = normalizeTwitchUserNotice({
    "msg-id": "submysterygift",
    id: "mystery-1",
    "display-name": "Ana",
    "msg-param-mass-gift-count": "5",
  });
  assert.equal(mystery.kind, "gift");
  assert.equal(mystery.count, 5);

  const raid = normalizeTwitchUserNotice({
    "msg-id": "raid",
    id: "raid-1",
    "display-name": "Canal",
    "msg-param-viewerCount": "25",
  });
  assert.equal(raid.kind, "share");
  assert.equal(raid.viewers, 25);

  const announcement = normalizeTwitchUserNotice(
    { "msg-id": "announcement", id: "ann-1", "display-name": "Ana" },
    "Hoy jugamos",
  );
  assert.equal(announcement.kind, "chat");
  assert.equal(announcement.text, "Hoy jugamos");

  assert.equal(normalizeTwitchUserNotice({ "msg-id": "desconocido" }), null);
});

test("explica los fallos de red y de autenticación de Twitch", () => {
  assert.match(explainTwitchError(new Error("connect ETIMEDOUT")), /red/);
  assert.match(explainTwitchError(new Error("Login authentication failed")), /token OAuth/);
});

test("rechaza conectar sin canal antes de abrir el WebSocket", async () => {
  const manager = new TwitchManager();
  await assert.rejects(manager.connect(defaultConfig()), /canal de Twitch/);
});
