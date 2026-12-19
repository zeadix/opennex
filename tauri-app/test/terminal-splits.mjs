// Three independent Linux PTYs with the colour escapes used by Ubuntu's Bash.
// The same long prompt can fail in one pane and work one column away.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chromium, webkit } from "playwright";

const base = "http://localhost:" + (process.env.HARNESS_PORT || 5185);
const user = "user0000000@test-Victus-by-HP-Gaming-Laptop-16-r0xxx";
const dirs = ["~/proj/my/opendonkey/open_donkey", "~/proj/my/mvditor", "~/proj/my/opennex/opennex/tauri-app"];
for (const [engine, dpr] of [
  [chromium, 1.25],
  [webkit, 1],
]) {
  const browser = await engine.launch();
  const children = [],
    sizes = [[], [], []];
  try {
    const page = await browser.newPage({ viewport: { width: 1100, height: 660 }, deviceScaleFactor: dpr });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.addInitScript(() => {
      const set = (key, v) => localStorage.setItem("opennex-" + key, JSON.stringify(v));
      set("hints-v1", 1);
      set("settings", { autoMatch: false, fontSize: 14, useThemeFont: false });
      const panes = [1, 2, 3].map((slot) => ({
        type: "tabset",
        weight: 1,
        selected: 0,
        children: [
          { type: "tab", component: "termpane", name: "bash", id: "term-" + slot, config: { slot } },
        ],
      }));
      set("workspaces", [
        { id: 1, name: "Test", termJson: { global: {}, layout: { type: "row", children: panes } } },
      ]);
      window.grid = (slot) => {
        const el = document.querySelector('[data-term-slot="' + slot + '"]');
        const t = el?._opennexTerm;
        if (!t) return;
        const b = t.buffer.active;
        const lines = Array.from({ length: b.length }, (_, i) => b.getLine(i).translateToString(true));
        while (lines.length > b.baseY + b.cursorY + 1 && lines.at(-1) === "") lines.pop();
        return { cols: t.cols, rows: t.rows, x: b.cursorX, y: b.baseY + b.cursorY, lines };
      };
    });
    await page.routeWebSocket("**/ws?session=*", (sock) => {
      const slot = Number(new URL(sock.url()).searchParams.get("session"));
      const path = dirs[slot - 1];
      const ps1 = String.raw`\[\e]0;test: ${path}\a\]\[\e[01;32m\]${user}\[\e[00m\]:\[\e[01;34m\]${path}\[\e[00m\]$ `;
      let shell;
      sock.onMessage((data) => {
        if (typeof data === "string") sizes[slot - 1].push(JSON.parse(data));
        if (!shell) {
          sock.send(JSON.stringify({ type: "ptyState", alt: false, fgShell: true, atPrompt: true }));
          shell = spawn("python3", ["test/lib/bash-pty.py", data, ps1, "--prompt-hook"]);
          children.push(shell);
          shell.stderr.pipe(process.stderr);
          // Queue delivery for one pane to expose races with the next resize.
          shell.stdout.on("data", (bytes) => setTimeout(() => sock.send(bytes), slot === 2 ? 24 : 0));
          sock.onClose(() => shell.stdin.end());
        } else
          shell.stdin.write(
            (typeof data === "string" ? data : JSON.stringify({ data: data.toString("base64") })) + "\n",
          );
      });
    });
    await page.goto(base + "/test-tui.html");
    const host = (slot) => page.locator('[data-term-slot="' + slot + '"]');
    const get = (slot) => page.evaluate((s) => window.grid(s), slot);
    const check = async (slot, input, caret = input.length) => {
      const prefix = user + ":" + dirs[slot - 1];
      const line = "$ " + input;
      const cursor = 2 + caret;
      // The bytes and caret can already match between resize() and the
      // delayed SIGWINCH response. Wait for the physical breaks too.
      await page
        .waitForFunction(
          ({ slot, prefix, line, cursor }) => {
            const g = window.grid(slot);
            if (!g || g.x % g.cols !== cursor % g.cols) return false;
            const wrap = (str) => str.match(new RegExp(".{1," + g.cols + "}", "g"));
            const expected = [...wrap(prefix), ...wrap(line)];
            if (g.y === expected.length && g.x === 0) expected.push("");
            return g.lines.join("\n") === expected.join("\n");
          },
          { slot, prefix, line, cursor },
          { timeout: 1800 },
        )
        .catch(async (e) => {
          throw Error(
            engine.name() + " pane " + slot + " " + e.message + " " + JSON.stringify(await get(slot)),
          );
        });
      const g = await get(slot);
      assert.equal(g.y, Math.ceil(prefix.length / g.cols) + Math.floor((cursor - Number(g.x === g.cols)) / g.cols));
      assert.deepEqual(sizes[slot - 1].at(-1), { type: "resize", cols: g.cols, rows: g.rows });
    };
    const inputs = ["123123", "python3 run.py dev", "312"];
    await page.waitForFunction(() => [1, 2, 3].every((s) => window.grid(s)?.lines.join("").endsWith("$ ")));
    console.log(
      engine.name(),
      "initial grids",
      sizes.map((a) => a.at(-1)),
    );
    for (const slot of [1, 2, 3]) {
      await host(slot).locator(".xterm-screen").click();
      await page.keyboard.type(inputs[slot - 1], { delay: 18 });
      await check(slot, inputs[slot - 1]);
    }
    if (process.env.SHOTS)
      await page.locator(".term-dock").screenshot({ path: process.env.SHOTS + "/split-" + engine.name() + ".png" });
    const split = page.locator(".term-dock .flexlayout__splitter").first();
    const box = await split.boundingBox();
    const x = box.x + box.width / 2,
      y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    for (const dx of [112, -64, 85, -35]) await page.mouse.move(x + dx, y, { steps: 9 });
    await page.mouse.up();
    await page.waitForTimeout(200);
    for (const slot of [1, 2, 3]) await check(slot, inputs[slot - 1]);
    assert.ok(
      sizes[0].length > 3 && sizes[1].length > 3,
      "no live resize " + JSON.stringify(sizes.map((a) => a.length)),
    );
    await host(2).locator(".xterm-screen").click();
    inputs[1] += " abcdefghijklmnopqrstuvwxyz0123456789";
    await page.keyboard.type(inputs[1].slice("python3 run.py dev".length));
    await check(2, inputs[1]);
    await page.keyboard.press("ArrowLeft");
    for (const [width, height] of [
      [1370, 525],
      [895, 480],
      [980, 400],
      [1210, 620],
      [1080, 540],
    ]) {
      await page.setViewportSize({ width, height });
      await page.waitForTimeout(130);
      for (const slot of [1, 2, 3])
        await check(slot, inputs[slot - 1], inputs[slot - 1].length - Number(slot === 2));
    }
    await page.keyboard.type("X");
    await page.keyboard.press("End");
    inputs[1] = inputs[1].slice(0, -1) + "X9";
    await check(2, inputs[1]);
    await page.keyboard.press("Home");
    await check(2, inputs[1], 0);
    for (const width of [970, 1420, 842, 908, 1250, 1100]) {
      await page.setViewportSize({ width, height: 480 });
      await page.waitForTimeout(90);
      await check(2, inputs[1], 0);
    }
    const burst = async (type = false) => {
      for (const width of [790, 898, 1150, 1420, 1090, 970, 1050, 870, 1310, 790, 1130]) {
        await page.setViewportSize({ width, height: 330 + (width % 210) });
        if (type) {
          await page.keyboard.type("a");
          inputs[1] += "a";
        }
        await page.waitForTimeout(18);
      }
      await page.waitForTimeout(250);
    };
    await burst();
    await check(2, inputs[1], 0);
    await page.keyboard.type("Z");
    inputs[1] = "Z" + inputs[1];
    await page.keyboard.press("End");
    await check(2, inputs[1]);
    await burst(true);
    for (const slot of [1, 2, 3]) await check(slot, inputs[slot - 1]);
    await page.keyboard.press("Control+c");
    await page.waitForTimeout(150);
    await page.keyboard.type("stty size");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(200);
    const size = await get(2);
    assert.ok(size.lines.includes(size.rows + " " + size.cols), JSON.stringify(size));
    await page.keyboard.insertText("中文测试 abc");
    await page.waitForTimeout(160);
    const before = (await get(2)).lines.join("");
    assert.ok(before.endsWith("$ 中文测试 abc"));
    await burst();
    const after = await get(2);
    assert.equal(after.lines.join(""), before, JSON.stringify(after));
    assert.equal(after.x, 14);
    const scrollback = before.slice(0, -"$ 中文测试 abc".length);
    // A wide glyph can leave a one-cell gap at an odd right margin.
    // With the caret on the first of three rows, widening the terminal
    // must erase the entire old suffix, including the intermediate row.
    await page.keyboard.press("Control+u");
    const wide = "中文测试".repeat(9) + " abc";
    await page.keyboard.insertText(wide);
    await page.keyboard.press("Home");
    for (const width of [795, 860, 1200, 1030, 935, 810, 1180, 880]) {
      await page.setViewportSize({ width, height: 420 });
      await page.waitForTimeout(160);
      const g = await get(2);
      assert.equal(g.lines.slice(0, g.y).join(""), scrollback, JSON.stringify(g));
      const content = g.lines.slice(g.y).join("\n").replace(/ ?\n(?=[中文测试])/g, "").replaceAll("\n", "");
      assert.equal(content, "$ " + wide, JSON.stringify(g));
      assert.equal(g.x, 2, JSON.stringify(g));
    }
    assert.deepEqual(errors, []);
    console.log(
      engine.name(),
      "PASS three split PTYs",
      sizes.map((a) => a.length),
    );
  } finally {
    for (const shell of children) shell.stdin.end();
    await browser.close();
  }
}
