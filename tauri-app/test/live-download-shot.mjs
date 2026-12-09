import { webkit } from "playwright";
const b = await webkit.launch({ headless: true });
const page = await (await b.newContext({ viewport: { width: 1100, height: 900 } })).newPage();
await page.goto("https://opennex.zeadix.com/zh/download/", { waitUntil: "load" });
await page.waitForTimeout(5000);
const cards = page.locator(".plat");
const n = await cards.count();
for (let i = 0; i < n; i++) {
  await cards.nth(i).scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
}
await page.screenshot({ path: "/tmp/live-download.png", fullPage: false });
console.log("cards:", n);
await b.close();
