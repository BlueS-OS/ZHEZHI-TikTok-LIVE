const $ = (id) => document.getElementById(id);
const panel = Boolean($("creative-controls"));
const LABELS = { idle: "Sin reto", voting: "Votación abierta · escribe !a o !b", ready: "Reto elegido · listo para crear", running: "¡A crear!", paused: "Tiempo en pausa", finished: "¡Tiempo terminado!" };
let state = null;
let clockOffset = 0;
let busy = false;
let revision = 0;

function message(text) {
  if (panel) $("creative-message").textContent = text;
}

function phase() {
  return state?.phase === "running" && state.endsAt <= Date.now() + clockOffset ? "finished" : state?.phase;
}

function clock() {
  if (!state) return;
  const left = state.phase === "running" ? Math.max(0, state.endsAt - Date.now() - clockOffset) : state.remainingMs;
  const seconds = Math.ceil(left / 1000);
  $("creative-clock").textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  $("creative-clock").classList.toggle("is-finished", phase() === "finished");
  $("creative-status").textContent = `${state.mode === "blender" ? "Blender" : "Dibujo"} · ${LABELS[phase()]}`;
  if (panel) {
    for (const button of document.querySelectorAll("[data-creative-action]")) {
      const action = button.dataset.creativeAction;
      button.disabled = busy || (action === "choose" ? phase() !== "voting" : action === "start" ? !["ready", "paused"].includes(phase()) : phase() !== "running");
    }
  }
}

function update(next) {
  if (!next) return;
  state = next;
  clockOffset = next.serverNow - Date.now();
  $("creative-stage").hidden = !panel && state.phase === "idle";
  $("creative-title").textContent = state.selected || (state.phase === "voting" ? "¿Qué creamos hoy?" : "Tu próximo reto empieza aquí");
  if (panel) {
    $("creative-empty").hidden = state.phase !== "idle";
    document.querySelector(".creative-vote-actions").hidden = state.phase !== "voting";
    document.querySelector(".creative-timer-actions").hidden = !["ready", "running", "paused"].includes(state.phase);
  }
  const options = $("creative-options");
  options.replaceChildren();
  if (state.phase === "voting") state.choices.forEach((text, index) => {
    const card = document.createElement("div");
    card.className = "creative-option";
    const label = document.createElement("strong");
    label.textContent = `!${index === 0 ? "a" : "b"} · ${state.votes[index === 0 ? "a" : "b"]} votos`;
    const description = document.createElement("span");
    description.textContent = text;
    card.append(label, description);
    options.append(card);
  });
  clock();
}

async function load() {
  const before = revision;
  try {
    const response = await fetch("/api/state");
    if (!response.ok) throw new Error("No se pudo cargar el reto");
    const data = await response.json();
    if (before === revision) update(data.creative);
    if (panel) $("creative-url").value = data.overlayUrls?.creative || `${location.origin}/creative.html`;
  } catch (error) { message(error.message); }
}

function connect() {
  const socket = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws?role=${panel ? "panel" : "overlay"}`);
  socket.addEventListener("open", load);
  socket.addEventListener("message", (event) => {
    let data;
    try { data = JSON.parse(event.data); } catch { return; }
    if (data.type === "creative") { revision += 1; update(data.creative); }
  });
  socket.addEventListener("close", () => {
    message("Sin conexión. Intentando reconectar…");
    setTimeout(connect, 1500);
  });
}

async function act(input) {
  if (busy) return;
  busy = true;
  clock();
  for (const id of ["creative-generate", "creative-reset"]) $(id).disabled = true;
  try {
    const response = await fetch("/api/creative", { method: "POST", headers: { "Content-Type": "application/json", "X-Directo": "1" }, body: JSON.stringify(input) });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "No se pudo actualizar el reto");
    revision += 1;
    update(data.creative);
    message("");
  } catch (error) { message(error.message); }
  finally {
    busy = false;
    for (const id of ["creative-generate", "creative-reset"]) $(id).disabled = false;
    clock();
  }
}

if (panel) {
  $("creative-generate").addEventListener("click", () => {
    if (state && state.phase !== "idle" && !confirm("¿Reemplazar el reto actual y sus votos?")) return;
    act({ action: "generate", mode: $("creative-mode").value, theme: $("creative-theme").value, minutes: Number($("creative-minutes").value) });
  });
  $("creative-reset").addEventListener("click", () => {
    if (confirm("¿Limpiar el reto y ocultarlo del overlay?")) act({ action: "reset" });
  });
  for (const button of document.querySelectorAll("[data-creative-action]")) button.addEventListener("click", () => act({ action: button.dataset.creativeAction, choice: button.dataset.choice === "winner" ? "winner" : Number(button.dataset.choice) }));
  $("creative-copy").addEventListener("click", async () => {
    try { await navigator.clipboard.writeText($("creative-url").value); message("URL copiada"); }
    catch { $("creative-url").select(); message("Selecciona y copia la URL con Ctrl+C"); }
  });
  $("creative-url").value = `${location.origin}/creative.html`;
}
connect();
setInterval(clock, 250);
