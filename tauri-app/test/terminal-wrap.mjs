// Vite test-tui.html + a real interactive PTY, isolated via Playwright.
// Start Vite on HARNESS_PORT (default 5185), then node test/terminal-wrap.mjs.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chromium, webkit } from "playwright";

const base = "http://localhost:" + (process.env.HARNESS_PORT || 5185);
const user = "user@host-Victus-by-HP-Gaming-Laptop-16-r0xxx";
const path = "~/proj/my/opendonkey/open_donkey";
const prompt = user + ":" + path + "$ ";
const ps1 = String.raw`\[\e]0;test: ~/proj/my/open_donkey\a\]\[\e[1;32m\]${user}\[\e[0m\]:\[\e[1;34m\]${path}\[\e[0m\]$ `;
for (const [engine, dpr] of [[webkit, 1], [chromium, 1.25]]) {
  const browser = await engine.launch();
  let shell;
  try {
    const page = await browser.newPage({ viewport: { width: 925, height: 690 }, deviceScaleFactor: dpr });
    const errors = [], sizes = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.addInitScript(() => {
      localStorage.setItem("opennex-hints-v1", "1");
      localStorage.setItem("opennex-settings", JSON.stringify({autoMatch:false, fontSize:16, useThemeFont:false}));
      window.grid = () => {
        const t = document.querySelector(".term-host")?._opennexTerm;
        if (!t) return;
        const b = t.buffer.active;
        return {
          cols:t.cols, rows:t.rows, x:b.cursorX, y:b.cursorY, alt:b.type === "alternate",
          lines:Array.from({length:b.cursorY+1}, (_,i) => b.getLine(i+b.baseY).translateToString(true)),
        };
      };
    });
    await page.routeWebSocket("**/ws?session=*", sock => {
      sock.onMessage(data => {
        if (typeof data === "string") sizes.push(JSON.parse(data));
        if (!shell) {
          assert.equal(typeof data, "string");
          sock.send(JSON.stringify({type:"ptyState", alt:false, fgShell:true, atPrompt:true}));
          shell = spawn("python3", ["test/lib/bash-pty.py", data, ps1]);
          shell.stderr.pipe(process.stderr);
          shell.stdout.on("data", bytes => sock.send(bytes));
          sock.onClose(() => shell.stdin.end());
        } else {
          shell.stdin.write((typeof data === "string" ? data : JSON.stringify({data:data.toString("base64")}))+"\n");
        }
      });
    });
    await page.goto(base+"/test-tui.html?wsport=19990", {waitUntil:"domcontentloaded"});
    const grid = () => page.evaluate(() => window.grid());
    const check = async (input = "") => {
      const text = prompt + input;
      const length = [...text].reduce((n,c)=>n+(c.codePointAt(0)>127?2:1),0);
      // End moves the caret asynchronously without changing the echoed text.
      await page.waitForFunction(({text, length}) => {
        const g = window.grid();
        return g?.lines.join("").endsWith(text) && g.x % g.cols === length % g.cols;
      }, {text, length}, {timeout:4000})
        .catch(async e => {throw new Error(e.message + JSON.stringify(await grid()));});
      const g = await grid();
      assert.deepEqual(sizes.at(-1), {type:"resize",cols:g.cols,rows:g.rows});
      assert.equal(g.x % g.cols, length % g.cols, JSON.stringify(g));
      if (!input.includes("中")) {
        const lines = text.match(new RegExp(".{1,"+g.cols+"}", "g"));
        if (!g.x && length % g.cols === 0) lines.push("");
        assert.deepEqual(g.lines.slice(-lines.length), lines);
      }
    };
    await check();
    await page.locator(".xterm-screen").first().click();
    await page.waitForTimeout(350);
    const first = await grid();
    assert.ok(first.cols < prompt.length);
    assert.equal(sizes.length, 1, "启动阶段不得重复发送 resize");
    // Resize the pane itself through several wrap counts, with existing
    // output above the prompt. A suffix check alone misses duplicated rows.
    await page.keyboard.type("echo keep-output");
    await page.keyboard.press("Enter");
    await check();
    await page.keyboard.type("abc");
    await check("abc");
    await page.keyboard.press("ArrowLeft");
    const resizePane = async width => {
      await page.evaluate(w => {
        const style = document.querySelector(".term-host").style;
        if (w) style.setProperty("width", w + "px", "important");
        else style.removeProperty("width");
      }, width);
      await page.waitForTimeout(230);
    };
    for (const width of [310,285,215,360,220,570,240,0]) {
      await resizePane(width);
      const g = await grid();
      assert.equal(g.lines.join(""), prompt + "echo keep-outputkeep-output" + prompt + "abc", JSON.stringify(g));
      assert.equal(g.x % g.cols, (prompt.length + 2) % g.cols, JSON.stringify(g));
    }
    await page.keyboard.type("X");
    await page.keyboard.press("End");
    await check("abXc");
    await page.keyboard.press("Control+c");
    await check();
    const beforeFullScreen = sizes.length;
    await page.keyboard.type(String.raw`printf '\033[?1049h'; sleep .5; printf '\033[?1049l'`);
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => window.grid().alt);
    await page.waitForFunction(() => !window.grid().alt);
    await page.waitForTimeout(320);
    assert.equal(sizes.length, beforeFullScreen, "切换全屏程序不能改变行列数");
    await check();
    await page.keyboard.type("fwfwf");
    await check("fwfwf");
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("Backspace");
    await page.keyboard.type("z");
    await page.keyboard.press("End");
    await check("fwfzf");
    let input = "fwfzf";
    for (const width of [795,905,1140,795,981]) {
      await page.setViewportSize({width,height:690});
      await page.waitForTimeout(260);
      await check(input);
      await page.keyboard.type("a");
      input += "a";
      await check(input);
    }
    await page.keyboard.press("Control+c");
    await check();
    await page.keyboard.insertText("中文abc");
    await check("中文abc");
    await page.keyboard.press("Control+c");
    await check();
    await page.keyboard.type("stty size");
    await page.keyboard.press("Enter");
    await check();
    const end = await grid();
    assert.ok(end.lines.includes(end.rows+" "+end.cols));
    const wheel = async deltaY => {
      await page.locator(".term-host").dispatchEvent("wheel", {ctrlKey:true, deltaY});
      await page.waitForTimeout(240);
      await check();
      return (await grid()).cols;
    };
    const before = end.cols;
    const zoomed = await wheel(-100);
    assert.ok(zoomed <= before);
    assert.ok(await wheel(-100) < before);
    await wheel(100);
    assert.equal(await wheel(100), before, "连续缩放应能还原列数");
    // A prompt first painted in a narrow split can have hard breaks
    // interleaved with xterm's own wraps.
    await resizePane(250);
    await page.keyboard.press("Enter");
    await page.waitForTimeout(200);
    const transcript = () => page.evaluate(() => {
      const b = document.querySelector(".term-host")._opennexTerm.buffer.active;
      return Array.from({length:b.baseY + b.cursorY + 1}, (_, i) => b.getLine(i).translateToString(true)).join("");
    });
    const narrowText = await transcript();
    assert.ok(narrowText.endsWith(prompt));
    for (const width of [310,400,200,360,220,0]) {
      await resizePane(width);
      await check();
      assert.equal(await transcript(), narrowText, JSON.stringify(await grid()));
    }
    await page.evaluate(async () => {
      const { ReadlineRedraw } = await import("/src/terminal/readline.ts");
      const enc = new TextEncoder();
      const header = "\r\x1b[K\x1b[A\x1b]0;标题\x07\x1b[32m";
      const prompt = "长路径$ test";
      const frame = header + "长路径\r\n\r$ test\x1b[0m";
      const run = (input, expected, type = "normal", typed = "") => {
        const bytes = enc.encode(input);
        for (let split = 1; split < bytes.length; split++) {
          const output = [];
          const redraw = new ReadlineRedraw({
            rows: 20,
            modes: { bracketedPasteMode:true },
            registerMarker:()=>({line:0,dispose(){}}),
            buffer: {active:{type, baseY:0, cursorY:0, getLine:i=>i===0?{translateToString:()=>prompt}:undefined}},
            write: part => output.push(...part),
          });
          redraw.beforeResize();
          redraw.onInput(typed);
          redraw.write(bytes.slice(0,split));
          redraw.write(bytes.slice(split));
          redraw.flush();
          if (new TextDecoder().decode(new Uint8Array(output)) !== expected) throw Error("重画断点 "+split);
        }
      };
      run(frame, header.replace("\x1b[A","") + prompt + "\x1b[0m");
      run("a" + frame + "a", header.replace("\x1b[A","") + prompt + "\x1b[0ma");
      run("a \r" + frame + "a", header.replace("\x1b[A","") + prompt + "\x1b[0ma");
      run("a \rb" + frame + "abc", header.replace("\x1b[A","") + prompt + "\x1b[0mabc", "normal", "c");
      run("a" + frame + "b", "a" + frame + "b");
      run(frame + "b", header.replace("\x1b[A","") + prompt + "\x1b[0mb", "normal", "b");
      run(frame + "b", frame + "b", "normal", "c");
      run(frame, frame, "alternate");
      run(header+"不同\r\n\r输出", header+"不同\r\n\r输出");
      run("正常输出\r\n\r第二行", "正常输出\r\n\r第二行");
    });
    // Real Bash, GNU ls and ANSI output. Only the native filesystem IPC is stubbed.
    await page.evaluate(() => {
      const api = window.__TAURI_INTERNALS__, old = api.invoke;
      api.invoke = async (cmd, args) => {
        if (cmd === "terminal_listing" && args.directory === "demo") {
          return {directory:"/demo", entries:[["src",true],["Makefile",false],["hello world.py",false]]};
        }
        return old(cmd,args);
      };
    });
    await page.keyboard.type("mkdir -p demo/src && touch demo/Makefile 'demo/hello world.py'");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => window.grid().lines.join("").includes("demo/Makefile"));
    await check();
    await page.keyboard.type("ls --color=always demo");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.querySelectorAll(".terminal-list-icons svg").length === 3, null, {timeout:4000})
      .catch(async e => {throw new Error(e.message + JSON.stringify(await grid()));});
    await check();
    await page.keyboard.type("ls -l demo");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.querySelectorAll(".terminal-list-icons svg").length === 6, null, {timeout:4000})
      .catch(async e => {throw new Error(e.message + JSON.stringify(await grid()));});
    await check();
    assert.deepEqual(errors, []);
    console.log(engine.name(), dpr, "PASS 全屏切换、长提示符、光标编辑、窗口缩放、中英文、PTY 尺寸");
  } finally {
    shell?.stdin.end();
    await browser.close();
  }
}
