// 实测: 拖选自动复制 —— 首点在内容下方空白处,拖到文字行,应产生选区
// (修复前 xterm 从未收到 mousedown,选区层恒空)。
import { webkit } from "playwright";
const HP = process.env.HARNESS_PORT || "5184";
const b = await webkit.launch({ headless: true });
const ctx = await b.newContext({ viewport: { width: 1100, height: 800 } });
await ctx.addInitScript(() => {
  window.__TAURI_INTERNALS__ = {
    invoke(cmd) {
      if (cmd === "start_terminal") return Promise.resolve({ session: "s1", wsPort: 19999 });
      if (cmd === "get_history") return Promise.resolve([]);
      if (cmd === "list_shells") return Promise.resolve(["bash"]);
      return Promise.resolve(null);
    },
    transformCallback(cb) { return typeof cb === "function" ? cb : undefined; },
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
    plugins: {}, postMessage() {},
  };
  localStorage.setItem("opennex-settings", JSON.stringify({ autoMatch: false, copyOnSelect: true }));
});
const page = await ctx.newPage();
let toasts = 0;
page.on("console", () => {});
await page.goto(`http://localhost:${HP}/test-cursor.html`);
await page.waitForTimeout(9000);

// 几何:终端内容(最后一行)与下方空白
const g = await page.evaluate(() => {
  const screen = document.querySelector(".xterm-screen");
  const sr = screen.getBoundingClientRect();
  // 画布渲染器下 DOM 里没有逐行节点:缓冲区文本与行列数从 pane 的调试句柄读。
  const term = screen.closest("[data-term-slot]")?._opennexTerm;
  if (!term) throw new Error("no _opennexTerm handle on the pane");
  const buf = term.buffer.active;
  const rowH = sr.height / term.rows;
  let last = -1;
  for (let y = 0; y < term.rows; y++) {
    const line = buf.getLine(buf.viewportY + y);
    if (line && line.translateToString().trim()) last = y;
  }
  return {
    sr: { l: sr.left, t: sr.top, r: sr.right, b: sr.bottom },
    lastTextBottom: last >= 0 ? sr.top + (last + 1) * rowH : 0,
    rowCount: term.rows,
  };
});
console.log("geometry:", JSON.stringify(g));

// 首点:最后一行文字下方 60px 的空白(确保在 screen 外/宿主空白区)
const startY = Math.min(g.sr.b - 8, g.lastTextBottom + 60);
const startX = g.sr.l + 60;
// 拖到上面的文字行
await page.mouse.move(startX, startY);
await page.mouse.down();
await page.mouse.move(g.sr.l + 300, g.lastTextBottom - 25, { steps: 10 });
await page.mouse.up();
await page.waitForTimeout(400);

// 选区由 xterm 的选择模型持有(画布渲染器把它画在 canvas 上,DOM 里没有
// 选区节点),直接问终端。
const sel = await page.evaluate(() => {
  const term = document.querySelector("[data-term-slot]")?._opennexTerm;
  const text = term.getSelection() || "";
  return { has: term.hasSelection(), len: text.length, text: text.slice(0, 60) };
});
console.log("blank-start drag selection:", JSON.stringify(sel));
console.log(sel.has && sel.len > 0 ? `PASS: 选区已产生(${sel.len} 个字符)` : "FAIL: 无选区");
await page.screenshot({ path: "/tmp/blank-drag.png" });
await b.close();
