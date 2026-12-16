// 实际工作台 + 模拟系统目录，覆盖同路径的两个 WSL 发行版及终端启动参数。
import assert from "node:assert/strict";
import { chromium, webkit } from "playwright";
import { startFakePtyServer } from "./lib/fake-pty-server.mjs";

const port = 19994;
const server = await startFakePtyServer({ port, seed: true });
const profiles = [
  { name: "bash", program: "/bin/bash", args: ["-l"] },
  { name: "sh", program: "/bin/sh", args: ["-l"] },
  { name: "PowerShell", program: "powershell.exe", args: ["-NoLogo"] },
  { name: "CMD", program: "cmd.exe", args: [] },
  ...["Ubuntu", "Debian"].map(name => ({ name: "WSL · " + name, program: "wsl.exe", args: ["-d",name] })),
];
try {
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 1024, height: 640 } });
      page.setDefaultTimeout(6000);
      const errors = [];
      page.on("pageerror", e => errors.push(e.message));
      await page.addInitScript(shells => {
        localStorage.setItem("opennex-hints-v1","1");
        window.__shells = shells;
      }, profiles);
      await page.goto("http://localhost:" + (process.env.HARNESS_PORT || 5185) + "/test-tui.html?wsport=" + port);
      await page.waitForFunction(() => window.__starts);
      const click = selector => page.locator(selector).first().click();
      const choose = text => page.locator(".work-dropdown").getByText(text,{exact:true}).click();
      await page.evaluate(() => document.fonts.ready);
      for (const [width, zoom] of [[1024, 1.25], [900, 1], [821, 1]]) {
        await page.locator(".work-top").evaluate((bar, scale) => {
          bar.parentElement.style.zoom = scale;
        }, zoom);
        await page.setViewportSize({width, height:640});
        if (width < 1000) {
          await click('.work-brand[data-rail="true"] > .icon-btn');
          await page.locator(".brand-menu strong").waitFor();
        }
        const fits = await page.locator(".brand-menu").evaluate(button => {
          const text = button.querySelector("strong");
          const arrow = button.querySelector("svg").getBoundingClientRect();
          const rect = text.getBoundingClientRect();
          const toggle = button.parentElement.querySelector(".icon-btn").getBoundingClientRect();
          return rect.width > 0 && text.scrollWidth <= text.clientWidth &&
            rect.right + 4 <= arrow.left && arrow.width > 0 && arrow.right < toggle.left;
        });
        assert.ok(fits, "OpenNex 标题应完整显示且与箭头分开 " + width);
      }
      await page.setViewportSize({width:1024, height:640});
      await click(".theme-menu > button");
      await choose("OpenNex Light");
      await page.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue("--term-background").trim() === "#ffffff");
      await page.waitForFunction(() => getComputedStyle(document.querySelector(".term-host")).backgroundColor === "rgb(255, 255, 255)");
      await click(".work-new");
      await page.locator(".shell-choice").first().waitFor();
      assert.equal(await page.locator(".shell-choice").count(), profiles.length);
      await page.locator(".picker-row").filter({hasText:"Debian"}).locator(".icon-btn").click();
      assert.match(await page.locator(".preferred").innerText(), /Debian/);
      if (process.env.SHOTS) await page.screenshot({path:"/tmp/work-picker.png"});
      await page.keyboard.press("Escape");
      await click('button[title="终端分屏"]');
      await page.locator(".shell-choice span").getByText("sh", { exact:true }).click();
      await page.waitForFunction(() => 2 in window.__starts);
      assert.deepEqual(await page.evaluate(() => window.__starts[2]), ["/bin/sh","-l"]);
      assert.equal(await page.locator(".term-dock .flexlayout__tabset").count(),2);
      await click(".term-dock button[aria-pressed=false]");
      await click(".term-dock button[aria-pressed=true]");
      await page.locator(".term-dock .term-host:visible").nth(1).waitFor();
      await click(".pane-new");
      await click(".preferred");
      await page.waitForFunction(() => 3 in window.__starts);
      assert.deepEqual(await page.evaluate(() => window.__starts[3]), ["wsl.exe","-d","Debian"]);
      await click('button[title="语言"]');
      await choose("English");
      await page.getByTitle("Language",{exact:true}).waitFor();
      if (process.env.SHOTS) await page.screenshot({path:"/tmp/work-split.png"});
      await click(".work-brand > .icon-btn");
      await page.locator('nav[data-rail="true"]').waitFor();
      await click(".theme-menu > button");
      await choose("One Dark");
      await page.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue("--term-background").trim() !== "#ffffff");
      await page.setViewportSize({width:800,height:560});
      for (const label of ["Deutsch","Français","日本語","Italiano","한국어","हिन्दी","繁體中文","中文"]) {
        await click(".theme-menu + .work-menu > button");
        await choose(label);
        assert.ok(await page.locator(".work-top").evaluate(el => el.scrollWidth <= el.clientWidth),label);
      }
      await page.reload();
      await page.waitForFunction(() => window.__starts);
      await click(".work-new");
      await page.locator(".preferred").waitFor();
      assert.match(await page.locator(".preferred").innerText(), /Debian/);
      await page.keyboard.press("Escape");
      await page.keyboard.press("Control+Shift+N");
      await page.waitForFunction(() => 4 in window.__starts);
      assert.deepEqual(await page.evaluate(() => window.__starts[4]), ["wsl.exe","-d","Debian"]);
      // 在独立工作区检查预设，不改写已经保存的分屏。
      await click(".brand-menu");
      await choose("工作空间");
      await choose("新建工作空间");
      await page.waitForFunction(() => document.querySelectorAll(".term-dock .term-host").length === 1);
      await click(".work-new");
      await click('[title="左一右二"]');
      await click(".preferred");
      await page.waitForFunction(() => document.querySelectorAll(".term-dock .term-host").length === 3);
      const panes = await page.locator(".term-dock .term-host").evaluateAll(elements =>
        elements.map(el => el.getBoundingClientRect().toJSON()).sort((a,b) => a.x-b.x || a.y-b.y));
      assert.ok(panes[0].width > panes[1].width && panes[0].height > panes[1].height);
      assert.equal(panes[1].x, panes[2].x);
      assert.ok(panes[1].bottom < panes[2].top);
      if (engine === webkit) {
        await click(".theme-menu > button");
        await choose("OpenNex Light");
      }
      const version = page.locator(".work-version");
      const updateWindow = page.getByRole("heading", {name:"软件更新", exact:true});
      await page.getByText("v0.1.73", {exact:true}).first().waitFor();
      assert.equal(await version.locator(".version-alert").count(),0);
      await page.evaluate(() => {
        const api = window.__TAURI_INTERNALS__;
        const invoke = api.invoke;
        api.invoke = async (cmd, args) => {
          if (cmd === "plugin:updater|check" && window.updateMode === "signed") {
            return {rid:1, version:"0.1.74", body:"新增: 新功能\n\nAdd: New feature"};
          }
          if (cmd === "plugin:updater|download_and_install") {
            args.onEvent.onmessage({event:"Started",data:{contentLength:100}});
            args.onEvent.onmessage({event:"Progress",data:{chunkLength:42}});
            return new Promise((_,reject)=>{window.failDownload=()=>reject("Download interrupted");});
          }
          const result = await invoke(cmd, args);
          if (cmd !== "check_update") return result;
          if (window.updateMode === "offline") throw Error("Offline");
          const changes = ["新增: 从工具栏查看版本并检查更新", "修复: 拖动分屏时长提示符重复显示", "修复: 保留手动停止的前台程序启动指令"];
          if (window.updateMode === "current") return {...result,currentChanges:changes};
          return {...result, updateAvailable:true, latest:"0.1.74",changes};
        };
      });
      await version.locator(".version-number").click();
      await updateWindow.waitFor();
      await page.keyboard.press("Escape");
      await updateWindow.waitFor({state:"hidden"});
      await version.locator(".version-alert").waitFor();
      assert.equal(await version.locator(".version-number").innerText(),"v0.1.73");
      assert.ok(await version.evaluate(el => el.getBoundingClientRect().right <= innerWidth));
      await page.setViewportSize({width:1280,height:800});
      await version.getByText("有更新",{exact:true}).click();
      await updateWindow.waitFor();
      await page.keyboard.press("Escape");
      await updateWindow.waitFor({state:"hidden"});
      await page.setViewportSize({width:800,height:640});
      await version.locator(".version-alert svg").click();
      await updateWindow.waitFor();
      await version.locator(".version-number").click();
      assert.equal(await updateWindow.count(),1);
      const dialog = page.locator(".update-page");
      const refresh = async mode => {
        await page.evaluate(value => {window.updateMode = value;},mode);
        await dialog.locator("footer button").first().click();
      };
      await dialog.locator("footer a").waitFor();
      await refresh("offline");
      await dialog.getByRole("alert").waitFor();
      assert.equal(await dialog.locator("footer a").count(),0);
      await refresh("current");
      await dialog.getByText("当前已是最新版本").waitFor();
      assert.equal(await dialog.locator("li").count(),3);
      await refresh("signed");
      const install = dialog.locator("button.primary");
      await install.waitFor();
      assert.equal(await dialog.locator("li").count(),3);
      if (process.env.SHOTS) await dialog.screenshot({path:"/tmp/opennex-update-"+engine.name()+".png"});
      await install.click();
      await dialog.locator('progress[value="42"]').waitFor();
      await version.click();
      assert.ok(await dialog.locator("footer button").first().isDisabled());
      await page.evaluate(()=>window.failDownload());
      await dialog.getByRole("alert").waitFor();
      await dialog.locator("footer a").waitFor();
      assert.deepEqual(errors, []);
      console.log(engine.name(), "工作台交互通过");
    } finally {
      await browser.close();
    }
  }
} finally {
  await server.close();
}
