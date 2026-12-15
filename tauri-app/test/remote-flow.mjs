import { chromium, webkit } from "playwright";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { startFakePtyServer } from "./lib/fake-pty-server.mjs";
const base = "http://localhost:" + (process.env.HARNESS_PORT || 5185);
const server = await startFakePtyServer({ port: 19993, seed: true });
try {
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch();
    try {
      const errors = [];
      const page = await browser.newPage({ viewport: { width: 1340, height: 812 } });
      page.setDefaultTimeout(5500);
      page.on("pageerror", (e) => errors.push(e.message));
      await page.addInitScript(
        (theme) => {
          localStorage.setItem("opennex-hints-v1", "1");
          localStorage.setItem("opennex-theme", theme);
        },
        engine === chromium ? "paper" : "one-dark",
      );
      await page.goto(base + "/test-tui.html?wsport=19993");
      await page.locator(".xterm-screen").first().waitFor();
      await page.evaluate(() => {
        const ipc = window.__TAURI_INTERNALS__,
          old = ipc.invoke;
        const idle = { state: "idle", port: 8422, lanIp: "192.168.1.20" };
        window.current = idle;
        window.changes = [];
        ipc.invoke = async (cmd, args) => {
          if (cmd === "remote_info") return window.current;
          if (cmd === "remote_start") {
            window.changes.push(args);
            return (window.current = {
              ...idle,
              ...args,
              mode: args.wan ? "wan" : "lan",
              state: args.wan ? "starting" : "ready",
              url: "http://192.168.1.20:8422/remote?k=demo",
            });
          }
          if (cmd === "remote_stop") {
            window.current = idle;
            return;
          }
          return old(cmd, args);
        };
      });
      const open = page.locator(".work-tools [aria-label=远程控制]");
      await open.click();
      const panel = page.locator("[data-toolpanel=remote]");
      const click = (t) => panel.getByText(t, { exact: true }).click();
      await panel.locator(".remote-primary:enabled").waitFor();
      await page.waitForTimeout(500);
      await page.screenshot({ path: "/tmp/nex-remote-" + engine.name() + ".png" });
      assert.equal(await panel.locator("img").count(), 0);
      await click("开始共享");
      await panel.locator("img").waitFor();
      assert.equal(await page.evaluate(() => window.current.readonly), true);
      assert.deepEqual(await page.evaluate(() => window.current.slots), ["1"]);
      assert(!(await panel.innerText()).includes("?k="));
      await page.screenshot({ path: "/tmp/nex-share-" + engine.name() + ".png" });
      await click("隐藏二维码");
      assert.equal(await panel.locator("img").count(), 0);
      await click("显示二维码");
      await panel.locator("img").waitFor();
      await open.click();
      assert.equal(await panel.count(), 1);
      await click("停止共享");
      await click("广域网");
      await click("允许操作");
      await click("开始共享");
      await panel.locator("progress").waitFor();
      assert.equal(await page.evaluate(() => window.current.readonly), false);
      await page.evaluate(() =>
        Object.assign(window.current, {
          state: "ready",
          url: "https://demo.trycloudflare.com/remote?k=demo2",
          connections: 1,
        }),
      );
      await panel.getByText("已连接", { exact: true }).waitFor();
      await panel.locator("img").waitFor();
      await click("停止共享");
      await panel.locator(".remote-primary:enabled").waitFor();
      await click("开始共享");
      await panel.locator("progress").waitFor();
      await click("停止共享");
      await panel.locator(".remote-primary:enabled").waitFor();
      await click("开始共享");
      await panel.locator("progress").waitFor();
      await page.evaluate(() => Object.assign(window.current, { state: "failed", url: null }));
      await panel.getByRole("alert").getByText("重试").click();
      await panel.locator("progress").waitFor();
      await click("停止共享");
      await panel.locator(".remote-primary:enabled").waitFor();
      await page.evaluate(() => {
        window.current = { state: "idle", port: 8422, lanIp: null };
      });
      await click("局域网");
      await panel.getByTitle("刷新状态").click();
      await panel.getByRole("alert").waitFor();
      assert.ok(await panel.locator(".remote-primary").isDisabled());
      await page.evaluate(() => {
        window.current.lanIp = "192.168.1.20";
      });
      await panel.getByTitle("刷新状态").click();
      await click("开始共享");
      await panel.locator("img").waitFor();
      await page.keyboard.press("Control+Shift+l");
      await page.waitForFunction(() => window.current.state === "idle");
      console.log(engine.name(), "desk PASS");
      const mobile = await browser.newPage({
        viewport: { width: 390, height: 795 },
        locale: "zh-CN",
        colorScheme: engine === chromium ? "light" : "dark",
      });
      mobile.setDefaultTimeout(5000);
      mobile.on("pageerror", (e) => errors.push(e.message));
      await mobile.route("**/remote/**", async (route) => {
        const path = new URL(route.request().url()).pathname.split("/").pop();
        if (path === "sessions")
          return route.fulfill({
            json: {
              readonly: false,
              sessions: [
                { id: "1", name: "bash" },
                { id: "2", name: "zsh" },
              ],
            },
          });
        return route.fulfill({
          body: await readFile("src-tauri/remote/" + path),
          contentType: path.endsWith("js")
            ? "application/javascript"
            : path.endsWith("css")
              ? "text/css"
              : "text/html",
        });
      });
      await mobile.addInitScript(() => {
        window.inputs = [];
        window.WebSocket = class {
          static OPEN = 1;
          readyState = 1;
          constructor() {
            window.socket = this;
            setTimeout(() => {
              this.onopen?.();
              this.onmessage?.({data: JSON.stringify({type:"ptyState", cols:100, rows:32})});
              this.onmessage?.({
                data: new TextEncoder().encode(
                  "dev@workstation:~/opennex$ git status\r\nOn branch dev\r\nYour branch is up to date.\r\n\r\nnothing to commit, working tree clean\r\n\r\ndev@workstation:~/opennex$ ",
                ).buffer,
              });
            }, 45);
          }
          send(data) {
            window.inputs.push(new TextDecoder().decode(data));
          }
          close() {
            this.readyState = 3;
            this.onclose?.();
          }
        };
      });
      await mobile.goto(base + "/remote/remote.html?k=demo");
      await mobile.locator("#status[data-live=true]").waitFor();
      await mobile.locator("select").selectOption("2");
      await mobile.locator("#status[data-live=true]").waitFor();
      await mobile.locator("select").selectOption("1");
      await mobile.locator("#status[data-live=true]").waitFor();
      const width = () => mobile.locator("#term .xterm-screen").evaluate(el => el.clientWidth);
      const wide = await width();
      assert.ok(wide > 390);
      await mobile.setViewportSize({width:330, height:480});
      await mobile.waitForTimeout(150);
      assert.equal(await width(), wide, "软键盘不能改变共享网格");
      await mobile.evaluate(() => window.socket.onmessage({data:JSON.stringify({type:"ptyState",cols:50,rows:22})}));
      assert.ok(Math.abs(await width() - wide/2) <= 1, "远端按桌面列数换行");
      await mobile.setViewportSize({width:390, height:795});
      await mobile.waitForTimeout(300);
      await mobile.screenshot({ path: "/tmp/nex-mobile-" + engine.name() + ".png" });
      await mobile.getByText("Tab", { exact: true }).click();
      await mobile.locator("#cmd").fill("pwd");
      await mobile.locator("#cmd").dispatchEvent("keydown", { key: "Enter", isComposing: true });
      await mobile.locator("#cmd").press("Enter");
      assert.deepEqual(await mobile.evaluate(() => window.inputs), ["\t", "pwd\r"]);
      await mobile.locator("#cmd").fill("draft");
      await mobile.evaluate(() => window.socket.close());
      assert.equal(await mobile.locator("#cmd").inputValue(), "draft");
      await mobile.locator("#retry").click();
      await mobile.locator("#status[data-live=true]").waitFor();
      await mobile.route("**/remote/sessions?*", (route) =>
        route.fulfill({ json: { readonly: true, sessions: [{ id: "1", name: "bash" }] } }),
      );
      await mobile.reload();
      await mobile.locator("#status[data-live=true]").waitFor();
      assert.equal(await mobile.locator("footer").isVisible(), false);
      assert.deepEqual(errors, []);
      console.log(engine.name(), "mobile PASS");
    } finally {
      await browser.close();
      server.reset("1");
    }
  }
} finally {
  await server.close();
}
