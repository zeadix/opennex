// 回归测试:终端渲染(画布渲染器 + 铺满容器 + 中文恰为两格)
//
// 真实前端(test-tui.html 挂载整个 App)+ 按 cols/rows 画全屏 TUI 的假 PTY:
//   T1 画布渲染器生效(四层 canvas;没有 DOM 渲染器的逐行节点)
//   T2 网格贴着容器左上角铺开(无内边距)
//   T3 余量不足一格,且 PTY 收到的行列数与网格一致
//   T4 每层 canvas 的像素缓冲 = CSS 尺寸 × DPR(Chromium 在缩放模拟下会回
//      报 CSS 像素,靠守护纠正;否则终端只剩左上角放大四倍)
//   T5 余量延伸的两个 canvas 恰好覆盖余量区域
//   T6 内置的 CJK 回退字体已加载,汉字宽度恰为两格
//   T7 盒线像素级连续(自定义字形,不依赖系统字体)
//   T8 余量区域填的是最后一列/最后一行的底色
//   T9 调整窗口后以上全部重新成立,TUI 按新尺寸重画
//
// 用法:  node test/terminal-render.mjs                 (WebKit,DPR 1 与 2;需 vite 在 :5185)
//        ENGINE=chromium DPRS=1,1.25,1.5,2 node test/terminal-render.mjs
import net from "node:net";
import crypto from "node:crypto";
import { parseFrames } from "./lib/fake-pty-server.mjs";

const HP = process.env.HARNESS_PORT || 5185;
const PORT = process.env.RENDER_PORT || 19996;
const ENGINE = process.env.ENGINE || "webkit";
const DPRS = (process.env.DPRS || "1,2").split(",").map(Number);
const { [ENGINE]: Browser } = await import("playwright");

const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
function frame(opcode, payload) {
  const len = payload.length;
  let head;
  if (len < 126) head = Buffer.from([0x80 | opcode, len]);
  else if (len < 65536) {
    head = Buffer.alloc(4);
    head[0] = 0x80 | opcode;
    head[1] = 126;
    head.writeUInt16BE(len, 2);
  } else {
    head = Buffer.alloc(10);
    head[0] = 0x80 | opcode;
    head[1] = 127;
    head.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([head, payload]);
}

const BG = "\x1b[48;2;10;10;10m";
const FG = "\x1b[38;2;200;200;200m";
const R = "\x1b[0m";
const visible = (s) => s.replace(/\x1b\[[0-9;]*m/g, "");
const width = (s) => [...visible(s)].reduce((n, c) => n + (c.codePointAt(0) > 0x2e7f ? 2 : 1), 0);
const pad = (s, w) => s + " ".repeat(Math.max(0, w - width(s)));

/** 画一帧 cols×rows 的 TUI:外框 + 中文表格 + 块字符 + 最后一行反显状态栏。 */
function draw(cols, rows) {
  const out = ["\x1b[?1049h\x1b[H\x1b[2J\x1b[?25l" + BG + FG];
  const put = (y, text) => out.push(`\x1b[${y};1H${R}${BG}${FG}${text}`);
  for (let y = 1; y <= rows; y++) put(y, pad("", cols));
  const bar = "─".repeat(cols - 2);
  put(1, `┌${bar}┐`);
  for (let y = 2; y < rows; y++) put(y, `│${pad("", cols - 2)}│`);
  put(rows, `└${bar}┘`);
  const inner = cols - 6;
  const c1 = Math.floor(inner / 2) - 1;
  const c2 = inner - c1 - 3;
  const t = (y, s) => put(y, `│  ${pad(s, inner)}  │`);
  const line = (l, m, r) => `${l}${"─".repeat(c1)}${m}${"─".repeat(c2)}${r}`;
  if (rows >= 14) {
    t(2, line("┌", "┬", "┐"));
    t(3, `│${pad(" 项目", c1)}│${pad(" 内容 → ✓ •", c2)}│`);
    t(4, line("├", "┼", "┤"));
    t(5, `│${pad(" 提交", c1)}│${pad(" 5241342ba perf(playback): 并行化 seek 回填", c2)}│`);
    t(6, `│${pad(" 推送", c1)}│${pad("\x1b[38;2;255;165;0m 未推送（按你要求）", c2)}│`);
    t(7, line("└", "┴", "┘"));
    t(9, "  ▀█▄▀█▄ █▀▀ █▀█ █▀█   中文与 English 混排 ✓ → ← ↑ ↓");
    t(11, "W中W");
    t(12, "\x1b[1mW中W\x1b[22m");
    t(10, "  ┃ 每个字符都落在自己的格子里,右边的边框不能参差。");
  }
  put(rows, `${R}\x1b[7m\x1b[48;2;40;44;52m\x1b[38;2;200;200;200m${pad("  normal  opencode" + " ".repeat(Math.max(0, cols - 30)) + "ctx 81%  ", cols)}`);
  out.push(`\x1b[${rows};${Math.max(1, cols - 4)}H`);
  return out.join("");
}

const lastSize = { value: "" };
const server = net.createServer((socket) => {
  let acc = Buffer.alloc(0);
  let rest = Buffer.alloc(0);
  let handshaken = false;
  socket.on("data", (d) => {
    acc = Buffer.concat([acc, d]);
    if (!handshaken) {
      const text = acc.toString("latin1");
      if (!text.includes("\r\n\r\n")) return;
      const key = /Sec-WebSocket-Key: (.+)/.exec(text)[1].trim();
      socket.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " +
        crypto.createHash("sha1").update(key + GUID).digest("base64") + "\r\n\r\n");
      handshaken = true;
      rest = acc.subarray(acc.indexOf("\r\n\r\n") + 4);
      socket.write(frame(0x1, Buffer.from(JSON.stringify({ type: "ptyState", alt: true, fgShell: false, atPrompt: false, fgName: "opencode" }))));
      return;
    }
    rest = Buffer.concat([rest, d]);
    const parsed = parseFrames(rest);
    rest = parsed.rest;
    for (const f of parsed.frames) {
      if (f.opcode !== 0x1) continue;
      try {
        const msg = JSON.parse(f.payload.toString("utf8"));
        if (msg && msg.type === "resize" && msg.cols > 10 && msg.rows > 5) {
          socket.write(frame(0x2, Buffer.from(draw(msg.cols, msg.rows), "utf8")));
          lastSize.value = `${msg.cols}x${msg.rows}`;
        }
      } catch {
        /* 非 JSON 控制帧:忽略 */
      }
    }
  });
  socket.on("error", () => {});
});
await new Promise((r) => server.listen(PORT, r));

const results = [];
const check = (name, ok, detail = "") => {
  results.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  — ${detail}` : ""}`);
};
const near = (a, b, tol) => Math.abs(a - b) <= tol;

