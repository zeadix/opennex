// 回归测试:视图面板的主 dock(可拖拽 / 分屏 / 调宽 / 持久化)+ 各面板能正常打开
//
// 真实前端(test-tui.html 挂载整个 App)+ 假 Tauri IPC + 假 PTY:
//   V1  初始只有工作区:没有工具面板,主 dock 不显示标签条,终端区占满
//   V2  视图菜单里 6 个面板逐个打开:面板可见、标签出现、菜单全部勾选
//   V3  藏在标签组背后的面板停止轮询(系统资源),切回来后恢复
//   V4  标签上的 × 关掉面板
//   V5  拖拽事件:把面板标签拖到终端区下缘 → 上下分屏;布局写进本地存储
//   V6  拖分隔条调宽
//   V7  刷新后布局原样恢复
//   V8  「工作区」开关收起全部面板,终端区重新占满
//   V9  历史指令面板跟随聚焦终端
//   V10 删除 SSH 主机先弹确认:取消不删,确认才删
//   V11 全程无页面异常
//
// 用法:  node test/view-panels.mjs                 (WebKit + Chromium;需 vite 在 :5185)
//        ENGINE=webkit node test/view-panels.mjs
import { startFakePtyServer } from "./lib/fake-pty-server.mjs";

const HP = process.env.HARNESS_PORT || 5185;
const PORT = process.env.PTY_PORT || 19999;
const ENGINES = process.env.ENGINE ? [process.env.ENGINE] : ["webkit", "chromium"];
const { webkit, chromium } = await import("playwright");
const BROWSERS = { webkit, chromium };

const PANELS = ["快捷设置", "系统资源", "AI助手", "历史指令", "指令收藏夹", "SSH 配置"];

const srv = await startFakePtyServer({ port: PORT });
const results = [];
const check = (name, ok, detail = "") => {
  results.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  — ${detail}` : ""}`);
};

