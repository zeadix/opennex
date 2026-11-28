// 快捷键迁移回归:旧版(egui 键位)存档升级到终端友好方案时——
//   · 等于旧默认值的键视为「没改过」,跟随新默认;
//   · 用户改过的键保持不变;
//   · 方案切换(classic/terminal)落盘后 loadShortcuts 立即生效。
// 用法:node test/shortcut-migration.mjs   (需 vite 在 :5184)
import { webkit } from "playwright";

const HP = process.env.HARNESS_PORT || "5184";
const browser = await webkit.launch({ headless: true });
const page = await (await browser.newContext()).newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e).slice(0, 300)));

await page.goto(`http://localhost:${HP}/test-tui.html`, { waitUntil: "load" });

const result = await page.evaluate(async () => {
  const m = await import("/src/shortcuts/shortcuts.ts");
  const out = { failures: [], checks: 0 };
  const fail = (msg) => out.failures.push(msg);
  const ok = (cond, msg) => { out.checks++; if (!cond) fail(msg); };

  localStorage.clear();

  // 1) 无存档 → 全新默认(终端友好)
  let bs = m.loadShortcuts();
  ok(bs.newTerminal === "Ctrl+Shift+N", `无存档 newTerminal=${bs.newTerminal}`);
  ok(bs.terminalInterrupt === "Ctrl+C", `无存档 interrupt=${bs.terminalInterrupt}`);
  ok(bs.terminalCopy === "Ctrl+Shift+C", `无存档 copy=${bs.terminalCopy}`);
  ok(bs.prevTerminal === "Ctrl+Shift+Tab", `无存档 prevTerminal=${bs.prevTerminal}`);
  ok(bs.openSettings === "Ctrl+,", `无存档 openSettings=${bs.openSettings}`);

  // 2) 旧版存档全部等于旧默认 → 全部迁移到新默认
  localStorage.setItem("opennex-shortcuts-v2", JSON.stringify(m.CLASSIC_SHORTCUTS));
  m.invalidateShortcutsCache();
  bs = m.loadShortcuts();
  ok(bs.newTerminal === "Ctrl+Shift+N", `旧默认存档 newTerminal=${bs.newTerminal}, 应迁移`);
  ok(bs.search === "Ctrl+Shift+F", `旧默认存档 search=${bs.search}, 应迁移`);
  ok(bs.toggleSidebar === "Ctrl+Shift+B", `旧默认存档 toggleSidebar=${bs.toggleSidebar}, 应迁移`);

  // 3) 改过的键保留;等于旧默认的键迁移
  localStorage.setItem("opennex-shortcuts-v2", JSON.stringify({
    ...m.CLASSIC_SHORTCUTS,
    closeTerminal: "Ctrl+Q",   // 用户改过(≠旧默认 Ctrl+E)→ 保留
  }));
  m.invalidateShortcutsCache();
  bs = m.loadShortcuts();
  ok(bs.closeTerminal === "Ctrl+Q", `自定义 closeTerminal=${bs.closeTerminal}, 应保留`);
  ok(bs.search === "Ctrl+Shift+F", `自定义场景 search=${bs.search}, 仍应迁移`);

  // 4) 切到经典方案 → 立即生效
  m.saveScheme("classic");
  m.invalidateShortcutsCache();
  bs = m.loadShortcuts();
  ok(bs.newTerminal === "Ctrl+N", `classic newTerminal=${bs.newTerminal}`);
  ok(bs.terminalCopy === "Ctrl+C", `classic copy=${bs.terminalCopy}`);

  // 5) 切回终端友好 → 新默认;方案状态正确
  m.saveScheme("terminal");
  m.invalidateShortcutsCache();
  bs = m.loadShortcuts();
  ok(bs.newTerminal === "Ctrl+Shift+N", `terminal newTerminal=${bs.newTerminal}`);
  ok(m.loadScheme() === "terminal", `loadScheme=${m.loadScheme()}`);

  // 6) 手动保存(不带 scheme)→ 方案变 custom
  m.saveShortcuts({ ...m.loadShortcuts(), search: "Ctrl+Alt+F" });
  m.invalidateShortcutsCache();
  ok(m.loadScheme() === "custom", `手动改键后 scheme=${m.loadScheme()}`);
  ok(m.loadShortcuts().search === "Ctrl+Alt+F", "custom 存档生效");

  // 7) 裸修饰键:matchesBinding 不吃组合事件;eventToBinding 可录制
  const fake = { key: "F", ctrlKey: true, shiftKey: false, altKey: false, metaKey: false };
  ok(m.matchesBinding(fake, "Alt") === false, "裸 Alt 绑定不应匹配 Ctrl+F 事件");
  // 真实 DOM 里,按下 Alt 产生的 keydown 事件自身 altKey 已为 true
  ok(m.eventToBinding({ key: "Alt", ctrlKey: false, shiftKey: false, altKey: true, metaKey: false }) === "Alt",
    "单独按下 Alt 应录出 'Alt'");
  ok(m.eventToBinding({ key: "Control", ctrlKey: true, shiftKey: false, altKey: false, metaKey: false }) === "Ctrl",
    "单独按下 Ctrl 应录出 'Ctrl'");
  ok(m.matchesBinding(fake, "Ctrl+F") === true, "Ctrl+F 绑定匹配 Ctrl+F 事件");

  // 8) 空绑定 = 未绑定,不匹配任何事件
  ok(m.matchesBinding(fake, "") === false, "空绑定不匹配");

  return out;
});

console.log(`checks: ${result.checks}`);
if (result.failures.length || errors.length) {
  console.log("FAILURES:\n" + [...result.failures, ...errors].join("\n"));
  process.exitCode = 1;
} else {
  console.log("shortcut-migration: all ok");
}
await browser.close();
