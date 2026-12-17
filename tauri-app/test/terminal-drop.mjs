import assert from "node:assert/strict";
import { chromium, webkit } from "playwright";
import { startFakePtyServer } from "./lib/fake-pty-server.mjs";

const port = Number(process.env.PTY_PORT || 19989);
const server = await startFakePtyServer({ port });
try {
  for (const [engine, platform, shell, paths, expected] of [
    [chromium, "Linux x86_64", "bash", ["/tmp/中文", "/tmp/a b", "/tmp/a'b"], "/tmp/中文 '/tmp/a b' '/tmp/a'\\''b'"],
    [webkit, "MacIntel", "zsh", ["/Users/u/My Folder", "/tmp/$(test)"], "'/Users/u/My Folder' '/tmp/$(test)'"],
    [chromium, "Win32", "pwsh", ["C:\\My File's.txt", "D:\\src"], "'C:\\My File''s.txt' D:\\src"],
    [chromium, "Win32", "cmd", ["C:\\My Folder"], '"C:\\My Folder"'],
    [chromium, "Win32", "wsl", ["C:\\My Folder"], "'/mnt/c/My Folder'"],
  ]) {
    const browser = await engine.launch();
    try {
      const p = await browser.newPage({ deviceScaleFactor: 2 });
      p.setDefaultTimeout(6000);
      await p.addInitScript(({platform, shell}) => {
        localStorage.setItem("opennex-hints-v1", "1");
        localStorage.setItem("opennex-lang", "zh");
        Object.defineProperty(navigator, "platform", {value: platform});
        window.events = {};
        Object.defineProperty(window, "__TAURI_INTERNALS__", {
          configurable: true,
          set(api) {
            const orig = api.invoke;
            api.invoke = async (cmd, args) => {
              if (cmd === "plugin:event|listen") window.events[args.event] = args.handler;
              const result = await orig(cmd, args);
              if (cmd === "start_terminal") result.shell = shell;
              return result;
            };
            Object.defineProperty(window, "__TAURI_INTERNALS__", { value: api });
          },
        });
      }, {platform, shell});
      await p.goto("http://localhost:" + (process.env.HARNESS_PORT || 5185) + "/test-tui.html?wsport=" + port);
      await p.locator('button[title="终端分屏"]').first().click();
      await p.locator(".shell-choice").first().click();
      await p.evaluate(async () => { window.registry = await import("/src/terminal/registry.ts"); });
      await p.waitForFunction(() => [1,2].every(id => window.registry.inputState.get(id)?.() === "ready"));
      const pane = p.locator('[data-term-slot="1"]');
      const drag = (type, items = paths) => pane.evaluate((el, [type, paths]) => {
        const {x,y,width,height} = el.getBoundingClientRect();
        const s = navigator.platform === "Win32" ? devicePixelRatio : 1;
        const position = { x:(x+width/2)*s, y:(y+height/2)*s };
        window.events["tauri://drag-" + type]({payload:{position, paths}});
      }, [type, items]);
      await pane.locator("textarea").focus();
      await p.keyboard.type("repl");
      await p.keyboard.press("Enter");
      await p.waitForFunction(() => window.registry.inputState.get(1)() === "busy");
      await p.waitForTimeout(180);
      const before = server.mark("1");
      await drag("drop");
      await p.keyboard.type("exit");
      await p.keyboard.press("Enter");
      await p.waitForFunction(() => window.registry.inputState.get(1)() === "ready");
      assert.equal(server.inputSince("1", before), "exit\r");
      server.mark("1");
      await pane.click();
      await pane.locator("textarea").focus();
      await p.keyboard.type("echo");
      await p.waitForFunction(() => window.registry.inputState.get(1)() === "append");
      await p.locator('[data-term-slot="2"]').click();
      await p.waitForTimeout(180);
      await drag("enter");
      assert.equal(await p.locator(".term-file-target").getAttribute("data-term-slot"), "1");
      await drag("leave");
      assert.equal(await p.locator(".term-file-target").count(), 0);
      await drag("over");
      await drag("drop");
      assert.equal(await p.locator(".term-file-target").count(), 0);
      await drag("drop", ["/tmp/a\nb"]);
      await drag("drop", ["relative"]);
      await p.evaluate(() => window.registry.broadcastEnabled.value = true);
      await drag("drop");
      await p.evaluate(() => window.registry.broadcastEnabled.value = false);
      await pane.evaluate(el => el.setAttribute("data-workspace-locked",""));
      await drag("drop");
      await p.waitForTimeout(120);
      assert.equal(server.inputSinceMark("1"), "echo " + expected);
      assert.equal(server.inputSince("2"), "");
      console.log(engine.name(), platform, shell, "drop PASS");
    } finally {
      await browser.close();
      for (const id of [...server.sessions.keys()]) server.reset(id);
    }
  }
} finally { await server.close(); }