for (const engine of ENGINES) {
  const browser = await BROWSERS[engine].launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1413, height: 757 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => {
    if (m.type() === "error" && !/WebSocket connection/.test(m.text())) errors.push("console: " + m.text());
  });
  await page.addInitScript(() => {
    localStorage.setItem("opennex-hints-v1", "1");
    // 只在本标签页第一次载入时清掉上一次留下的布局;刷新(V7)要能读到它。
    if (!sessionStorage.getItem("vp-initialized")) {
      localStorage.removeItem("opennex-main-layout-v2");
      sessionStorage.setItem("vp-initialized", "1");
    }
  });
  const tag = `[${engine}]`;
  const T = (name, ok, detail) => check(`${tag} ${name}`, ok, detail);

  await page.goto(`http://localhost:${HP}/test-tui.html?wsport=${PORT}`, { waitUntil: "load" });
  await page.waitForTimeout(2200);

  // ---- 工具函数 ------------------------------------------------------------
  const viewBtn = page.locator("button", { hasText: /^视图/ }).first();
  const menuItem = (label) => page.locator("div.top-full.z-50 > div").filter({ hasText: label }).first();
  const openMenu = async () => {
    await page.locator(".brand-menu").click();
    await viewBtn.click();
    await page.waitForTimeout(220);
  };
  const clickMenu = async (label) => {
    await openMenu();
    await menuItem(label).click();
    await page.waitForTimeout(500);
  };
  /** 读视图菜单的勾选状态(读完把菜单收起)。 */
  const menuChecks = async () => {
    await openMenu();
    const m = await page.evaluate(() =>
      Object.fromEntries(
        [...document.querySelectorAll("div.top-full.z-50 > div")].map((it) => [
          it.querySelector("span.truncate")?.textContent?.trim(),
          it.textContent.includes("✓"),
        ]),
      ),
    );
    await page.keyboard.press("Escape");
    await page.waitForTimeout(150);
    return m;
  };
  /** 主 dock 的几何事实。 */
  const shape = () => page.evaluate(() => {
    const rect = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)];
    };
    const dock = document.querySelector(".main-dock");
    // 主 dock 自己的标签组(不含嵌在里面的终端 dock)
    // (不显示标签条的标签组根本没有标签条元素)
    const ownTabsets = [...dock.querySelectorAll(".flexlayout__tabset")].filter(
      (s) => !s.closest(".term-dock") && !s.parentElement?.closest(".flexlayout__tabset")?.closest(".term-dock"),
    );
    return {
      dock: rect(dock),
      term: rect(document.querySelector(".term-dock")),
      panels: [...dock.querySelectorAll("[data-toolpanel]")].map((p) => ({
        id: p.getAttribute("data-toolpanel"),
        rect: rect(p),
        shown: p.getClientRects().length > 0 && getComputedStyle(p).visibility !== "hidden",
      })),
      tabs: [...dock.querySelectorAll(":scope > .flexlayout__layout .flexlayout__tab_button")]
        .filter((t) => !t.closest(".term-dock"))
        .map((t) => t.textContent.trim()),
      strips: ownTabsets.map((s) => {
        const bar = s.querySelector(":scope > .flexlayout__tabset_tabbar_outer");
        return { display: bar ? getComputedStyle(bar).display : "none", rect: rect(s) };
      }),
      stored: (() => {
        try {
          return JSON.parse(localStorage.getItem("opennex-main-layout-v2") ?? "null")?.layout ?? null;
        } catch {
          return null;
        }
      })(),
    };
  });
  const shownPanel = (s) => s.panels.find((p) => p.shown)?.rect ?? null;
  /** 用真实的 DragEvent 序列拖一个面板标签到 (x, y)。 */
  const dragTab = (fromText, x, y) =>
    page.evaluate(async ({ fromText, x, y }) => {
      const findTab = () =>
        [...document.querySelectorAll(".main-dock .flexlayout__tab_button")].find((t) => t.textContent.includes(fromText));
      const tab = findTab();
      if (!tab) return "no tab";
      const r = tab.getBoundingClientRect();
      const sx = r.x + r.width / 2;
      const sy = r.y + r.height / 2;
      const root = document.querySelector(".main-dock > .flexlayout__layout");
      const dt = new DataTransfer();
      const ev = (type, cx, cy) =>
        new DragEvent(type, { bubbles: true, cancelable: true, composed: true, clientX: cx, clientY: cy, dataTransfer: dt });
      tab.dispatchEvent(ev("dragstart", sx, sy));
      for (const [cx, cy] of [[sx + 12, sy + 12], [(sx + x) / 2, (sy + y) / 2], [x, y], [x + 1, y + 1]]) {
        root.dispatchEvent(ev("dragenter", cx, cy));
        root.dispatchEvent(ev("dragover", cx, cy));
        await new Promise((res) => setTimeout(res, 60));
      }
      root.dispatchEvent(ev("drop", x, y));
      tab.dispatchEvent(ev("dragend", x, y));
      return "ok";
    }, { fromText, x, y });
  const statsCalls = () => page.evaluate(() => window.__invokeLog.filter((c) => c === "resource_stats").length);

  // ---- V1 初始状态 -----------------------------------------------------------
  let s = await shape();
  T("V1 初始没有工具面板,终端区占满主 dock,主 dock 不显示标签条",
    s.panels.length === 0 && s.tabs.length === 0 && s.strips.length === 1 && s.strips[0].display === "none" &&
      JSON.stringify(s.term) === JSON.stringify(s.dock),
    `终端 ${JSON.stringify(s.term)} / 主 dock ${JSON.stringify(s.dock)},面板 ${s.panels.length}`);

  // ---- V2 逐个打开 -----------------------------------------------------------
  let allOk = true;
  const details = [];
  for (const [i, name] of PANELS.entries()) {
    await clickMenu(name);
    const cur = await shape();
    const ok = cur.panels.length === i + 1 && cur.panels.filter((p) => p.shown).length === 1 &&
      cur.tabs.includes(name) && !!shownPanel(cur) && shownPanel(cur)[2] >= 180 && shownPanel(cur)[3] >= 100;
    allOk = allOk && ok;
    details.push(`${name}${ok ? "" : "✗"}`);
  }
  const checks = await menuChecks();
  const allChecked = PANELS.every((p) => checks[p] === true) && checks["工作区"] === false;
  T("V2 6 个面板都能从视图菜单打开,标签在同一个标签组里,菜单全部勾选", allOk && allChecked,
    `${details.join(" · ")};勾选=${JSON.stringify(checks)}`);
  s = await shape();
  T("V2b 新开的面板组占三成宽(其余留给终端)", Math.abs(s.strips[1].rect[2] - s.dock[2] * 0.3) < 8,
    `面板组宽 ${s.strips[1]?.rect[2]} / 主 dock ${s.dock[2]}`);

  // ---- V3 背后的面板不轮询 ----------------------------------------------------
  const before = await statsCalls();
  await page.waitForTimeout(4500);
  const hidden = await statsCalls();
  await page.locator(".main-dock .flexlayout__tab_button").filter({ hasText: "系统资源" }).first().click();
  await page.waitForTimeout(2500);
  const shown = await statsCalls();
  T("V3 藏在标签组背后的系统资源面板不轮询,切回来后恢复采样", hidden === before && shown > hidden,
    `隐藏 4.5s:${before}→${hidden};切回 2.5s:${hidden}→${shown}`);

  // ---- V4 标签上的 × --------------------------------------------------------
  await page.locator(".main-dock .flexlayout__tab_button").filter({ hasText: "系统资源" }).first()
    .locator(".flexlayout__tab_button_trailing").click();
  await page.waitForTimeout(500);
  s = await shape();
  T("V4 标签上的 × 关掉系统资源面板(其余面板不受影响)", s.panels.length === 5 && !s.tabs.includes("系统资源"),
    `剩余标签:${s.tabs.join(",")}`);

  // ---- V5 拖拽分屏 ----------------------------------------------------------
  await clickMenu("工作区");
  await clickMenu("系统资源");
  await clickMenu("AI助手");
  s = await shape();
  const dropX = s.term[0] + s.term[2] / 2;
  const dropY = s.term[1] + s.term[3] - 6;
  const dragResult = await dragTab("AI助手", dropX, dropY);
  await page.waitForTimeout(900);
  s = await shape();
  const ai = s.panels.find((p) => p.id === "ai")?.rect;
  const sys = s.panels.find((p) => p.id === "sysmon")?.rect;
  T("V5 把「AI助手」标签拖到终端区下缘:变成上下分屏,系统资源仍在右侧",
    dragResult === "ok" && ai && ai[1] >= s.term[1] + s.term[3] - 2 && ai[0] === s.term[0] && ai[3] > 100 &&
      // 右侧面板组自己有标签条,内容区比终端区(无标签条)低一截,只比左缘
      sys && sys[0] >= s.term[0] + s.term[2] - 2 &&
      JSON.stringify(s.stored).includes("tab-ai") && JSON.stringify(s.stored).includes("tab-sysmon"),
    `终端 ${JSON.stringify(s.term)},AI ${JSON.stringify(ai)},系统资源 ${JSON.stringify(sys)}`);
  await page.screenshot({ path: `/tmp/oc-probe/view-panels-${engine}-split.png` });

  // ---- V6 拖分隔条 ----------------------------------------------------------
  // 右侧面板 = 左缘贴着终端区右缘的那个
  const rightPanel = (sh) => sh.panels.find((p) => p.id === "sysmon")?.rect ?? null;
  const w0 = rightPanel(await shape())?.[2] ?? 0;
  // 主 dock 里竖着的那条(终端列与右侧面板之间)。类名里的 horz 指拖动方向:
  // 上下叠放之间的横条是 splitter_vert,这里要的是左右之间的竖条。
  const splitter = page.locator(".main-dock > .flexlayout__layout .flexlayout__splitter.flexlayout__splitter_horz");
  const sb = await splitter.boundingBox();
  if (sb) {
    await page.mouse.move(sb.x + sb.width / 2, sb.y + sb.height / 2);
    await page.mouse.down();
    await page.mouse.move(sb.x - 120, sb.y + sb.height / 2, { steps: 12 });
    await page.mouse.up();
    await page.waitForTimeout(500);
  }
  const w1 = rightPanel(await shape())?.[2] ?? 0;
  T("V6 拖分隔条改变面板宽度(终端区随之变窄)", !!sb && w1 > w0 + 80, sb ? `面板宽 ${w0} → ${w1}` : "没找到分隔条");

  // ---- V7 持久化 ------------------------------------------------------------
  const beforeReload = await shape();
  await page.reload({ waitUntil: "load" });
  await page.waitForTimeout(2200);
  s = await shape();
  const aiAfter = s.panels.map((p) => p.rect);
  // DOM 顺序随布局树变化,按面板 id 对齐后再比
  const byId = (sh) => Object.fromEntries(sh.panels.map((p) => [p.id, p.rect]).sort((a, b) => a[0].localeCompare(b[0])));
  T("V7 刷新后布局原样恢复(上下分屏 + 右侧面板 + 宽度)",
    s.panels.length === 2 && JSON.stringify(byId(s)) === JSON.stringify(byId(beforeReload)),
    `刷新前 ${JSON.stringify(byId(beforeReload))};刷新后 ${JSON.stringify(byId(s))}`);
  const restored = await menuChecks();
  T("V7b 菜单勾选与恢复后的布局一致", restored["系统资源"] === true && restored["AI助手"] === true && restored["历史指令"] === false,
    JSON.stringify(restored));

  // ---- V8 工作区开关 --------------------------------------------------------
  await clickMenu("工作区");
  s = await shape();
  T("V8 「工作区」开关收起全部面板,终端区重新占满", s.panels.length === 0 && JSON.stringify(s.term) === JSON.stringify(s.dock),
    `面板 ${s.panels.length},终端 ${JSON.stringify(s.term)}`);

  // ---- V9 历史面板跟随聚焦终端 ----------------------------------------------
  await page.evaluate(() => {
    const orig = window.__TAURI_INTERNALS__.invoke;
    window.__histCalls = [];
    window.__TAURI_INTERNALS__.invoke = (cmd, args) => {
      if (cmd === "get_history") window.__histCalls.push(String(args?.sessionId));
      return orig(cmd, args);
    };
  });
  await clickMenu("历史指令");
  const callsFor = async (sid) => {
    for (let i = 0; i < 20; i++) {
      if (await page.evaluate((s) => window.__histCalls.includes(s), sid)) return true;
      await page.waitForTimeout(150);
    }
    return false;
  };
  const sawFirst = await callsFor("1");
  // 新建第二个终端并点进去
  await page.getByRole("button", { name: "新建终端" }).first().click();
  await page.waitForTimeout(300);
  try {
    await page.getByRole("button", { name: "默认 Shell (bash)" }).click({ timeout: 1500 });
  } catch {
    await page.getByRole("button", { name: "默认 Shell (bash)" }).click({ force: true, timeout: 1500 });
  }
  await page.waitForTimeout(1200);
  const hosts = await page.locator(".term-dock .xterm-helper-textarea").count();
  await page.locator(".term-dock .xterm").nth(1).click({ position: { x: 60, y: 60 } }).catch(() => {});
  await page.waitForTimeout(300);
  const sawSecond = await callsFor("2");
  T("V9 历史指令面板跟随聚焦终端(切到第二个终端后按它的会话取历史)", sawFirst && sawSecond && hosts >= 2,
    `终端数 ${hosts},取历史的会话:${JSON.stringify(await page.evaluate(() => window.__histCalls))}`);

  // ---- V10 删除 SSH 主机先确认 ----------------------------------------------
  await clickMenu("工作区");
  await clickMenu("SSH 配置");
  const panel = page.locator('.main-dock [data-toolpanel="ssh"]');
  await panel.getByRole("button", { name: /新建/ }).first().click();
  await page.waitForTimeout(200);
  const inputs = panel.locator("input.dialog-input");
  await inputs.nth(2).fill("example.com");
  await inputs.nth(3).fill("root");
  await panel.getByRole("button", { name: /保存/ }).click();
  await page.waitForTimeout(300);
  // 一条主机记录 = 一个删除按钮
  const hostCount = () => panel.locator('button[title="删除"]').count();
  const added = await hostCount();
  await panel.locator('button[title="删除"]').first().click();
  await page.waitForTimeout(300);
  const dialogShown = await page.locator('[data-testid="confirm-dialog"]').count();
  await page.locator('[data-testid="confirm-dialog"]').getByRole("button", { name: /取消/ }).click();
  await page.waitForTimeout(300);
  const afterCancel = await hostCount();
  await panel.locator('button[title="删除"]').first().click();
  await page.waitForTimeout(300);
  await page.locator('[data-testid="confirm-ok"]').click();
  await page.waitForTimeout(300);
  const afterOk = await hostCount();
  T("V10 删除 SSH 主机先弹确认:取消不删,确认才删", added === 1 && dialogShown === 1 && afterCancel === 1 && afterOk === 0,
    `新增 ${added},弹窗 ${dialogShown},取消后 ${afterCancel},确认后 ${afterOk}`);

  T("V11 全程无页面异常", errors.length === 0, errors.join(" | ").slice(0, 300));
  await ctx.close();
  await browser.close();
}
await srv.close();
const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} 通过`);
process.exit(passed === results.length ? 0 : 1);
