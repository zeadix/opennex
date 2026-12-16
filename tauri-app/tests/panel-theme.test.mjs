import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const dir = await mkdtemp(join(tmpdir(), "opennex-panels-"));
await build({
  stdin: {
    contents: 'export * from "./src/theme/themes"; export * from "./src/dock/model"; export * from "./src/dock/mainDock"; export { panelTitles } from "./src/dock/titles";',
    resolveDir: fileURLToPath(new URL("../", import.meta.url)),
  },
  outfile: join(dir, "panels.mjs"), bundle: true, platform: "node", format: "esm",
});
const api = await import(pathToFileURL(join(dir, "panels.mjs")));
await rm(dir, { recursive: true });

test("every theme supplies public dock tokens with matching tab and content surfaces", () => {
  const properties = new Map();
  globalThis.document = { documentElement: { style: { setProperty: (k, v) => properties.set(k, v) } } };
  globalThis.window = { dispatchEvent() {} };
  for (const theme of api.THEMES) {
    api.applyThemeObject(theme);
    assert.equal(properties.get("--flexlayout-color-tab-content"), theme.colors.bgPanel);
    assert.equal(properties.get("--flexlayout-color-tab-selected-background"), theme.colors.bgPanel);
    assert.equal(properties.get("--flexlayout-color-text"), theme.colors.text);
    assert.equal(properties.get("--flexlayout-color-border-tab-content"), theme.colors.bgPanel);
  }
});

test("old saved panel titles migrate without changing identifiers or layout weights", () => {
  const storage = new Map();
  globalThis.localStorage = { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) };
  const original = api.loadMainModel("en");
  const panels = ["ai", "history", "favorites", "ssh"];
  for (const id of panels) api.openToolPanel(original, id, "en");
  const json = original.toJson();
  json.layout.children[0].weight = 63;
  json.layout.children[1].weight = 37;
  storage.set("opennex-main-layout-v2", JSON.stringify(json));
  const model = api.loadMainModel("zh");
  for (const id of panels) assert.equal(model.getNodeById("tab-" + id).getName(), api.panelTitles("zh")[id]);
  assert.deepEqual(model.toJson().layout.children.map(n => n.weight), [63, 37]);
});
