// 回归测试:「自动匹配只在 shell 提示符下激活」
//
// 真实前端代码(test-tui.html 挂载整个 App)+ 假 PTY 后端(三类前台状态:
// shell / tui 备用屏幕全屏 / repl 不切屏的子程序),用 WebKit 实测键盘交互:
//   T1  提示符下 Alt 组合键(如 Alt+→)不弹指令面板
//   T2  提示符下单独轻点 Alt 弹指令面板(手动呼出)
//   T3  全屏 TUI 内打字不弹自动匹配;回车不插入历史指令
//   T4  长时间 TUI(开头的 1049h 已被挤出滚动缓冲)+ 切换工作空间重建终端后,
//       打字仍不弹自动匹配
//   T5  退出 TUI 回到提示符,自动匹配恢复
//   T6  不切备用屏幕的子程序(REPL)内不弹自动匹配;回车不插入
//   T7  提示符下自动匹配面板打开时按回车 = 执行所敲的行(不插入历史)
//   T8  TUI 内 Alt 组合键不弹面板,且组合键正常送达程序
//   T9  TUI 内单独轻点 Alt 仍可手动呼出面板
//   T10 全局快捷键被应用消费后不再泄漏给终端程序
//   T11 焦点在其他文本框时,终端专属快捷键(关闭/锁定/保存/搜索)不触发
//   T12 行内容跟踪失步(方向键、Ctrl+U)后不再弹面板,Tab 不被截获
//   T13 鼠标点选建议后行跟踪保持同步
//   T14 子程序 exit+回车 回到提示符,第一条命令就有自动匹配
//   T15 键盘焦点跟随可见终端(启动 / Ctrl+N / Ctrl+Tab 后直接可打字;不抢搜索框焦点)
//
// 用法:  node test/tui-automatch.mjs          (需 vite 在 :5184)
//        LEAK=1 node test/tui-automatch.mjs   (只跑 T10)
import { webkit } from "playwright";
import { startFakePtyServer } from "./lib/fake-pty-server.mjs";

const PORT = 19997;
const URL_ = `http://localhost:${process.env.HARNESS_PORT || 5185}/test-tui.html?wsport=${PORT}`;
const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  — ${detail}` : ""}`);
};
const visible = async (page, testid) => (await page.locator(`[data-testid="${testid}"]`).count()) > 0;
/** 清空当前输入行(Ctrl+U),并确认后端的行缓冲确实为空(场景之间隔离)。 */
const clearLine = async (page, id = "1") => {
  for (let i = 0; i < 3 && srv.line(id) !== ""; i++) {
    await page.keyboard.press("Control+u");
    await page.waitForTimeout(200);
  }
  if (srv.line(id) !== "") throw new Error(`输入行未能清空: ${JSON.stringify(srv.line(id))}`);
};

async function openApp(browser) {
  const page = await (await browser.newContext({ viewport: { width: 1100, height: 800 } })).newPage();
  page.on("crash", () => console.log("[event] page CRASH"));
  page.on("close", () => console.log("[event] page CLOSE"));
  page.on("pageerror", (e) => console.log("[pageerror]", String(e).slice(0, 300)));
  await page.goto(URL_, { waitUntil: "load" });
  await page.waitForTimeout(6000);
  // 聚焦终端
  await page.locator("[data-term-slot]").first().click({ position: { x: 300, y: 120 } });
  await page.waitForTimeout(200);
  return page;
}

const srv = await startFakePtyServer({ port: PORT });
const browser = await webkit.launch({ headless: true });
browser.on("disconnected", () => console.log("[event] browser DISCONNECTED"));

