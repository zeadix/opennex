import { webkit } from "playwright";
const b = await webkit.launch({ headless: true });
const page = await (await b.newContext({ viewport: { width: 1280, height: 1600 } })).newPage();
await page.goto("https://github.com/zeadix/opennex/blob/dev/README.md", { waitUntil: "networkidle", timeout: 60000 }).catch(() => {});
await page.waitForTimeout(4000);
// 关掉可能的同意弹窗
for (const sel of ["button.js-cookie-consent-accept", "[data-testid='consent-banner-accept']"]) {
  try { await page.locator(sel).first().click({ timeout: 1500 }); } catch {}
}
await page.screenshot({ path: "/tmp/readme-top.png" });
// 滚到「界面一览」
const anchor = page.locator("h2", { hasText: "界面一览" }).first();
try { await anchor.scrollIntoViewIfNeeded({ timeout: 8000 }); } catch {}
await page.waitForTimeout(1500);
await page.screenshot({ path: "/tmp/readme-shots1.png" });
await page.mouse.wheel(0, 1400);
await page.waitForTimeout(1500);
await page.screenshot({ path: "/tmp/readme-shots2.png" });
console.log("done");
await b.close();
