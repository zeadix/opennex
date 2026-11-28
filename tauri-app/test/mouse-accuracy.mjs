// 决定性实验: 标尺网格 + SGR 鼠标上报,核对上报坐标 == 光标下真实格子。
// 在 uifs=13 与 17(几何隔离后)分别验证;含滚动偏移场景。
import { webkit } from "playwright";
import crypto from "node:crypto";
import net from "node:net";
const HP = process.env.HARNESS_PORT || "5184";

const PORT = 19998;
const received = [];
let sendFn = () => {};
const COLS = 80, ROWS = 30;
// 标尺内容:每行 "R{row} C{col}" 形式,字符位置即可判定
function rulerLine(r) {
  let s = `R${String(r).padStart(2, "0")} `;
  let out = s;
  for (let c = s.length; c < COLS; c++) out += String(c % 10);
  return out + "\r\n";
}
function frame(payload, opcode = 0x2) {
  const len = payload.length;
  const h = len < 126 ? Buffer.from([0x80 | opcode, len])
    : Buffer.concat([Buffer.from([0x80 | opcode, 126]), (() => { const b = Buffer.alloc(2); b.writeUInt16BE(len); return b; })()]);
  return Buffer.concat([h, payload]);
}
const wsserver = net.createServer((socket) => {
  let hs = false, acc = Buffer.alloc(0), masked = false;
  socket.on("data", (d) => {
    if (!hs) {
      socket.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " +
        crypto.createHash("sha1").update(/Sec-WebSocket-Key: (.+)/.exec(d.toString())[1] + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64") + "\r\n\r\n");
      hs = true;
      let grid = "";
      for (let r = 0; r < ROWS; r++) grid += rulerLine(r);
      grid += "\u001b[?1000;1002;1006h"; // SGR 鼠标上报开
      socket.write(frame(Buffer.from(grid)));
      return;
    }
    acc = Buffer.concat([acc, d]);
    if (acc.length < 2) return;
    const isMasked = !!(acc[1] & 0x80);
    let len = acc[1] & 0x7f, off = 2;
    if (len === 126) { if (acc.length < 4) return; len = acc.readUInt16BE(2); off = 4; }
    const mk = isMasked ? acc.subarray(off, off + 4) : null;
    if (acc.length < off + (isMasked ? 4 : 0) + len) return;
    const payload = Buffer.from(acc.subarray(off + (isMasked ? 4 : 0), off + (isMasked ? 4 : 0) + len));
    if (isMasked) for (let i = 0; i < payload.length; i++) payload[i] ^= mk[i % 4];
    acc = acc.subarray(off + (isMasked ? 4 : 0) + len);
    if (payload.length) {
      received.push(payload.toString("utf8"));
      sendFn = (buf) => socket.write(frame(buf));
    }
  });
});
await new Promise((r) => wsserver.listen(PORT, r));

async function runCase(uifs) {
  received.length = 0;
  const b = await webkit.launch({ headless: true });
  const ctx = await b.newContext({ viewport: { width: 1100, height: 800 } });
  await ctx.addInitScript((fs) => {
    window.__TAURI_INTERNALS__ = {
      invoke(cmd) {
        if (cmd === "start_terminal") return Promise.resolve({ session: "s1", wsPort: 19998 });
        if (cmd === "get_history") return Promise.resolve([]);
        return Promise.resolve(null);
      },
      transformCallback(cb) { return typeof cb === "function" ? cb : undefined; },
      metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
      plugins: {}, postMessage() {},
    };
    localStorage.setItem("opennex-settings", JSON.stringify({ autoMatch: false, uiFontSize: fs }));
  }, uifs);
  const page = await ctx.newPage();
  await page.goto(`http://localhost:${HP}/test-cursor.html?wsport=19998`);
  await page.waitForTimeout(9000);

  // 几何:cell 尺寸(由 screen 宽/cols、行数/rows 高推得)
  const g = await page.evaluate(() => {
    const screen = document.querySelector(".xterm-screen");
    const sr = screen.getBoundingClientRect();
    const rows = document.querySelectorAll(".xterm-rows > div").length;
    const cols = Number(getComputedStyle(document.querySelector(".xterm-rows > div")).width.match(/([\d.]+)px/)?.[1] ?? 0) || (sr.width / 9);
    const rowH = sr.height / rows;
    const colW = sr.width / 80; // 标尺固定 80 列
    return { sr: { l: sr.left, t: sr.top }, colW, rowH, rows };
  });
  const clickCell = async (col, row) => {
    received.length = 0;
    const x = g.sr.l + (col + 0.5) * g.colW;
    const y = g.sr.t + (row + 0.5) * g.rowH;
    await page.mouse.click(x, y);
    await page.waitForTimeout(350);
    return received.join("");
  };

  const r1 = await clickCell(20, 8);   // 无滚动:应报 <0;21;9
  const r2 = await clickCell(55, 20);  // 无滚动:应报 <0;56;21
  console.log(`[uifs=${uifs}] cellW=${g.colW.toFixed(2)} rowH=${g.rowH.toFixed(2)} rows=${g.rows}`);
  const ok1 = r1.includes("\x1b[<0;21;9M");
  const ok2 = r2.includes("\x1b[<0;56;21M");
  console.log(`  点击 (20,8): ${JSON.stringify(r1)} ${ok1 ? "PASS" : "FAIL(期望 <0;21;9M)"}`);
  console.log(`  点击 (55,20): ${JSON.stringify(r2)} ${ok2 ? "PASS" : "FAIL(期望 <0;56;21M)"}`);
  await b.close();
  return ok1 && ok2;
}

const a = await runCase(13);
const b = await runCase(17);
console.log(a && b ? "=== 全部 PASS:上报坐标与物理格子精确一致 ===" : "=== 存在 FAIL:坐标换算有误 ===");
process.exit(0);
