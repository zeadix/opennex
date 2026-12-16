// 真实工作台 + 假 PTY。HARNESS_PORT=5185 node test/history-palette.mjs
import assert from "node:assert/strict";
import { chromium, webkit } from "playwright";
import { startFakePtyServer } from "./lib/fake-pty-server.mjs";

const port = Number(process.env.PTY_PORT || 19991);
const url = "http://localhost:" + (process.env.HARNESS_PORT || 5185) + "/test-tui.html?wsport=" + port;
const srv = await startFakePtyServer({ port, seed: true });
const key = "opennex-fav-folders-v1";
const shots = process.env.SHOTS;
const engines = process.env.ENGINE ? [{ webkit, chromium }[process.env.ENGINE]] : [chromium, webkit];
try {
  for (const engine of engines) {
    const browser = await engine.launch();
    try {
      const errors = [];
      const p = await browser.newPage({ viewport: { width: 1180, height: 790 } });
      p.setDefaultTimeout(6000);
      p.on("pageerror", (e) => errors.push(e.message));
      await p.addInitScript(
        (theme) => {
          localStorage.setItem("opennex-hints-v1", "1");
          localStorage.setItem("opennex-theme", theme);
        },
        engine === webkit ? "paper" : "one-dark",
      );
      await p.goto(url);
      await p.locator(".xterm-screen").first().click();
      await p.evaluate(() => {
        const api = window.__TAURI_INTERNALS__;
        const invoke = api.invoke;
        window.hist = [
          "git status --short",
          "npm run build",
          "git log --oneline -10",
          "docker compose up -d",
          "git diff --stat",
          "cargo test --lib",
          "npm run dev",
          "pwd",
          "echo first\necho second",
          "git log --pretty=format:'%h %an %s' --since='2 weeks ago' -- src/terminal/HistoryOverlay.tsx",
        ].map((cmd, i) => ({ cmd, id: i + 1, hits: 16 - i }));
        api.invoke = async (cmd, args) => {
          if (cmd === "export_favorites") {
            window.exported = args.data;
            return "/test/export.json";
          }
          if (cmd === "get_history") {
            if (args.includeRunning && window.running && args.sessionId === "1") {
              return [window.running, ...window.hist];
            }
            window.historyReads = (window.historyReads || 0) + 1;
            if (window.failRead) throw new Error("read");
            return args.sessionId === "1" ? window.hist : [{ id: 22, cmd: "pwd", hits: 1 }];
          }
          if (cmd === "delete_history") {
            if (window.failDelete) return false;
            window.hist = window.hist.filter((h) => h.id !== args.id);
            return true;
          }
          if (cmd === "clear_history") {
            if (window.failDelete) throw new Error("clear");
            window.hist = [];
            return null;
          }
          return invoke(cmd, args);
        };
      });
      const pal = p.getByTestId("history-palette");
      const input = pal.locator(".hp-search input");
      const rows = pal.locator("#hp-results [role=option]");
      const folders = () => p.evaluate((k) => JSON.parse(localStorage.getItem(k) || "[]"), key);
      const press = (key) => p.keyboard.press(key);
      const open = async () => {
        await press("Alt");
        await input.waitFor();
      };
      const close = async () => {
        await press("Escape");
        await pal.waitFor({ state: "hidden" });
      };
      const action = (title) => pal.getByTitle(title, { exact: true }).click();
      const source = (scope) => pal.locator('[data-source="' + scope + '"]').click();
      const check = (msg) => console.log(engine.name(), "PASS", msg);
      const modelCheck = await p.evaluate(async () => {
        const { historyScopes, mergeEntries, expand } = await import("/src/terminal/historyModel.ts");
        const tab = (slot, user) => ({
          component: "termpane",
          config: { slot, command: ["ssh", "-p", "22", user + "@example.org"] },
        });
        const tree = (...children) => ({ layout: { children } });
        const result = historyScopes(1, 1, tree(tab(1, "dev"), tab(2, "ops")), [
          { id: 1 },
          { id: 2, termJson: tree(tab(3, "dev")) },
          { id: 3, locked: true, termJson: tree(tab(4, "dev")) },
        ]);
        const [merged] = mergeEntries([[{ id: 1, cmd: "pwd", hits: 1 }], [{ id: 2, cmd: "pwd", hits: 2 }]]);
        const { loadFolders, persistFolders, FavoriteConflict } = await import("/src/favorites.ts");
        const original = loadFolders();
        const updates = await Promise.allSettled(
          ["A", "B"].map((label) => persistFolders([...original, { id: label, name: label, items: [] }], original)),
        );
        const failed = updates.find((r) => r.status === "rejected");
        await persistFolders(original, loadFolders());
        return [
          result.workspace,
          result.host,
          merged.hits,
          failed?.reason instanceof FavoriteConflict,
          expand(
            "echo ${HOME} {name}",
            new Map([
              ["name", "ok"],
              ["HOME", "bad"],
            ]),
          ),
        ];
      });
      assert.deepEqual(modelCheck, [[1, 2], [1, 3], 3, true, "echo ${HOME} ok"]);
      check("SSH 账号隔离、锁定空间排除、次数聚合、并发写入拒绝旧快照、保留 Shell 变量");
      await p.waitForTimeout(600);
      const reads = await p.evaluate(() => window.historyReads || 0);
      srv.notifyHistory("1");
      await p.waitForFunction((before) => window.historyReads > before, reads);
      check("后端成功入库通知刷新补全");
      await open();
      await rows.first().waitFor();
      assert.equal(await input.evaluate((el) => el === document.activeElement), true);
      await p.evaluate(() => {
        window.running = { cmd: "python3 viewer.py model.xml", id: 0, hits: 0, running: true, usedAt: Date.now() };
      });
      srv.notifyHistory("1");
      await rows.filter({ hasText: "python3 viewer.py" }).locator("small").waitFor();
      assert.ok(!(await rows.first().innerText()).includes("×0"));
      await p.evaluate(() => { window.running = null; });
      srv.notifyHistory("1");
      await rows.filter({ hasText: "python3 viewer.py" }).waitFor({ state: "detached" });
      check("面板打开时实时显示运行中的指令，失败后撤回");
      srv.mark("1");
      await p.keyboard.type("git");
      await press("ArrowLeft");
      assert.equal(await input.evaluate((el) => el.selectionStart), 2);
      await input.dispatchEvent("compositionstart");
      await input.dispatchEvent("keydown", { key: "Enter", isComposing: true });
      await input.dispatchEvent("keydown", { key: "Escape", isComposing: true });
      await input.dispatchEvent("compositionend");
      await input.dispatchEvent("keydown", { key: "Enter", keyCode: 229 });
      assert.ok(await pal.isVisible());
      assert.equal(await input.inputValue(), "git");
      assert.equal(srv.inputSinceMark("1"), "");
      check("打开即搜索，左右移动光标，输入法组字与选词不触发插入");
      await action("保存到收藏夹");
      await pal.locator(".hp-tools [aria-pressed=true]").waitFor();
      assert.deepEqual((await folders())[0].items, ["git status --short"]);
      await action("管理收藏夹");
      await pal.locator(".hp-section button[title='新建收藏夹']").click();
      await pal.locator(".dialog-input").fill("日常开发");
      await press("Enter");
      await pal.locator("[data-history-dialog]").waitFor({ state: "hidden" });
      assert.equal((await folders()).length, 2);
      await source("all");
      await input.fill("");
      await rows.nth(1).click();
      await action("收藏夹");
      await pal.locator(".hp-destinations button").nth(1).click();
      await pal.locator("[data-history-dialog]").waitFor({ state: "hidden" });
      assert.deepEqual((await folders())[1].items, ["npm run build"]);
      await source("stars");
      assert.equal(await rows.count(), 2);
      await pal.locator("[data-folder]").last().click();
      await action("删除收藏夹");
      await press("Escape");
      await pal.locator("[data-history-dialog]").waitFor({ state: "hidden" });
      assert.equal((await folders()).length, 2);
      await source("all");
      await action("管理收藏夹");
      await input.fill("not-found");
      await press("ArrowDown");
      await press("Enter");
      assert.equal(await rows.count(), 0);
      assert.equal(srv.inputSinceMark("1"), "");
      await input.fill("pretty");
      await rows.first().click();
      assert.match(await pal.locator(".hp-preview code").innerText(), /HistoryOverlay.tsx/);
      assert.equal(srv.inputSinceMark("1"), "");
      check("首次收藏、指定目录、去重、取消删除、空结果与长命令预览");
      await input.fill("docker up");
      assert.match(await rows.first().innerText(), /docker compose/);
      await input.fill("dcu");
      assert.match(await rows.first().innerText(), /docker compose/);
      await press("Tab");
      const dialog = pal.locator("[data-history-dialog]");
      await dialog.locator("textarea").fill("echo {host} {port} {host}");
      await dialog.getByPlaceholder("名称").fill("服务地址");
      await dialog.getByPlaceholder("备注").fill("环境配置");
      await dialog.getByRole("checkbox").check();
      assert.ok(await dialog.locator(".hp-insert").isDisabled());
      await dialog.getByText("保存到收藏夹", { exact: true }).click();
      await dialog.waitFor({ state: "hidden" });
      await input.fill("环境配置");
      await press("Enter");
      await dialog.getByLabel("host", { exact: true }).fill("example.org");
      await dialog.getByLabel("port", { exact: true }).fill("443");
      assert.match(await dialog.innerText(), /example.org 443 example.org/);
      if (shots) await p.screenshot({ path: "/tmp/nex-editor-" + engine.name() + ".png" });
      await press("Escape");
      assert.equal(srv.inputSinceMark("1"), "");
      await input.fill("服务地址");
      await press("Control+d");
      await rows.first().waitFor({ state: "hidden" });
      await pal.getByText("撤销", { exact: true }).click();
      await rows.first().waitFor();
      await press("Control+d");
      await rows.first().waitFor({ state: "hidden" });
      check("多关键词与缩写、编辑模板、参数校验、备注搜索、快捷收藏及撤销");
      await input.fill("");
      await action("管理收藏夹");
      await pal.getByText("导出", { exact: true }).click();
      await dialog.locator(".hp-insert").click();
      await dialog.waitFor({ state: "hidden" });
      const exported = await p.evaluate(() => window.exported);
      assert.equal(JSON.parse(exported).folders.length, 2);
      const importJson = (body) =>
        pal
          .locator("input[type=file]")
          .setInputFiles({ name: "test.json", mimeType: "application/json", buffer: Buffer.from(body) });
      await importJson("invalid");
      await pal.getByText(/导入失败/).waitFor();
      await importJson(exported);
      await dialog.locator(".hp-insert").click();
      await dialog.waitFor({ state: "hidden" });
      assert.equal((await folders())[0].items.length, 1);
      assert.equal((await folders()).length, 2);
      await action("管理收藏夹");
      check("明文导出确认、非法文件拒绝、导入去重");
      await close();
      await p.evaluate(() => {
        window.original = window.hist;
        window.hist = Array.from({ length: 10000 }, (_, i) => ({ id: i + 1, cmd: "echo item-" + i, hits: 1 }));
      });
      await open();
      await rows.first().waitFor();
      assert.ok((await rows.count()) <= 24);
      await pal.locator("#hp-results").evaluate((el) => (el.scrollTop = el.scrollHeight));
      await pal.getByText("echo item-9999", { exact: true }).waitFor();
      await input.fill("item-9888");
      assert.equal(await rows.count(), 1);
      await close();
      await p.evaluate(() => {
        window.hist = window.original;
      });
      check("一万条记录滚动到底部并搜索，最多挂载 24 条");
      await p.keyboard.type("git ");
      await open();
      await rows.first().waitFor();
      await press("Enter");
      await dialog.getByText(/已有输入/).waitFor();
      await press("Escape");
      await close();
      await press("Control+c");
      await press("Control+u");
      await p.keyboard.type("repl");
      await press("Enter");
      await p.waitForTimeout(200);
      assert.equal(srv.mode("1"), "repl");
      await open();
      await rows.first().waitFor();
      await press("Enter");
      await pal.getByText(/请先返回 Shell/).waitFor();
      await close();
      await press("Control+d");
      await p.waitForTimeout(300);
      await press("Control+c"); // 退出 REPL 后明确重置输入行
      await p.waitForTimeout(100);
      srv.mark("1");
      await open();
      await rows.first().waitFor();
      await p.evaluate(async () => {
        const r = await import("/src/terminal/registry.ts");
        r.broadcastEnabled.value = true;
        r.broadcastGroup.add(1);
      });
      await press("Enter");
      await pal.getByText(/关闭广播/).waitFor();
      await p.evaluate(async () => {
        const r = await import("/src/terminal/registry.ts");
        r.broadcastEnabled.value = false;
        r.broadcastGroup.clear();
      });
      assert.equal(srv.inputSinceMark("1"), "");
      check("已有输入、REPL、广播模式写入拦截");
      await input.fill("echo");
      await press("Enter");
      await pal.getByRole("alert").waitFor();
      assert.equal(srv.inputSinceMark("1"), "");
      await input.fill("");
      await press("ArrowDown");
      if (shots) {
        await p.mouse.move(10, 10);
        await p.waitForTimeout(200);
        await p.screenshot({ path: "/tmp/opennex-history-" + engine.name() + ".png" });
      }
      await p.keyboard.down("Enter");
      await pal.waitFor({ state: "hidden" });
      await p.keyboard.down("Enter");
      await p.keyboard.up("Enter");
      await p.waitForTimeout(140);
      assert.equal(srv.inputSinceMark("1"), "npm run build");
      assert.equal(await p.evaluate(() => document.activeElement.classList.contains("xterm-helper-textarea")), true);
      check("控制字符受限，回车只填入选中指令，不发换行，焦点回到终端");
      await open();
      await source("history");
      await p.evaluate(() => {
        window.failDelete = true;
      });
      await action("删除该记录");
      await pal.locator(".hp-delete").click();
      await pal.getByRole("alert").waitFor();
      assert.equal(await rows.count(), 10);
      await press("Escape");
      await p.evaluate(() => {
        window.failDelete = false;
      });
      await action("清空当前终端的历史指令");
      await press("Enter"); // 默认焦点为取消
      assert.equal(await rows.count(), 10);
      await action("清空当前终端的历史指令");
      await pal.locator(".hp-delete").click();
      await rows.first().waitFor({ state: "hidden" });
      await source("all");
      assert.equal(await rows.count(), 2);
      await close();
      await p.evaluate(() => {
        window.failRead = true;
      });
      await open();
      await pal.getByRole("alert").waitFor();
      await p.evaluate(() => {
        window.failRead = false;
      });
      await pal.getByText("重试", { exact: true }).click();
      await pal.getByRole("alert").waitFor({ state: "hidden" });
      await close();
      check("删除失败保留记录、清空默认取消、收藏独立保留、读取失败可重试");
      await open();
      await press("Control+Shift+P");
      await pal.waitFor({ state: "hidden" });
      await p.getByPlaceholder("搜索操作…").waitFor();
      await press("Alt");
      assert.ok(!(await pal.isVisible()));
      await press("Escape");
      await p.locator(".xterm-screen").first().click();
      await open();
      await press("Alt");
      await pal.waitFor({ state: "hidden" });
      check("应用操作与历史指令面板互斥，轻点 Alt 可以再次关闭");
      await p.click('[title="终端分屏"]');
      await p.click(".preferred");
      await p.locator('[data-term-slot="2"] .xterm-screen').click();
      await p.waitForTimeout(400);
      await open();
      assert.match(await pal.locator(".hp-target").innerText(), /2/);
      await source("history");
      await pal.locator("select").selectOption("workspace");
      assert.match(await pal.locator("option[value=workspace]").innerText(), /2/);
      await rows.first().waitFor();
      await pal.locator("select").selectOption("host");
      await rows.first().waitFor();
      assert.equal(await rows.count(), 1);
      await source("all");
      await rows.first().waitFor();
      check("主机和工作空间范围");
      await input.fill("pwd");
      await press("Control+Tab");
      assert.equal(await input.inputValue(), "pwd");
      srv.mark("1");
      srv.mark("2");
      await press("Enter");
      await p.waitForTimeout(200);
      assert.equal(srv.inputSinceMark("1"), "");
      assert.equal(srv.inputSinceMark("2"), "pwd");
      await open();
      await p.setViewportSize({ width: 800, height: 560 });
      await p.waitForTimeout(200);
      const box = await pal.boundingBox();
      assert.ok(box && box.x >= 0 && box.y >= 0 && box.x + box.width <= 800 && box.y + box.height <= 560);
      await p.locator('[data-term-slot="1"] .xterm-screen').click({ position: { x: 2, y: 2 } });
      await pal.waitFor({ state: "hidden" });
      await open();
      await p.evaluate(() => (window.__opennexCursorDebug.focusedSlot.value = 2));
      await pal.waitFor({ state: "hidden" });
      await p.locator('[data-term-slot="2"] .xterm-screen').click();
      await open();
      srv.reset("2");
      await p.waitForTimeout(200);
      await press("Enter");
      await pal.getByRole("alert").waitFor();
      assert.ok(await pal.isVisible());
      check("分屏隔离、窗口缩放、外部点击、目标变化及断开连接");
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
    for (const id of ["1", "2"]) srv.reset(id);
  }
} finally {
  await srv.close();
}
