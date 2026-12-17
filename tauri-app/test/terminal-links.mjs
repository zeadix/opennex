import assert from "node:assert/strict";
import { chromium, webkit } from "playwright";
import { startFakePtyServer } from "./lib/fake-pty-server.mjs";

const port = Number(process.env.PTY_PORT || 19992);
const server = await startFakePtyServer({ port });
try {
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch();
    try {
      const p = await browser.newPage();
      p.setDefaultTimeout(6000);
      await p.addInitScript(() => localStorage.setItem("opennex-hints-v1", "1"));
      await p.goto("http://localhost:" + (process.env.HARNESS_PORT || 5185) + "/test-tui.html?wsport=" + port);
      const screen = p.locator(".xterm-screen").first();
      await screen.waitFor();
      await p.waitForFunction(() => window.__starts);
      await p.evaluate(async () => {
        await document.fonts.ready;
        window.links = [];
        const api = window.__TAURI_INTERNALS__, orig = api.invoke;
        api.invoke = async (cmd, args) => cmd === "open_terminal_link" ? window.links.push(args.target) : orig(cmd,args);
      });
      const links = () => p.evaluate(() => window.links);
      const url = "https://example.org/a?x=1&y=2";
      const expected = [];
      for (const [line, target, wrap] of [
        ["中文 (" + url + ").", url, true],
        ['"C:\\Program Files\\中文\\help.txt"', "C:\\Program Files\\中文\\help.txt"],
        ["www.baidu.com", "https://www.baidu.com"],
        ["www\\.baidu.com", "https://www.baidu.com"],
        ["WWW.example.org:8443", "https://WWW.example.org:8443"],
        ["www.baidu.com/s?wd=test#top。", "https://www.baidu.com/s?wd=test#top", true],
        ["./www.baidu.com", "./www.baidu.com"],
        ["www.txt", "www.txt"],
        ["u:~/project$", "~/project"],
        ["~/资料/项目", "~/资料/项目"],
        ["src/main.rs:10:2", "src/main.rs"],
        ["./readme.md", "./readme.md"],
        ["/home/user/docs", "/home/user/docs"],
        ["\x1b]8;;https://hidden.invalid\x07plain\x1b]8;;\x07", null],
      ]) {
        const [x,y,w] = await screen.evaluate(async (el, [line, wrap]) => {
          const term = el.closest("[data-term-slot]")._opennexTerm;
          const prefix = wrap ? " ".repeat(term.cols - 13) : "";
          await new Promise(done => term.write("\x1bc" + prefix + line, done));
          const box = el.getBoundingClientRect(), w = box.width / term.cols;
          return [box.left + 2.5*w, box.top + (wrap ? 1.5 : 0.5)*box.height / term.rows, w];
        }, [line, !!wrap]);
        await p.mouse.click(x,y);
        await p.mouse.down();
        await p.mouse.move(x+w*2,y);
        await p.mouse.up();
        assert.deepEqual(await links(), expected);
        await p.mouse.move(x,y);
        await p.keyboard.down("Control");
        assert.equal(await screen.getAttribute("title"),target,line);
        await p.mouse.down();
        await p.mouse.move(x + w * 40, y);
        await p.mouse.up();
        assert.deepEqual(await links(), expected);
        await p.mouse.click(x,y);
        await p.keyboard.up("Control");
        assert.equal(await screen.getAttribute("title"), null);
        if (target) expected.push(target);
        assert.deepEqual(await links(), expected);
      }
      console.log(engine.name(), "terminal links PASS");
    } finally { await browser.close(); }
  }
} finally { await server.close(); }
