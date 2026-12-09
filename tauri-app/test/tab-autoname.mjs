// 回归测试:终端标签自动命名
//
// 真实前端(test-tui.html 挂载整个 App)+ 假 PTY 后端推 ptyState 状态帧(与真实
// 后端的帧一致:fgName = 稳定前台程序名,空串 = shell 回到前台):
//   N1  新终端的标签是默认名「<shell> <序号>」,shell 名来自后端解析的默认 shell
//   N2  后端发布稳定前台程序名后,标签改成程序名
//   N3  程序退出、shell 回到前台(fgName 置空)后,标签改回默认名 —— 此前前端只
//       处理非空名字,跑过一次程序的标签会永远停在程序名上
//   N4  程序换程序(top → htop)标签跟着换;再退出仍改回默认名
//   N5  终端重建(切换工作空间)后的第一帧就同步:标签不会停在过期的程序名上
//   N6  用户手动改过的标签名不被自动命名覆盖;程序退出也不被改回默认名
//   N7  默认标签名跟着实际 shell(zsh / pwsh.exe),isDefaultTabName 只认默认名
//   N8  无页面异常
//
// 用法:  node test/tab-autoname.mjs   (需 vite 在 :5185,或 HARNESS_PORT 指定)
import { webkit } from "playwright";
import { startFakePtyServer } from "./lib/fake-pty-server.mjs";

const PORT = 19996;
const URL_ = `http://localhost:${process.env.HARNESS_PORT || 5185}/test-tui.html?wsport=${PORT}`;
const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  — ${detail}` : ""}`);
};
const t = (ms) => new Promise((r) => setTimeout(r, ms));

const tabTitle = (page) =>
  page.evaluate(() => document.querySelector(".term-dock .flexlayout__tab_button_content")?.textContent?.trim() ?? "");
const waitTitle = async (page, want, ms = 5000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if ((await tabTitle(page)) === want) return true;
    await t(80);
  }
  return false;
};

const srv = await startFakePtyServer({ port: PORT });
const browser = await webkit.launch({ headless: true });
try {
  const page = await (await browser.newContext({ viewport: { width: 1100, height: 800 } })).newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(URL_, { waitUntil: "load" });
  await page.waitForSelector(".term-dock .xterm", { timeout: 15000 });
  await page.waitForTimeout(2000);

  // ── N1 ──
  const title0 = await tabTitle(page);
  check("N1 新终端的标签是默认名 bash 1(shell 名来自后端)", title0 === "bash 1", `title=${JSON.stringify(title0)}`);
  const asked = await page.evaluate(() => window.__invokeLog.includes("default_shell"));
  check("N1b 前端向后端问过解析后的默认 shell", asked);

  // ── N2 / N3 / N4 ──
  srv.fgName("1", "top");
  check("N2 后端发布程序名后标签改成 top", await waitTitle(page, "top"));
  srv.fgName("1", "");
  check("N3 程序退出、回到提示符后标签改回 bash 1", await waitTitle(page, "bash 1"));

  srv.fgName("1", "vim");
  check("N4a 标签改成 vim", await waitTitle(page, "vim"));
  srv.fgName("1", "htop");
  check("N4b 程序换程序:标签跟着换成 htop", await waitTitle(page, "htop"));
  srv.fgName("1", "");
  check("N4c 再退出仍改回 bash 1", await waitTitle(page, "bash 1"));

  // ── N5 终端重建(切换工作空间) ──
  srv.fgName("1", "vim");
  check("N5a 标签改成 vim", await waitTitle(page, "vim"));
  await page.locator('button[title="新建工作空间"]').first().click();
  await t(1200);
  // 终端不在屏幕上时程序退出:没有连接,状态只是记在假后端里
  srv.fgName("1", "");
  await page.locator("text=默认工作空间").first().click();
  await t(1500);
  const title5 = await tabTitle(page);
  check("N5b 终端重建后第一帧即同步:标签回到 bash 1,不停在过期的 vim 上", title5 === "bash 1", `title=${JSON.stringify(title5)}`);

  // ── N6 用户手动改过的名字 ──
  const tab = page.locator(".term-dock .flexlayout__tab_button").first();
  await tab.click({ button: "right" });
  await page.locator(".ctx-menu .ctx-item").first().click(); // 重命名
  await page.waitForSelector(".dialog-input", { timeout: 3000 });
  await page.keyboard.type("myterm");
  await page.keyboard.press("Enter");
  await t(400);
  check("N6a 用户把标签改成 myterm", (await tabTitle(page)) === "myterm", `title=${JSON.stringify(await tabTitle(page))}`);
  srv.fgName("1", "top");
  await t(700);
  check("N6b 自动命名不覆盖用户起的名字", (await tabTitle(page)) === "myterm", `title=${JSON.stringify(await tabTitle(page))}`);
  srv.fgName("1", "");
  await t(500);
  check("N6c 程序退出也不动用户起的名字", (await tabTitle(page)) === "myterm", `title=${JSON.stringify(await tabTitle(page))}`);

  // ── N7 纯函数:默认名跟随 shell ──
  const pure = await page.evaluate(async () => {
    const m = await import("/src/dock/model.ts");
    return {
      zsh: m.defaultTabName(3, "/bin/zsh"),
      pwsh: m.defaultTabName(2, "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe"),
      cmd: m.defaultTabName(5, "cmd.exe"),
      def: [
        m.isDefaultTabName("pwsh 2"),
        m.isDefaultTabName("bash 12"),
        m.isDefaultTabName("myterm"),
        m.isDefaultTabName("PowerShell 7"),
        m.isDefaultTabName("bash x"),
      ],
    };
  });
  check(
    "N7 默认标签名跟随实际 shell,且只认默认名",
    pure.zsh === "zsh 3" && pure.pwsh === "powershell 2" && pure.cmd === "cmd 5" && pure.def.join() === "true,true,false,false,false",
    JSON.stringify(pure),
  );

  // ── N8 ──
  check("N8 无页面异常", errors.length === 0, errors.map((e) => e.slice(0, 200)).join(" | "));
} finally {
  await browser.close();
  await srv.close();
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} 通过${failed.length ? `,失败 ${failed.length}` : ""}`);
process.exit(failed.length ? 1 : 0);
