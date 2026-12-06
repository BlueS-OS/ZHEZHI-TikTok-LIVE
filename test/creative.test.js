import test from "node:test";
import assert from "node:assert/strict";
import { createCreative, creativeSnapshot, creativeAction, applyCreativeVote } from "../src/creative.js";

const generate = (state, extra = {}) => creativeAction(state, { action: "generate", mode: "drawing", theme: "wuwa", minutes: 30, ...extra }, 1000);
const vote = (state, id, text, extra = {}) => applyCreativeVote(state, { kind: "chat", text, user: { id }, platform: "twitch", ...extra });

test("genera dos propuestas distintas incluso con el mismo resultado aleatorio", () => {
  const state = createCreative();
  const snapshot = creativeAction(state, { action: "generate", mode: "blender", theme: "fantasy", minutes: 15 }, 1000, () => 0);
  assert.equal(snapshot.phase, "voting");
  assert.notEqual(snapshot.choices[0], snapshot.choices[1]);
  assert.equal(snapshot.remainingMs, 900000);
  assert.equal(snapshot.mode, "blender");
  assert.equal("poll" in snapshot, false);
});

test("un voto por usuario y plataforma; permite cambiarlo", () => {
  const state = createCreative();
  generate(state);
  assert.equal(vote(state, "1", "!a"), true);
  assert.equal(vote(state, "1", "!a"), false);
  assert.equal(vote(state, "1", "!b"), true);
  assert.equal(vote(state, "1", "!a", { platform: "kick" }), true);
  assert.deepEqual(creativeSnapshot(state).votes, { a: 1, b: 1 });
});

test("ignora votos ocultos, anónimos, ajenos y fuera de la votación", () => {
  const state = createCreative();
  assert.equal(vote(state, "1", "!a"), false);
  generate(state);
  assert.equal(vote(state, "1", "!a", { hidden: true }), false);
  assert.equal(vote(state, "1", "!a", { user: {} }), false);
  assert.equal(vote(state, "1", "hola !a"), false);
  assert.equal(vote(state, "1", "!a", { kind: "gift" }), false);
  creativeAction(state, { action: "choose", choice: 0 });
  assert.equal(vote(state, "1", "!a"), false);
});

test("empate requiere elección manual; el ganador cierra los votos", () => {
  const state = createCreative();
  generate(state);
  assert.throws(() => creativeAction(state, { action: "choose", choice: "winner" }), /empate/);
  vote(state, "1", "!b");
  const snapshot = creativeAction(state, { action: "choose", choice: "winner" });
  assert.equal(snapshot.selected, snapshot.choices[1]);
  assert.equal(snapshot.phase, "ready");
});

test("temporizador pausa, continúa y termina sin depender de clientes conectados", () => {
  const state = createCreative();
  generate(state, { minutes: 1 });
  creativeAction(state, { action: "choose", choice: 0 }, 1000);
  creativeAction(state, { action: "start" }, 2000);
  assert.equal(creativeSnapshot(state, 12000).remainingMs, 50000);
  creativeAction(state, { action: "pause" }, 12000);
  assert.equal(creativeSnapshot(state, 90000).remainingMs, 50000);
  creativeAction(state, { action: "start" }, 100000);
  assert.equal(creativeSnapshot(state, 150000).phase, "finished");
  assert.equal(creativeSnapshot(state, 160000).remainingMs, 0);
  assert.throws(() => creativeAction(state, { action: "pause" }, 160000), /no está en marcha/);
});

test("valida entradas y transiciones y limpia votos al generar o reiniciar", () => {
  const state = createCreative();
  assert.throws(() => creativeAction(state, { action: "start" }), /Elige un reto/);
  for (const minutes of [0, -1, 181, Infinity, "abc"]) assert.throws(() => generate(state, { minutes }), /tiempo/);
  for (const theme of ["__proto__", "constructor", "otro"]) assert.throws(() => generate(state, { theme }), /no válido/);
  assert.throws(() => generate(state, { mode: "otro" }), /no válido/);
  assert.throws(() => creativeAction(state, null), /no válida/);
  assert.throws(() => creativeAction(state, { action: "otro" }), /no válida/);
  generate(state);
  vote(state, "1", "!a");
  generate(state);
  assert.deepEqual(creativeSnapshot(state).votes, { a: 0, b: 0 });
  creativeAction(state, { action: "reset" });
  assert.equal(state.phase, "idle");
  assert.deepEqual(state.choices, []);
});
