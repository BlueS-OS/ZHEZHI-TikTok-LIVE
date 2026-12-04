const HEX = /^#[0-9a-fA-F]{6}$/;

export function applyOverlayTheme(overlay = {}) {
  const root = document.documentElement;
  const body = document.body;
  const custom = overlay.customColors === true;
  const accent = HEX.test(overlay.accentColor) ? overlay.accentColor : "#ebcd93";
  const text = HEX.test(overlay.textColor) ? overlay.textColor : "#f7f2e8";
  body.classList.toggle("custom-colors", custom);
  body.classList.toggle("text-glow", overlay.textGlow === true);
  const backgroundMode = ["transparent", "color"].includes(overlay.backgroundMode) ? overlay.backgroundMode : "default";
  body.classList.toggle("background-transparent", backgroundMode === "transparent");
  body.classList.toggle("background-color", backgroundMode === "color");
  root.style.setProperty("--theme-background", HEX.test(overlay.backgroundColor) ? overlay.backgroundColor : "#102830");
  for (const name of ["--gold", "--jade", "--rose", "--sky", "--violet", "--theme-accent"]) {
    if (custom) root.style.setProperty(name, accent);
    else root.style.removeProperty(name);
  }
  if (custom) root.style.setProperty("--paper", text);
  else root.style.removeProperty("--paper");
}
