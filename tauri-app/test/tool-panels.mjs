// Real dock with isolated storage, a fake PTY and local model responses.
import assert from "node:assert/strict";
import { chromium, webkit } from "playwright";
import { startFakePtyServer } from "./lib/fake-pty-server.mjs";

const port = Number(process.env.PTY_PORT || 19991);
const server = await startFakePtyServer({ port, seed: true });
try {
  for (const [engine, theme, lang, width] of [
    [chromium, "paper", "zh", 1370],
    [webkit, "one-dark", "en", 1024],
  ]) {
    const browser = await engine.launch();
    try {
      const p = await browser.newPage({ viewport: { width, height: 810 } });
      const errors = [];
      p.on("pageerror", (e) => errors.push(e.message));
      p.setDefaultTimeout(6000);
      await p.addInitScript(
        ({ theme, lang }) => {
          localStorage.setItem("opennex-hints-v1", "1");
          localStorage.setItem("opennex-theme", theme);
          localStorage.setItem("opennex-lang", lang);
          localStorage.setItem(
            "opennex-fav-folders-v1",
            JSON.stringify([
              { id: "one", name: "Git", items: ["git status"] },
              { id: "two", name: "Tools", items: [] },
            ]),
          );
        },
        { theme, lang },
      );
      await p.goto("http://localhost:" + (process.env.HARNESS_PORT || 5185) + "/test-tui.html?wsport=" + port);
      await p.locator(".xterm-screen").first().waitFor();
      await p.evaluate(() => {
        const api = window.__TAURI_INTERNALS__,
          orig = api.invoke;
        window.calls = [];
        api.invoke = async (c, a) => {
          if (c === "ai_chat") {
            window.calls.push(a.messages.at(-1).content);
            return "git status\nCheck the working tree.";
          }
          if (c === "ai_models") return ["test-model"];
          if (c === "resource_stats")
            return {
              focused: { cpu: 1.9, mem: 50000000, procs: 2 },
              workspace: { cpu: 5.8, mem: 120000000, procs: 8 },
              app: { cpu: 8.2, mem: 210000000, procs: 12 },
            };
          if (c === "get_history")
            return [
              "npm run dev",
              "git status --short",
              "python3 viewer.py target/dev/check/model.xml",
              "cargo test --workspace",
            ].map((cmd, i) => ({ id: i + 1, hits: 5 - i, cmd }));
          return orig(c, a);
        };
      });
      const ids = ["ai", "history", "favorites", "ssh", "remote", "sysmon", "quick-settings"];
      const snap = async (panel, name) => {
        if (process.env.SHOTS)
          await panel.screenshot({ path: process.env.SHOTS + "/" + lang + "-" + name + ".png" });
        const overflow = await panel.evaluate((el) =>
          [...el.querySelectorAll(".tool-head,.tool-body,.ai-box,.ai-space,.remote-panel,.tool-card,.tool-row")]
            .filter((n) => n.scrollWidth > n.clientWidth + 2)
            .map((n) => n.className),
        );
        assert.deepEqual(overflow, [], name + " overflow " + JSON.stringify(overflow));
      };
      for (const [i, id] of ids.entries()) {
        if (id === "quick-settings") await p.locator(".quick-tool").click();
        else await p.locator(".work-tools .work-tool").nth(i).click();
        const panel = p.locator('[data-toolpanel="' + id + '"]');
        await panel.locator(".tool-head").waitFor();
        await p.waitForTimeout(200);
        await snap(panel, id);
        if (id === "ai") {
          const draft = panel.locator("textarea");
          await panel.locator(".ai-examples button").first().click();
          assert.ok(await draft.inputValue());
          await draft.press("Shift+Enter");
          await draft.dispatchEvent("keydown", { key: "Enter", isComposing: true });
          assert.deepEqual(await p.evaluate(() => window.calls), []);
          await draft.fill("git status");
          await panel.locator(".tool-head button").click();
          await snap(panel, "config");
          await panel.locator(".ai-provider button").last().click();
          await panel.locator('input[type="checkbox"]').first().check();
          await panel.locator(".ai-save button").first().click();
          assert.equal(await draft.inputValue(), "git status");
          assert.equal(await panel.locator(".ai-context option").count(), 1);
          await panel.locator(".ai-permission select").selectOption("consult");
          await draft.press("Enter");
          await panel.locator('[data-role="assistant"]').waitFor();
          assert.deepEqual(await p.evaluate(() => window.calls), ["git status"]);
          assert.ok(await panel.locator(".ai-turn .tool-btn").isDisabled());
          await snap(panel, "reply");
        }
        if (id === "history") {
          await panel.locator('input[type="search"]').fill("git");
          assert.equal(await panel.locator(".tool-item").count(), 1);
        }
        if (id === "favorites") {
          await panel.locator("select").selectOption("two");
          await panel.locator("input").fill("pwd");
          await panel.locator("input").press("Enter");
          await panel.getByText("pwd", { exact: true }).waitFor();
        }
        if (id === "ssh") {
          await panel.locator(".tool-empty button").click();
          await snap(panel, "new-host");
          const inputs = panel.locator("form input");
          await inputs.nth(2).fill("example.org");
          await inputs.nth(3).fill("dev");
          await inputs.nth(1).fill("70000");
          assert.ok(await panel.locator("form .tool-primary").isDisabled());
          await inputs.nth(1).fill("22");
          await panel.locator("form .tool-primary").click();
          await panel.locator(".tool-danger").first().waitFor();
          await snap(panel, "host");
          await panel.locator(".tool-danger").first().click();
          await p.getByTestId("confirm-ok").click();
          await panel.locator(".tool-empty").waitFor();
        }
      }
      assert.deepEqual(errors, []);
      console.log(engine.name(), lang, theme, "PASS seven dock panels");
    } finally {
      await browser.close();
    }
  }
} finally {
  await server.close();
}
