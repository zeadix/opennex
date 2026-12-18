import assert from "node:assert/strict";
import { chromium, webkit } from "playwright";

const base = "http://localhost:" + (process.env.HARNESS_PORT || 5185);
for (const engine of [chromium, webkit]) {
  const browser = await engine.launch();
  try {
    const p = await browser.newPage({ viewport: {width: 1080,height: 720}, deviceScaleFactor: 1.25 });
    p.setDefaultTimeout(4500);
    const errors = [];
    p.on("pageerror", e => errors.push(e.message));
    await p.addInitScript(() => {
      localStorage.setItem("opennex-lang", "zh");
      localStorage.setItem("opennex-hints-v1", "1");
      localStorage.setItem("opennex-settings", JSON.stringify({autoMatch:false,copyOnSelect:false}));
    });
    let wire;
    await p.routeWebSocket("**/ws?session=*", sock => {
      wire = sock;
      sock.onMessage(data => {
        if (typeof data === "string") {
          sock.send(JSON.stringify({type:"ptyState",alt:false,fgShell:true,atPrompt:true}));
        } else sock.send(Buffer.from(data.toString().replaceAll("\r","\r\n")));
      });
    });
    await p.goto(base + "/test-tui.html");
    const screen = p.locator(".xterm-screen").first();
    await screen.waitFor();
    await p.evaluate(async () => {
      window.registry = await import("/src/terminal/registry.ts");
      window.term = document.querySelector(".term-host")._opennexTerm;
      window.targets = [];
      window.dirs = [];
      const api = window.__TAURI_INTERNALS__, orig = api.invoke;
      api.invoke = async (c,a) => {
        if (c === "open_terminal_link") return window.targets.push(a.target);
        if (c === "terminal_listing") {
          window.dirs.push(a.directory);
          return { directory: a.directory, entries: [["src", true],["Makefile", false],["中文 图.png",false],
            ["main.py",false],["config.json",false],["www.baidu.com",false]] };
        }
        return orig(c,a);
      };
    });
    await p.waitForFunction(() => window.registry.inputState.get(1)?.() === "ready");
    const parsed = await p.evaluate(async () => {
      const { listingDirectory } = await import("/src/terminal/directory.ts");
      return [
        ["dir /b", "cmd.exe"], ['dir /a "C:\\My Folder"', "cmd"],
        ["Get-ChildItem -Path 'D:\\foo bar' -Force", "powershell"],
        ["ll -la /tmp", "zsh"], ["ls /tmp | cat", "bash"],
        ["ls -R", "bash"], ["ls one two", "bash"], ["echo src", "bash"],
      ].map(([line, shell]) => listingDirectory(line, shell) ?? null);
    });
    assert.deepEqual(parsed, [".", "C:\\My Folder", "D:\\foo bar", "/tmp", null, null, null, null]);
    await screen.click();
    const icons = p.locator(".terminal-list-icons svg");
    const wait = n => p.waitForFunction(n => document.querySelectorAll(".terminal-list-icons svg").length === n, n);
    const output = text => wire.send(Buffer.from(text));
    const send = async (cmd, result) => {
      await p.keyboard.type(cmd);
      await p.keyboard.press("Enter");
      await p.waitForFunction(cmd => {
        const b = window.term.buffer.active;
        return b.getLine(b.baseY + b.cursorY - 1)?.translateToString(true).endsWith(cmd);
      }, cmd);
      output(result + "\r\nuser $ ");
    };
    const click = async (line, col, expected, hint = expected) => {
      const before = await p.evaluate(() => window.targets.length);
      const [x,y] = await screen.evaluate((el,[line,col]) => {
        const t = window.term, b = t.buffer.active, rect = el.getBoundingClientRect();
        const i = line - b.viewportY;
        return [rect.left + (col + .5)*rect.width/t.cols, rect.top + (i+.5)*rect.height/t.rows];
      },[line,col]);
      await p.mouse.move(x,y);
      await p.keyboard.down("Control");
      assert.equal(await screen.getAttribute("title"),hint);
      await p.mouse.click(x,y);
      await p.keyboard.up("Control");
      assert.deepEqual(await p.evaluate(n => window.targets.slice(n), before), expected ? [expected] : []);
    };
    output("user $ ");
    await send('ls "/tmp/My Project"', "\x1b[34msrc\x1b[0m  Makefile  '中文 图.png'  main.py");
    await wait(4);
    const spacing = await screen.evaluate(el => {
      const rect = el.getBoundingClientRect(), cell = rect.width / window.term.cols;
      const icon = document.querySelectorAll(".terminal-list-icons svg")[1].getBoundingClientRect();
      // "src  Makefile": preserve a visible gap after src, even at fractional DPI.
      return { before: (icon.left - rect.left) / cell - 3, after: 5 - (icon.right - rect.left) / cell };
    });
    assert.ok(spacing.before >= 0.75 && spacing.after > 0 && spacing.after < spacing.before,
      JSON.stringify(spacing));
    assert.deepEqual(await icons.evaluateAll(els=>els.map(el=>el.dataset.kind)),["folder","config","image","python"]);
    await click(1,1,"/tmp/My Project/src");
    await click(1,17,"/tmp/My Project/中文 图.png");
    await send("ls -l /other", "-rw-r--r-- 1 user staff 82 Dec  3 13:42 config.json\r\ndrwxr-xr-x 1 user staff 0 Dec  3 13:42 src");
    await wait(6);
    await send("cd /other","");
    await send("echo src","src");
    await wait(6);
    await click(1,7,"/tmp/My Project/Makefile");
    await click(4,40,"/other/src");
    await send("dir C:\\Work", "2026/12/18  12:13    <DIR>          src\r\n2026/12/18  12:14                64 main.py");
    await wait(8);
    await click(10,37,"C:\\Work\\src");
    await send("Get-ChildItem C:\\Docs", "d-----         12/18/2026  4:32 PM                src\r\n-a----         12/18/2026  4:32 PM             18 www.baidu.com");
    await wait(10);
    await click(14,51,"C:\\Docs\\www.baidu.com");
    assert.deepEqual(await p.evaluate(()=>window.dirs),["/tmp/My Project","/other","C:\\Work","C:\\Docs"]);
    if (process.env.SHOTS) await p.screenshot({path:"/tmp/listing-"+engine.name()+".png"});
    await send("ls /other","www.missing.org");
    await p.waitForFunction(() => window.term.buffer.active.cursorY === 17);
    await click(16, 4, null);
    await p.evaluate(() => {
      const t = window.term;
      t.select(0, 1, 13);
      if (t.getSelection() !== "src  Makefile") throw Error("icons changed copied text");
      t.clearSelection();
      document.querySelector(".term-host").style.setProperty("width","270px","important");
    });
    await p.waitForTimeout(300);
    await wait(10);
    await click(1, 1, "/tmp/My Project/src");
    output("\x1b[?1049h\x1b[2Jsrc   main.py");
    await wait(0);
    output("\x1b[?1049l");
    await wait(10);
    output("\r\n".repeat(55));
    await wait(0);
    await p.evaluate(() => window.term.scrollToTop());
    await wait(10);
    await click(1,1,"/tmp/My Project/src");
    await p.locator(".work-settings").click();
    await p.getByLabel("显示文件图标", {exact:true}).uncheck();
    await wait(4);
    await p.getByLabel("显示文件夹图标", {exact:true}).uncheck();
    await wait(0);
    await p.getByLabel("显示文件图标", {exact:true}).check();
    await wait(6);
    await p.getByLabel("使用单色图标",{exact:true}).check();
    await p.waitForFunction(() => document.querySelector(".terminal-list-icons path")?.getAttribute("fill") === "var(--term-foreground)");
    await p.getByLabel("Ctrl + 单击打开文件",{exact:true}).uncheck();
    await p.getByLabel("按住 Ctrl 悬停显示完整路径",{exact:true}).uncheck();
    await p.keyboard.press("Escape");
    await p.locator(".settings-controls").waitFor({state:"hidden"});
    await click(1, 7, null);
    await click(1, 1, "/tmp/My Project/src", null);
    await p.locator(".quick-tool").click();
    const quick = p.locator('[data-toolpanel="quick-settings"]').getByLabel("显示目录列表图标");
    await quick.uncheck();
    await wait(0);
    await click(1, 1, "/tmp/My Project/src", null);
    await p.locator(".work-settings").click();
    const general = p.locator(".settings-controls").getByLabel("显示目录列表图标");
    assert.equal(await general.isChecked(), false);
    await general.check();
    await wait(6);
    assert.equal(await quick.isChecked(), true);
    assert.equal(await p.getByLabel("显示文件夹图标", {exact:true}).isChecked(), false);
    await general.uncheck();
    await wait(0);
    await p.keyboard.press("Escape");
    await quick.check();
    await wait(6);
    await p.waitForFunction(() => JSON.parse(localStorage.getItem("opennex-settings")).fileView.iconsEnabled);
    assert.deepEqual(errors,[]);
    console.log(engine.name(), "terminal directory lists PASS");
  } finally { await browser.close(); }
}