if (process.env.LEAK === "1") {
  // ── T10: 每个全局快捷键在终端聚焦时按下,程序是否也收到了按键 ──
  // 终端友好方案的全部默认组合键(应用必须全部消费,一个都不漏)
  const combos = [
    ["Ctrl+Shift+W", "Control+Shift+w"], ["Ctrl+Shift+L", "Control+Shift+l"],
    ["Ctrl+Shift+S", "Control+Shift+s"], ["Ctrl+Shift+N", "Control+Shift+n"],
    ["Ctrl+Shift+Q", "Control+Shift+q"], ["Ctrl+Shift+B", "Control+Shift+b"],
    ["Ctrl+Shift+ArrowUp", "Control+Shift+ArrowUp"],
    ["Ctrl+Shift+ArrowDown", "Control+Shift+ArrowDown"], ["Ctrl+Tab", "Control+Tab"],
    ["Ctrl+Shift+Tab", "Control+Shift+Tab"],
    ["Ctrl+=", "Control+="], ["Ctrl+-", "Control+-"],
    ["Ctrl+Shift+F", "Control+Shift+f"], ["Ctrl+Shift+V", "Control+Shift+v"],
    ["Ctrl+Shift+C", "Control+Shift+c"],
  ];
  // 对照:旧 egui 键位(Ctrl+W 等)现在必须穿透给终端程序——不再被应用抢走
  const passthrough = [
    ["Ctrl+W", "Control+w", "\x17"], ["Ctrl+L", "Control+l", "\x0c"],
    ["Ctrl+N", "Control+n", "\x0e"], ["Ctrl+E", "Control+e", "\x05"],
    ["Ctrl+F", "Control+f", "\x06"],
  ];
  console.log("\n── T10 全局快捷键泄漏检查(程序收到的字节) ──");
  for (const [label, key] of combos) {
    const page = await openApp(browser);
    srv.mark("1");
    await page.keyboard.press(key);
    await page.waitForTimeout(350);
    const got = srv.inputSinceMark("1");
    check(`T10 ${label} 被应用消费后不再泄漏给终端程序`, got === "", got === "" ? "" : `程序收到了 ${JSON.stringify(got)}`);
    await page.context().close();
  }
  for (const [label, key, bytes] of passthrough) {
    const page = await openApp(browser);
    srv.mark("1");
    await page.keyboard.press(key);
    await page.waitForTimeout(350);
    const got = srv.inputSinceMark("1");
    check(`T10 旧键位 ${label} 不再被应用抢走(原样送达程序)`, got === bytes, `程序收到 ${JSON.stringify(got)}`);
    await page.context().close();
  }
  // 对照:无选中时的 Ctrl+C 就是中断,必须原样送达程序
  {
    const page = await openApp(browser);
    srv.mark("1");
    await page.keyboard.press("Control+c");
    await page.waitForTimeout(350);
    const got = srv.inputSinceMark("1");
    check("T10 Ctrl+C(无选中)作为中断原样送达程序", got === "\x03", `程序收到 ${JSON.stringify(got)}`);
    await page.context().close();
  }
} else {
  const page = await openApp(browser);
  const t = (ms) => page.waitForTimeout(ms);

  // ── T7 / 基线:提示符下自动匹配 ──
  await page.keyboard.type("gi");
  await t(450);
  check("T7a 提示符下输入匹配文本会弹自动匹配面板", await visible(page, "suggest-panel"));
  srv.mark("1");
  await page.keyboard.press("Enter");
  await t(400);
  const got7 = srv.inputSinceMark("1");
  check("T7b 面板打开时按回车 = 执行所敲的行", got7 === "\r", `回车后程序收到 ${JSON.stringify(got7)}`);

  // ── T1:Alt 组合键 ──
  await page.keyboard.down("Alt");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.up("Alt");
  await t(400);
  const palAfterChord = await visible(page, "history-palette");
  check("T1 Alt 组合键(Alt+→)不弹指令面板", !palAfterChord, palAfterChord ? "面板被弹出了" : "");
  if (palAfterChord) {
    // 记录旧 bug 的后果:面板开着时打字 + 回车
    srv.mark("1");
    await page.keyboard.type("echo hi");
    await page.keyboard.press("Enter");
    await t(400);
    console.log(`      (旧 bug 后果) 面板开着时输入并回车,程序实际收到: ${JSON.stringify(srv.inputSinceMark("1"))}`);
    await page.keyboard.press("Escape");
    await t(300);
  }
  await clearLine(page);

  // ── T2:单独轻点 Alt ──
  await page.keyboard.press("Alt");
  await t(400);
  const palAfterTap = await visible(page, "history-palette");
  check("T2 单独轻点 Alt 可手动呼出指令面板", palAfterTap);
  if (palAfterTap) {
    await page.keyboard.press("Escape");
    await t(300);
  }
  await clearLine(page);

  // ── T3:全屏 TUI ──
  await page.keyboard.type("tui");
  await page.keyboard.press("Enter");
  await t(900);
  check("T3a 假 TUI 已启动", srv.mode("1") === "tui", `mode=${srv.mode("1")}`);
  await page.keyboard.type("git ");
  await t(450);
  check("T3b 全屏 TUI 内打字不弹自动匹配面板", !(await visible(page, "suggest-panel")));
  srv.mark("1");
  await page.keyboard.press("Enter");
  await t(400);
  const got3 = srv.inputSinceMark("1");
  const msg3 = srv.msgs("1").at(-1);
  check("T3c TUI 内回车不插入历史指令", got3 === "\r" && msg3 === "git ",
    `程序收到 ${JSON.stringify(got3)}(应为 "\\r"),TUI 收到的消息 ${JSON.stringify(msg3)}(应为 "git ")`);

  // ── T8 / T9:TUI 内的 Alt ──
  await page.keyboard.down("Alt");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.up("Alt");
  await t(400);
  const palInTuiChord = await visible(page, "history-palette");
  check("T8a TUI 内 Alt 组合键不弹指令面板", !palInTuiChord);
  check("T8b TUI 内 Alt+→ 组合键正常送达程序", srv.inputSinceMark("1").includes("\x1b[1;3C"),
    `程序收到 ${JSON.stringify(srv.inputSinceMark("1"))}`);
  srv.mark("1");
  await page.keyboard.press("Alt");
  await t(400);
  const palInTuiTap = await visible(page, "history-palette");
  check("T9 TUI 内单独轻点 Alt 仍可手动呼出面板", palInTuiTap, "被拦截了(手动呼出应始终可用)");
  if (palInTuiTap) {
    await page.keyboard.press("Escape");
    await t(300);
  }

  // ── T5:退出 TUI ──
  srv.mark("1");
  await page.keyboard.press("Control+c");
  await t(700);
  check("T5a Ctrl+C 退出 TUI 回到提示符", srv.mode("1") === "shell", `mode=${srv.mode("1")}`);
  await page.keyboard.type("gi");
  await t(450);
  check("T5b 回到提示符后自动匹配恢复", await visible(page, "suggest-panel"));
  await page.keyboard.press("Escape");
  await t(200);
  await clearLine(page);

  // ── T6:不切屏的子程序(REPL) ──
  await page.keyboard.type("repl");
  await page.keyboard.press("Enter");
  await t(700);
  check("T6a REPL 已启动", srv.mode("1") === "repl", `mode=${srv.mode("1")}`);
  await page.keyboard.type("git ");
  await t(450);
  check("T6b REPL 内打字不弹自动匹配面板", !(await visible(page, "suggest-panel")));
  srv.mark("1");
  await page.keyboard.press("Enter");
  await t(400);
  const got6 = srv.inputSinceMark("1");
  check("T6c REPL 内回车不插入历史指令", got6 === "\r" && srv.msgs("1").at(-1) === "git ",
    `程序收到 ${JSON.stringify(got6)},REPL 收到 ${JSON.stringify(srv.msgs("1").at(-1))}`);
  await page.keyboard.press("Control+d");
  await t(600);
  check("T6d Ctrl+D 退出 REPL 回到提示符", srv.mode("1") === "shell", `mode=${srv.mode("1")}`);

  await clearLine(page);

  // ── T4:长时间 TUI + 切换工作空间(终端重建,滚动缓冲尾部已无 1049h) ──
  srv.setBigFiller(true);
  await page.keyboard.type("tui");
  await page.keyboard.press("Enter");
  await t(1500);
  check("T4a 长时间 TUI:滚动缓冲开头已不含 1049h", !/1049h/.test(srv.scrollbackHead("1")),
    `head=${JSON.stringify(srv.scrollbackHead("1"))}`);
  await page.locator('button[title="新建工作空间"]').first().click();
  await t(1200);
  await page.locator("text=默认工作空间").first().click();
  await t(1500);
  await page.locator("[data-term-slot]").first().click({ position: { x: 300, y: 120 } });
  await t(300);
  check("T4b 切换工作空间后 TUI 仍在运行", srv.mode("1") === "tui", `mode=${srv.mode("1")}`);
  await page.keyboard.type("git ");
  await t(450);
  check("T4c 终端重建后 TUI 内打字仍不弹自动匹配面板", !(await visible(page, "suggest-panel")));
  srv.mark("1");
  await page.keyboard.press("Enter");
  await t(400);
  const got4 = srv.inputSinceMark("1");
  check("T4d 终端重建后 TUI 内回车不插入历史指令", got4 === "\r", `程序收到 ${JSON.stringify(got4)}`);
  await page.context().close();

  // ══════════ 第二轮:全新应用实例 ══════════
  srv.reset("1");
  const p2 = await openApp(browser);
  const t2 = (ms) => p2.waitForTimeout(ms);
  const items = p2.locator('[data-testid="suggest-panel"] .cursor-pointer');
  const firstItem = async () => (await items.first().textContent())?.replace(/^\s*\d+\s*/, "").trim();

  // ── T12:行跟踪 ──
  await p2.keyboard.type("git ");
  await t2(450);
  check("T12a 退格跟踪:输入匹配文本会弹面板", await visible(p2, "suggest-panel"));
  // 方向键改变了真实行内容,本地无法推算 → 这一行不再弹面板
  await p2.keyboard.press("ArrowLeft");
  await t2(350);
  check("T12b 按过方向键后(行内容无法本地推算)不再弹面板", !(await visible(p2, "suggest-panel")));
  await p2.keyboard.type("x");
  await t2(350);
  check("T12c 同一行继续输入也不弹", !(await visible(p2, "suggest-panel")));
  srv.mark("1");
  await p2.keyboard.press("Tab");
  await t2(350);
  const gotTab = srv.inputSinceMark("1");
  check("T12d 此时 Tab 原样交给程序(不会被面板截获去补全)", gotTab === "\t", `程序收到 ${JSON.stringify(gotTab)}`);
  await p2.keyboard.press("Enter");
  await t2(400);
  await clearLine(p2);
  // Ctrl+U 清行同理
  await p2.keyboard.type("docker ps");
  await t2(350);
  await p2.keyboard.press("Control+u");
  await t2(300);
  await p2.keyboard.type("gi");
  await t2(350);
  check("T12e Ctrl+U 清行后(本地行内容已失步)不再弹面板", !(await visible(p2, "suggest-panel")));
  await p2.keyboard.press("Enter");
  await t2(400);
  await clearLine(p2);

  // ── T13:鼠标点选建议后行跟踪保持同步 ──
  await p2.keyboard.type("gi");
  await t2(450);
  const picked = await firstItem();
  check("T13a 面板给出了建议", !!picked, picked ? `首项 ${JSON.stringify(picked)}` : "");
  if (picked) {
    await items.first().click();
    await t2(350);
    await p2.locator("[data-term-slot]").first().click({ position: { x: 300, y: 120 } });
    await t2(200);
    check("T13b 点选后程序行内容 = 所选建议", srv.line("1") === picked, `行内容 ${JSON.stringify(srv.line("1"))}`);
    await p2.keyboard.press("Backspace");
    await t2(450);
    const afterBs = await firstItem();
    check("T13c 点选后退格,面板按真实行内容(而非旧的半截词)重新匹配",
      (await visible(p2, "suggest-panel")) && afterBs === picked,
      `真实行 ${JSON.stringify(srv.line("1"))},面板首项 ${JSON.stringify(afterBs)}`);
  }
  await p2.keyboard.press("Escape");
  await t2(200);
  await clearLine(p2);

  // ── T14:常见流程不回退 —— 子程序里 `exit` + 回车回到提示符,第一条命令就有补全 ──
  await p2.keyboard.type("repl");
  await p2.keyboard.press("Enter");
  await t2(700);
  await p2.keyboard.type("exit");
  await p2.keyboard.press("Enter");
  await t2(900);
  check("T14a exit+回车 退出 REPL 回到提示符", srv.mode("1") === "shell", `mode=${srv.mode("1")}`);
  await p2.keyboard.type("git ");
  await t2(450);
  check("T14b 回到提示符后的第一条命令就能自动匹配", await visible(p2, "suggest-panel"));
  await p2.keyboard.press("Enter");
  await t2(400);
  await clearLine(p2);

  // ── T11:焦点在别的文本框里,终端专属快捷键不触发;终端聚焦时照常 ──
  await p2.keyboard.press("Control+Shift+n"); // 再开一个终端(单终端保护会掩盖关闭)
  await t2(900);
  const termCount = await p2.locator("[data-term-slot]").count();
  check("T11a 已有两个终端", termCount >= 2, `终端数 ${termCount}`);
  await p2.keyboard.press("Control+Shift+f");
  await t2(500);
  await p2.locator("input:visible").first().type("abc");
  const uiState = () =>
    p2.evaluate(() => ({
      terms: document.querySelectorAll("[data-term-slot]").length,
      lock: !!document.querySelector("input[type=password]"),
      toasts: [...document.querySelectorAll(".animate-fade-up")].map((e) => e.textContent.trim()).filter(Boolean),
    }));
  const before11 = await uiState();
  await p2.keyboard.press("Control+Shift+l");
  await t2(500);
  await p2.keyboard.press("Control+Shift+s");
  await t2(500);
  await p2.keyboard.press("Control+Shift+w");
  await t2(600);
  const after11 = await uiState();
  check(
    "T11b 搜索框内打字时 Ctrl+Shift+L / S / W 不锁工作空间、不保存布局、不关终端",
    after11.terms === before11.terms && after11.lock === before11.lock &&
      !after11.toasts.some((x) => /布局|layout/i.test(x)),
    JSON.stringify(after11),
  );
  // 回到终端本体,同样的快捷键仍然生效(回归保护)
  await p2.locator('[data-term-slot] >> visible=true').first().click({ position: { x: 300, y: 420 } });
  await t2(200);
  await p2.keyboard.press("Control+Shift+l");
  await t2(600);
  check("T11c 终端聚焦时 Ctrl+Shift+L 仍然锁定工作空间", (await uiState()).lock);
  await p2.context().close();

  // ══════════ 第三轮:键盘焦点跟随可见终端 ══════════
  for (const id of ["1", "2", "3"]) srv.reset(id);
  const p3 = await openApp(browser);          // 注意:openApp 里点了一下终端
  await p3.context().close();
  const p4 = await (await browser.newContext({ viewport: { width: 1100, height: 800 } })).newPage();
  p4.on("pageerror", (e) => console.log("[pageerror]", String(e).slice(0, 300)));
  await p4.goto(URL_, { waitUntil: "load" });
  await p4.waitForTimeout(6000);              // 不点击任何地方
  const t4 = (ms) => p4.waitForTimeout(ms);
  const typedInto = async () => {
    for (const id of ["1", "2", "3"]) srv.mark(id);
    await p4.keyboard.type("z");
    await t4(300);
    return ["1", "2", "3"].find((id) => srv.inputSinceMark(id) === "z") ?? "(没有终端收到)";
  };
  check("T15a 启动后不用点击,直接打字就进入终端", (await typedInto()) === "1");
  await p4.keyboard.press("Enter"); await t4(300);
  await p4.keyboard.press("Control+Shift+n"); await t4(900);
  check("T15b Ctrl+Shift+N 新建终端后,直接打字进入新终端", (await typedInto()) === "2");
  await p4.keyboard.press("Enter"); await t4(300);
  await p4.keyboard.press("Control+Tab"); await t4(900);
  check("T15c Ctrl+Tab 切换终端后,直接打字进入切到的终端", (await typedInto()) === "1");
  await p4.keyboard.press("Enter"); await t4(300);
  // 在别的输入框(指令面板的搜索框,浮层不会被隐藏)里打字时,切换终端不抢焦点
  await p4.keyboard.press("Control+Tab"); await t4(900);            // 回到终端 2(已显示过 → 属于「再次可见」)
  await p4.keyboard.press("Enter"); await t4(300);
  await p4.keyboard.press("Alt"); await t4(500);                    // 手动呼出指令面板
  const paletteInput = p4.locator('[data-testid="history-palette"] input').first();
  await paletteInput.click();
  await paletteInput.type("ab");
  await p4.keyboard.press("Control+Tab"); await t4(900);            // 切到终端 1(再次可见)
  const went = await typedInto();
  const paletteVal = await paletteInput.inputValue();
  check("T15d 在指令面板搜索框里打字时 Ctrl+Tab 不抢走焦点",
    went === "(没有终端收到)" && paletteVal === "abz",
    `打字落到 ${went},面板搜索框内容 ${JSON.stringify(paletteVal)}`);
  await p4.context().close();
}

await browser.close();
await srv.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} 通过${failed.length ? `,失败 ${failed.length}` : ""}`);
process.exit(failed.length ? 1 : 0);