const browser = await Browser.launch({ headless: true });
for (const dpr of DPRS) {
  const ctx = await browser.newContext({ viewport: { width: 1413, height: 757 }, deviceScaleFactor: dpr });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.addInitScript(() => { localStorage.setItem("opennex-hints-v1", "1"); });
  await page.goto(`http://localhost:${HP}/test-tui.html?wsport=${PORT}`, { waitUntil: "load" });
  await page.waitForTimeout(3500);

  /** 在页面里量一遍全部几何与像素事实。 */
  const probe = () => page.evaluate(() => {
    const host = document.querySelector("[data-term-slot]");
    const screen = host.querySelector(".xterm-screen");
    const hr = host.getBoundingClientRect();
    const sr = screen.getBoundingClientRect();
    const term = screen.closest("[data-term-slot]")?._opennexTerm;
    const layers = [...screen.querySelectorAll("canvas")];
    const [right, bottom] = [...host.children].filter((c) => c.tagName === "CANVAS" && !screen.contains(c));
    const rr = right.getBoundingClientRect();
    const br = bottom.getBoundingClientRect();
    const c = document.createElement("canvas").getContext("2d");
    const {fontSize, fontFamily, fontWeight, fontWeightBold, lineHeight} = term.options;
    const loaded = (family, weight) => [...document.fonts].some(f =>
      f.family.replace(/["']/g, "") === family && Number(f.weight) === weight && f.status === "loaded");
    // Chromium 将 14px 字体的 8.4 / 16.8 分别舍入到 8 / 17。用整数步进
    // 验证字体本身的比例，再检查实际字号下两种字重的网格和右侧字符。
    const gridAligned = [10, 11].every(row => {
      const line = term.buffer.active.getLine(row);
      return line.getCell(3).getChars() === "W" && !!line.getCell(3).isBold() === (row === 11)
        && line.getCell(4).getChars() === "中" && line.getCell(4).getWidth() === 2
        && line.getCell(6).getChars() === "W";
    });
    c.font = `${fontWeightBold} 100px ${fontFamily}`;
    const boldAligned = Math.abs(c.measureText("中").width - 2 * c.measureText("W").width) < 0.5;
    c.font = `${fontWeight} 100px ${fontFamily}`;
    const px = (canvas, x, y) => [...canvas.getContext("2d").getImageData(x, y, 1, 1).data];
    // 盒线连续性(文本层,设备像素):外框顶边中线上不应有一个背景色像素
    const text = layers.find((l) => l.classList.contains("xterm-text-layer"));
    const cw = text.width / term.cols;
    const chh = text.height / term.rows;
    const data = text.getContext("2d").getImageData(0, 0, text.width, text.height).data;
    const at = (x, y) => { const o = (y * text.width + x) * 4; return [data[o], data[o + 1], data[o + 2]]; };
    // 线宽是 1 个设备像素(DPR≥2 时更粗),格高为奇数时它落在中线上下的一行,
    // 每个取样位置看中线 ±1 行里有没有亮像素。
    let topGaps = 0, sideGaps = 0;
    const mid = Math.floor(chh / 2);
    for (let x = Math.round(cw * 2); x < Math.round(cw * (term.cols - 2)); x++) {
      if (!(at(x, mid - 1)[0] > 128 || at(x, mid)[0] > 128 || at(x, mid + 1)[0] > 128)) topGaps++;
    }
    const xm = Math.floor(cw / 2);
    for (let y = Math.round(chh * 2); y < Math.round(chh * (term.rows - 2)); y++) {
      if (!(at(xm - 1, y)[0] > 128 || at(xm, y)[0] > 128 || at(xm + 1, y)[0] > 128)) sideGaps++;
    }
    return {
      typography: [fontSize, fontWeight, fontWeightBold, lineHeight].join("/"),
      weightsLoaded: [300, 500].every(w => loaded("OpenNex CJK", w) && loaded("JetBrains Mono", w)),
      boldAligned, gridAligned,
      dpr: devicePixelRatio,
      host: { l: hr.left, t: hr.top, w: hr.width, h: hr.height },
      screen: { l: sr.left, t: sr.top, w: sr.width, h: sr.height },
      cols: term.cols, rows: term.rows,
      layers: layers.map((l) => `${l.className} ${l.width}x${l.height}`),
      domRows: document.querySelectorAll(".xterm-rows").length,
      right: { w: rr.width, h: rr.height, x: rr.left - hr.left, px: right.width ? px(right, right.width - 1, Math.round(right.height / 2)) : null },
      bottom: { w: br.width, h: br.height, y: br.top - hr.top, px: bottom.width ? px(bottom, Math.round(bottom.width / 2), bottom.height - 1) : null },
      cjkLoaded: [...document.fonts].some((f) => f.family.replace(/"/g, "") === "OpenNex CJK" && f.status === "loaded"),
      wW: c.measureText("W").width, wCjk: c.measureText("中").width,
      topGaps, sideGaps,
    };
  });
  const tag = `[${ENGINE} dpr${dpr}]`;
  const g = await probe();
  await new Promise((r) => setTimeout(r, 900));
  const cellW = g.screen.w / g.cols;
  const cellH = g.screen.h / g.rows;
  check(`${tag} T1 画布渲染器生效`, g.layers.length === 4 && g.layers[0].startsWith("xterm-text-layer") && g.domRows === 0, g.layers.length ? `${g.layers.length} 层,DOM 行节点 ${g.domRows}` : "没有 canvas");
  check(`${tag} T2 网格贴着容器左上角(无内边距)`, near(g.screen.l, g.host.l, 0.5) && near(g.screen.t, g.host.t, 0.5), `screen (${g.screen.l},${g.screen.t}) host (${g.host.l},${g.host.t})`);
  const leftW = g.host.w - g.screen.w, leftH = g.host.h - g.screen.h;
  check(`${tag} T3 余量不足一格`, leftW >= 0 && leftW < cellW && leftH >= 0 && leftH < cellH, `右侧 ${leftW.toFixed(1)}px / 格宽 ${cellW.toFixed(2)},下方 ${leftH.toFixed(1)}px / 行高 ${cellH.toFixed(2)}`);
  await page.waitForTimeout(400);
  check(`${tag} T3b PTY 收到的行列数与网格一致`, lastSize.value === `${g.cols}x${g.rows}`, `网格 ${g.cols}x${g.rows},PTY ${lastSize.value}`);
  const badLayer = g.layers.filter((l) => { const m = / (\d+)x(\d+)$/.exec(l); return !m || Math.abs(Number(m[1]) - g.screen.w * dpr) > 2 * dpr || Math.abs(Number(m[2]) - g.screen.h * dpr) > 2 * dpr; });
  check(`${tag} T4 各层像素缓冲 = CSS 尺寸 × DPR`, g.layers.length === 4 && badLayer.length === 0, badLayer.length ? `异常: ${badLayer.join("; ")}` : g.layers[0].split(" ")[1]);
  check(`${tag} T5 余量延伸区域尺寸正确`, near(g.right.w, leftW, 1) && near(g.right.h, g.host.h, 1) && near(g.bottom.h, leftH, 1) && near(g.bottom.w, g.host.w, 1) && near(g.right.x, g.screen.w, 1), `右 ${g.right.w.toFixed(1)}×${g.right.h.toFixed(1)},下 ${g.bottom.w.toFixed(1)}×${g.bottom.h.toFixed(1)}`);
  check(`${tag} T6a 默认字体字号、字重和行高`, g.typography === "14/300/500/1.3" && g.weightsLoaded && g.boldAligned && g.gridAligned,
    `${g.typography} loaded=${g.weightsLoaded} boldAligned=${g.boldAligned} grid=${g.gridAligned}`);
  check(`${tag} T6 内置 CJK 字体已加载且汉字恰为两格`, g.cjkLoaded && near(g.wCjk, g.wW * 2, 0.5), `"中"=${g.wCjk.toFixed(2)}px,"W"=${g.wW.toFixed(2)}px,loaded=${g.cjkLoaded}`);
  check(`${tag} T7 盒线像素级连续`, g.topGaps === 0 && g.sideGaps === 0, `顶边断点 ${g.topGaps},左边断点 ${g.sideGaps}`);
  const isFrameBg = (p) => p && near(p[0], 10, 2) && near(p[1], 10, 2) && near(p[2], 10, 2);
  const isBar = (p) => p && p[0] > 180 && p[1] > 180 && p[2] > 180;
  check(`${tag} T8 余量填的是最后一列/最后一行的底色`, (g.right.w < 1 || isFrameBg(g.right.px)) && (g.bottom.h < 1 || isBar(g.bottom.px)), `右条取样 ${JSON.stringify(g.right.px)},下条取样 ${JSON.stringify(g.bottom.px)}`);

  // 调整窗口:不是格宽整数倍的新尺寸
  await page.setViewportSize({ width: 1381, height: 701 });
  await page.waitForTimeout(2500);
  const g2 = await probe();
  await page.waitForTimeout(900);
  const cw2 = g2.screen.w / g2.cols, ch2 = g2.screen.h / g2.rows;
  const lw2 = g2.host.w - g2.screen.w, lh2 = g2.host.h - g2.screen.h;
  const bad2 = g2.layers.filter((l) => { const m = / (\d+)x(\d+)$/.exec(l); return !m || Math.abs(Number(m[1]) - g2.screen.w * dpr) > 2 * dpr || Math.abs(Number(m[2]) - g2.screen.h * dpr) > 2 * dpr; });
  check(`${tag} T9 调整窗口后网格重新铺满、TUI 按新尺寸重画`,
    near(g2.screen.l, g2.host.l, 0.5) && near(g2.screen.t, g2.host.t, 0.5) && lw2 >= 0 && lw2 < cw2 && lh2 >= 0 && lh2 < ch2 &&
    bad2.length === 0 && g2.topGaps === 0 && g2.sideGaps === 0 && lastSize.value === `${g2.cols}x${g2.rows}` &&
    near(g2.right.w, lw2, 1) && near(g2.bottom.h, lh2, 1),
    `${g.cols}x${g.rows} → ${g2.cols}x${g2.rows}(PTY ${lastSize.value}),余量 ${lw2.toFixed(1)}×${lh2.toFixed(1)}px,断点 ${g2.topGaps}/${g2.sideGaps}`);
  check(`${tag} T10 无页面异常`, errors.length === 0, errors.join(" | ").slice(0, 200));
  await ctx.close();
}
await browser.close();
server.close();
const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} 通过`);
process.exit(passed === results.length ? 0 : 1);
