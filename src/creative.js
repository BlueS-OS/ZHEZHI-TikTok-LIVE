import { createInteractions, applyInteraction, interactionSnapshot } from "./interactions.js";

const SUBJECTS = ["un explorador", "una guardiana", "un pequeño dragón", "un espíritu del bosque", "un robot jardinero", "una viajera estelar"];
const STYLES = {
  fantasy: ["fantasía de cristal", "magia de tinta", "ruinas flotantes", "bosque luminoso"],
  wuwa: ["ciencia ficción posapocalíptica inspirada en WuWa", "ecos y ondas sonoras", "tecnología resonante", "ruinas invadidas por la naturaleza"],
  cozy: ["un mundo acogedor", "una aldea entre nubes", "una cafetería mágica", "un jardín diminuto"],
};
const OBJECTS = ["una espada de cristal", "un pincel mágico", "una lámpara viviente", "una mochila con alas", "una máscara de porcelana", "un instrumento musical"];
const pick = (items, random) => items[Math.floor(random() * items.length)];

export function createCreative() {
  return { phase: "idle", mode: "drawing", theme: "fantasy", choices: [], selected: null, durationMs: 30 * 60000, remainingMs: 30 * 60000, endsAt: null, poll: createInteractions() };
}

export function creativeSnapshot(state, now = Date.now()) {
  const remainingMs = state.phase === "running" ? Math.max(0, state.endsAt - now) : state.remainingMs;
  return {
    phase: state.phase === "running" && remainingMs === 0 ? "finished" : state.phase,
    mode: state.mode, theme: state.theme, choices: state.choices, selected: state.selected,
    durationMs: state.durationMs, remainingMs, endsAt: state.endsAt,
    votes: interactionSnapshot(state.poll), serverNow: now,
  };
}

export function creativeAction(state, input, now = Date.now(), random = Math.random) {
  if (!input || typeof input !== "object") throw new Error("Acción no válida");
  if (state.phase === "running" && state.endsAt <= now) {
    state.phase = "finished";
    state.remainingMs = 0;
    state.endsAt = null;
  }
  if (input.action === "generate") {
    if (!["drawing", "blender"].includes(input.mode) || !Object.hasOwn(STYLES, input.theme)) throw new Error("Modo o tema no válido");
    const minutes = Number(input.minutes);
    if (!Number.isFinite(minutes) || minutes < 1 || minutes > 180) throw new Error("El tiempo debe estar entre 1 y 180 minutos");
    const make = () => `${pick(SUBJECTS, random)} con ${pick(OBJECTS, random)} · ${pick(STYLES[input.theme], random)}`;
    const first = make();
    let second = make();
    if (second === first) second = `${second} · versión chibi`;
    Object.assign(state, { phase: "voting", mode: input.mode, theme: input.theme, choices: [first, second], selected: null, durationMs: minutes * 60000, remainingMs: minutes * 60000, endsAt: null, poll: createInteractions() });
  } else if (input.action === "choose") {
    if (state.phase !== "voting") throw new Error("No hay una votación abierta");
    let choice = input.choice;
    if (choice === "winner") {
      if (state.poll.votes[0] === state.poll.votes[1]) throw new Error("Hay empate: elige A o B manualmente");
      choice = state.poll.votes[0] > state.poll.votes[1] ? 0 : 1;
    }
    if (choice !== 0 && choice !== 1) throw new Error("Elige A o B");
    state.selected = state.choices[choice];
    state.phase = "ready";
  } else if (input.action === "start") {
    if (!["ready", "paused"].includes(state.phase)) throw new Error("Elige un reto antes de iniciar");
    state.endsAt = now + state.remainingMs;
    state.phase = "running";
  } else if (input.action === "pause") {
    if (state.phase !== "running") throw new Error("El temporizador no está en marcha");
    state.remainingMs = Math.max(0, state.endsAt - now);
    state.endsAt = null;
    state.phase = "paused";
  } else if (input.action === "reset") {
    Object.assign(state, createCreative());
  } else throw new Error("Acción no válida");
  return creativeSnapshot(state, now);
}

export function applyCreativeVote(state, event) {
  if (state.phase !== "voting") return false;
  const user = event.user;
  // Los ID de distintas plataformas no representan a la misma persona.
  const id = user?.id || user?.username?.toLowerCase();
  return Boolean(applyInteraction(state.poll, {
    ...event, user: id ? { id: `${event.platform || "tiktok"}:${id}` } : {},
  }, { enabled: true, comments: true }));
}
