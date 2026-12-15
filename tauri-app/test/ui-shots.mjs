// 界面截图巡检:把应用的各个表面(主窗口、补全面板、指令面板、各级菜单、
// 搜索、设置各页、AI/监控/历史/收藏/SSH 面板、锁定、右键菜单……)截成 PNG,
// 供界面评审与改动前后对比。输出目录 /tmp/opennex-ui-shots/。
//
// 用法:node test/ui-shots.mjs   (需 vite 在 :5184;HARNESS_PORT 可改)
import fs from "node:fs";
import { webkit } from "playwright";
import { startFakePtyServer } from "./lib/fake-pty-server.mjs";

const HP = process.env.HARNESS_PORT || "5184";
const PORT = 19996;
const OUT = process.env.SHOT_DIR || "/tmp/opennex-ui-shots";
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
const srv = await startFakePtyServer({ port: PORT, seed: true });
const browser = await webkit.launch({ headless: true });
const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
const errors = [];
let step = "load";
page.on("pageerror", (e) => { errors.push(`[${step}] ${String(e).slice(0, 300)}`); console.log("PAGEERROR", `[${step}]`, String(e).slice(0, 300)); });

let n = 0;
const shot = async (name) => {
  step = name;
  n += 1;
  const file = `${OUT}/${String(n).padStart(2, "0")}-${name}.png`;
  await page.screenshot({ path: file });
  console.log("shot", file);
};
const wait = (ms) => page.waitForTimeout(ms);
// 顶栏根元素带 z-[8000];按钮文本 = 菜单名(带下拉的还含一个图标,文本相同)
const topBtn = (label) =>
  page.locator("div.z-\\[8000\\] > div > button, div.z-\\[8000\\] > button").filter({ hasText: new RegExp(`^${label}$`) }).first();
const term = () => page.locator('[data-term-slot] >> visible=true').first();
const focusTerm = async () => { await term().click({ position: { x: 500, y: 300 } }); await wait(150); };
/** 打开顶栏菜单并点第 idx 项(不关菜单可先截图)。 */
const menu = async (label, idx) => {
  if (!["主题","语言"].includes(label)) await page.locator(".brand-menu").click();
  await topBtn(label).click();
  await wait(350);
  if (idx === undefined) return;
  await page.locator(".work-dropdown > div").nth(idx).click();
  await wait(700);
};
const escAll = async () => { await page.keyboard.press("Escape"); await wait(200); };

/** 重新加载 = 回到干净状态(浮窗、菜单、面板都是 React 状态,重载即清;
 *  工作空间布局在 localStorage,照常恢复)。 */
// 主面板布局(哪些面板开着)会持久化,且应用卸载时会再写回一次——所以在
// 应用脚本执行「之前」清掉它,保证每次加载都从默认布局开始。
const resetLayout = () => {
  try {
    localStorage.removeItem("opennex-main-layout");
    localStorage.removeItem("opennex-shell-state");
    localStorage.removeItem("opennex-shell-migrated");
  } catch { /* ignore */ }
};
await page.addInitScript(resetLayout);
const fresh = async () => {
  await page.goto(`http://localhost:${HP}/test-tui.html?wsport=${PORT}`, { waitUntil: "load" });
  await wait(5500);
};
/** 关掉所有打开的浮窗(浮窗只响应标题栏的「关闭」按钮,不吃 Esc)。 */
const closeWindows = async () => {
  for (let i = 0; i < 8; i++) {
    const x = page.locator('button[title="关闭"] >> visible=true').first();
    if (!(await x.count())) break;
    await x.click().catch(() => {});
    await wait(250);
  }
};

// ── A. 主窗口与输入相关的浮层 ──
await fresh();
await shot("main-1280");
await focusTerm();
await page.keyboard.type("git st");
await wait(500);
await shot("suggest-panel");
await escAll();
await page.keyboard.press("Control+u");
await wait(250);

await page.keyboard.press("Alt"); await wait(600);
await shot("history-palette");
await page.locator('[data-testid="history-palette"] input').first().click();
await page.keyboard.type("do"); await wait(300);
await shot("history-palette-search");
await escAll(); await wait(250);

await page.locator('button[title="新建终端"]').first().click(); await wait(500);
await shot("new-terminal-menu");
await page.keyboard.press("Escape"); await wait(200);

await focusTerm();
await page.keyboard.press("Control+Shift+f"); await wait(500);
await page.locator("input:visible").first().type("mod");
await wait(400);
await shot("search-bar"); await escAll();

await page.keyboard.press("Control+Shift+p"); await wait(500);
await shot("command-palette");
await page.keyboard.type("theme"); await wait(300);
await shot("command-palette-search");
await escAll(); await wait(250);

