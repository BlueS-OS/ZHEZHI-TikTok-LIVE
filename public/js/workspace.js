// Solo presentación: conserva los controles y sus manejadores existentes.
const buttons = [...document.querySelectorAll("[data-overlay-section]")];
const panes = [...document.querySelectorAll("[data-overlay-pane]")];
const storageKey = "zhezhi.overlay.section";

function selectSection(name) {
  if (!panes.some((pane) => pane.dataset.overlayPane === name)) name = "sources";
  for (const pane of panes) pane.hidden = pane.dataset.overlayPane !== name;
  for (const button of buttons) button.setAttribute("aria-pressed", String(button.dataset.overlaySection === name));
  try { localStorage.setItem(storageKey, name); } catch { /* El navegador puede bloquear el almacenamiento. */ }
}

if (buttons.length && panes.length) {
  let initial = "sources";
  try { initial = localStorage.getItem(storageKey) || initial; } catch { /* Usar el apartado inicial. */ }
  selectSection(initial);
  document.querySelector(".workspace-sections").hidden = false;
  for (const button of buttons) button.addEventListener("click", () => selectSection(button.dataset.overlaySection));
}
