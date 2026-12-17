import assert from "node:assert/strict";
import { chromium, webkit } from "playwright";
import { startFakePtyServer } from "./lib/fake-pty-server.mjs";

const port = 19988;
const server = await startFakePtyServer({ port });
try {
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch();
    try {
      const p = await browser.newPage();
      p.setDefaultTimeout(6000);
      await p.addInitScript(() => {
        localStorage.setItem("opennex-hints-v1", "1");
        localStorage.setItem("opennex-lang", "zh");
      });
      await p.goto("http://localhost:" + (process.env.HARNESS_PORT || 5185) + "/test-tui.html?wsport=" + port);
      await p.waitForFunction(() => window.__starts?.[1] !== undefined);
      await p.evaluate(() => {
        const api = window.__TAURI_INTERNALS__, orig = api.invoke;
        window.calls = [];
        api.invoke = async (cmd, args) => {
          window.calls.push([cmd, args]);
          if (cmd === "copy_terminal" && args.target === "5") return {retryAfter: 12};
          if (cmd === "copy_terminal" && args.target === "13") return {command:null, cwd:null, fallback:true};
          if (cmd === "copy_terminal") return {command:["/bin/bash","-l"], cwd:"/tmp/项目 1"};
          return orig(cmd,args);
        };
      });
      const tab = p.locator(".term-dock .flexlayout__tabset .flexlayout__tab_button_content span").filter({hasText:"bash 1"}).first();
      const menu = p.getByRole("button",{name:"创建相同控制台",exact:true});
      const open = () => tab.click({button:"right"});
      await open();
      await menu.waitFor();
      await p.keyboard.press("Escape");
      await menu.waitFor({state:"hidden"});
      await p.locator('button[title="终端分屏"]').first().click();
      await p.locator(".shell-choice").first().click();
      await p.waitForFunction(() => 2 in window.__starts);
      for (const id of [3,4]) {
        await open();
        await menu.click();
        await p.waitForFunction(id => id in window.__starts, id);
        await p.locator('[data-term-slot="' + id + '"]:visible').waitFor();
        const calls = await p.evaluate(() => window.calls);
        const copy = calls.findIndex(([c,a]) => c === "copy_terminal" && a.target === String(id));
        assert.equal(calls[copy][1].source, "1");
        const history = calls.findIndex(([c,a]) => c === "get_history" && a.sessionId === String(id));
        assert.ok(history > copy);
        const start = calls.find(([c,a]) => c === "start_terminal" && a.sessionId === String(id))[1];
        assert.equal(start.cwd, "/tmp/项目 1");
        assert.equal(start.workspaceId, calls[copy][1].workspaceId);
        assert.deepEqual(start.command, ["/bin/bash","-l"]);
        assert.equal(await p.locator(".term-dock .flexlayout__tabset").count(),2);
        assert.equal(await p.locator('[data-term-slot="2"]:visible').count(),1);
      }
      const titles = await p.locator(".term-dock .flexlayout__tabset .flexlayout__tab_button_content").allTextContents();
      assert.deepEqual(titles.map(t=>t.trim()), ["bash 1","bash 4","bash 3","bash 2"]);
      // Duplicate before a PTY is available. A stale ID must not be reused.
      await p.locator(".term-dock .flexlayout__tabset .flexlayout__tab_button_content span")
        .filter({hasText:"bash 3"}).first().click({button:"right"});
      await menu.click();
      await p.waitForFunction(() => 13 in window.__starts);
      const fallback = await p.evaluate(() => window.calls.find(([c,a]) => c === "start_terminal" && a.sessionId === "13")[1]);
      assert.deepEqual(fallback.command, ["/bin/bash","-l"]);
      assert.ok(["/tmp/项目 1","/home/user"].includes(fallback.cwd));
      assert.equal(await p.evaluate(() => 5 in window.__starts), false);
      // Change workspace before the backend finishes taking the snapshot.
      await p.evaluate(() => {
        const api = window.__TAURI_INTERNALS__, orig = api.invoke;
        api.invoke = async (cmd,args) => {
          if (cmd === "copy_terminal") await new Promise(done => {window.finishCopy = done;});
          return orig(cmd,args);
        };
      });
      await open();
      await menu.click();
      await p.waitForFunction(() => !!window.finishCopy);
      await p.locator('button[title="新建工作空间"]').first().click();
      await p.waitForFunction(() => 15 in window.__starts);
      await p.evaluate(() => window.finishCopy());
      await p.waitForFunction(() => window.calls.some(([c,a]) => c === "close_session" && a.sessionId === "14"));
      assert.equal(await p.evaluate(() => 14 in window.__starts), false);
      console.log(engine.name(), "duplicate terminal PASS");
    } finally { await browser.close(); }
  }
} finally { await server.close(); }