await page.mouse.click(640, 360, { button: "right" }); await wait(400);
await shot("ctx-terminal"); await escAll();
await page.locator(".term-dock .flexlayout__tab_button").first().click({ button: "right" }); await wait(400);
await shot("ctx-terminal-tab"); await escAll();
await page.locator("text=默认工作空间").first().click({ button: "right" }); await wait(400);
await shot("ctx-workspace"); await escAll();

// ── B. 顶栏菜单 ──
// 顶栏在下拉打开期间「悬停即切换」,而 Esc 关不掉它(只有点击外部才关):
// 所以每个菜单都从「菜单全关 + 鼠标不在顶栏上」开始,截完用点击外部关闭。
for (const label of ["工作空间", "视图", "主题", "语言", "帮助"]) {
  await page.mouse.click(900, 600);            // 点击终端 = 关掉任何打开的菜单
  await page.mouse.move(1100, 500);            // 鼠标离开顶栏
  await wait(200);
  if (!["主题","语言"].includes(label)) await page.locator(".brand-menu").click();
  await topBtn(label).click(); await wait(500);
  await shot(`menu-${label}`);
  await page.mouse.click(900, 600); await wait(200);
}

// ── C. 视图菜单里的各面板(每个从干净状态开始,避免布局互相干扰) ──
const PANELS = [["快捷设置", 0], ["系统资源", 3], ["AI 助手", 4], ["历史指令", 5], ["指令收藏夹", 6], ["SSH 配置", 7]];
for (const [label, idx] of PANELS) {
  await fresh();
  await menu("视图", idx);
  await shot(`panel-${label}`);
}

// ── D. 设置窗口各分类 ──
await fresh();
await topBtn("设置").click(); await wait(1200);
for (const [i, cat] of ["通用", "外观", "快捷键", "锁定", "关于"].entries()) {
  if (i > 0) { await page.locator(".nav-item", { hasText: cat }).first().click(); await wait(500); }
  await shot(`settings-${cat}`);
}
await page.keyboard.press("Escape"); await wait(300);
const leftWins = await page.locator('button[title="关闭"] >> visible=true').count();
console.log("按 Esc 后设置窗口已关闭:", leftWins === 0);
if (leftWins > 0) await closeWindows();

// ── E. 帮助下的三个页面 + 远程控制 ──
for (const [idx, name] of [[0, "tutorial"], [1, "update"], [2, "about"]]) {
  await fresh();
  await menu("帮助", idx); await wait(900); await shot(`page-${name}`);
}
await fresh();
await topBtn("远程控制").click(); await wait(1000); await shot("page-remote");
await closeWindows();

// ── F. 多终端标签 / 锁定 / 窄窗口 / 浅色主题 ──
await fresh();
await focusTerm();
await page.keyboard.press("Control+Shift+n"); await wait(900);
await page.keyboard.press("Control+Shift+n"); await wait(900);
await shot("tabs-three");
await page.setViewportSize({ width: 900, height: 620 }); await wait(900);
await shot("narrow-900");
await page.setViewportSize({ width: 1280, height: 800 }); await wait(600);

// ── G. 锁定(会持久化锁定状态,用完即弃的上下文) ──
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const p2 = await ctx.newPage();
  await p2.addInitScript(resetLayout);
  await p2.goto(`http://localhost:${HP}/test-tui.html?wsport=${PORT}`, { waitUntil: "load" });
  await p2.waitForTimeout(5500);
  step = "lock-overlay";
  await p2.keyboard.press("Control+Shift+l"); await p2.waitForTimeout(800);
  n += 1;
  await p2.screenshot({ path: `${OUT}/${String(n).padStart(2, "0")}-lock-overlay.png` });
  console.log("shot", `${OUT}/${String(n).padStart(2, "0")}-lock-overlay.png`);
  await ctx.close();
}

// ── H. 浅色主题 ──
await fresh();
await topBtn("主题").click(); await wait(400);
const items = page.locator(".work-dropdown > div");
const names = await items.allTextContents();
console.log("主题列表:", JSON.stringify(names));
const lightIdx = names.findIndex((x) => /light|浅色|亮/i.test(x));
if (lightIdx >= 0) {
  await items.nth(lightIdx).click(); await wait(700); await shot("light-theme");
  await page.evaluate(() => localStorage.removeItem("opennex-theme")).catch(() => {});
}

console.log(errors.length ? `PAGE ERRORS:\n${errors.join("\n")}` : "no page errors");
console.log(`${n} shots → ${OUT}`);
await browser.close().catch(() => {});
srv.close().catch(() => {});
// 收尾不等待残留连接:结果已全部落盘,直接退出
setTimeout(() => process.exit(0), 1500).unref();

