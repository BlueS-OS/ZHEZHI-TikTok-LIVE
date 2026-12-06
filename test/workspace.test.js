import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const source = fs.readFileSync(new URL("../public/js/workspace.js", import.meta.url), "utf8");

function setup(saved = null, blocked = false) {
  const names = ["sources", "design", "content", "interactions", "media"];
  const buttons = names.map((name) => ({
    dataset: { overlaySection: name }, pressed: null,
    setAttribute(key, value) { this.pressed = value; },
    addEventListener(type, handler) { this.click = handler; },
  }));
  const panes = names.map((name) => ({ dataset: { overlayPane: name }, hidden: false }));
  const nav = { hidden: true };
  const storage = new Map(saved ? [["zhezhi.overlay.section", saved]] : []);
  vm.runInNewContext(source, {
    document: {
      querySelectorAll: (selector) => selector === "[data-overlay-section]" ? buttons : panes,
      querySelector: () => nav,
    },
    localStorage: {
      getItem(key) { if (blocked) throw new Error("Storage blocked"); return storage.get(key); },
      setItem(key, value) { if (blocked) throw new Error("Storage blocked"); storage.set(key, value); },
    },
  });
  return { buttons, panes, nav, storage };
}

test("Overlay muestra un solo apartado y recuerda la selección", () => {
  const { buttons, panes, nav, storage } = setup();
  assert.equal(nav.hidden, false);
  assert.deepEqual(panes.filter((pane) => !pane.hidden).map((pane) => pane.dataset.overlayPane), ["sources"]);
  buttons[4].click();
  assert.deepEqual(panes.filter((pane) => !pane.hidden).map((pane) => pane.dataset.overlayPane), ["media"]);
  assert.deepEqual(buttons.map((button) => button.pressed), ["false", "false", "false", "false", "true"]);
  assert.equal(storage.get("zhezhi.overlay.section"), "media");
});

test("restaura un apartado válido y descarta selecciones antiguas", () => {
  assert.equal(setup("design").panes[1].hidden, false);
  assert.equal(setup("desconocido").panes[0].hidden, false);
});

test("la navegación funciona aunque el navegador bloquee localStorage", () => {
  const { buttons, panes } = setup(null, true);
  buttons[2].click();
  assert.equal(panes[2].hidden, false);
  assert.equal(panes.filter((pane) => !pane.hidden).length, 1);
});
