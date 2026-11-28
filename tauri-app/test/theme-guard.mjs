// 对比度守卫回归:载入每套内置主题(含浅色)后,显示层的弱文字/次要文字/
// 强调色对三种表面底色的对比度必须 ≥4.5:1;原始主题值不被守卫改动。
// 另验证 applyTheme 后 :root 上的 CSS 变量确实被守卫值覆盖。
//
// 用法:node test/theme-guard.mjs   (需 vite 在 :5184)
import { webkit } from "playwright";

const HP = process.env.HARNESS_PORT || "5184";
const browser = await webkit.launch({ headless: true });
const page = await (await browser.newContext()).newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e).slice(0, 300)));

await page.goto(`http://localhost:${HP}/test-tui.html`, { waitUntil: "load" });

const result = await page.evaluate(async () => {
  const m = await import("/src/theme/themes.ts");
  const out = { failures: [], checks: 0, themes: [] };
  const fail = (msg) => out.failures.push(msg);

  // 1) 纯函数:黑白对比度 = 21(公式 sanity)
  const bw = m.contrastRatio("#ffffff", "#000000");
  out.checks++;
  if (Math.abs(bw - 21) > 0.1) fail(`contrastRatio(white,black)=${bw}, 应为 21`);

  // 2) 每套内置主题:守卫后三类颜色对所有表面 ≥ 4.5
  for (const th of m.THEMES) {
    const g = m.guardedColors(th.colors);
    const surfaces = [th.colors.bg, th.colors.bgPanel, th.colors.bgElevated, th.colors.bgHover];
    for (const [key, val] of Object.entries(g)) {
      for (const s of surfaces) {
        const c = m.contrastRatio(val, s);
        out.checks++;
        if (c < 4.5) fail(`${th.id} ${key} ${val} vs ${s} = ${c.toFixed(2)} < 4.5`);
      }
    }
    out.themes.push({
      id: th.id,
      dark: th.dark,
      faint: [th.colors.textFaint, g.textFaint],
      dim: [th.colors.textDim, g.textDim],
      accent: [th.colors.accent, g.accent],
    });
  }

  // 3) 守卫不改动原始主题常量
  const midnight = m.THEMES.find((t) => t.id === "midnight");
  out.checks++;
  if (midnight.colors.textFaint !== "#5f6a76") fail("THEMES 原始值被守卫污染");

  // 4) CSS 落地:applyTheme 后 :root 变量 = 守卫值。只用与页面当前 React
  //    state 一致的 midnight——App 监听 opennex-terminal-theme 事件会用
  //    自己 state 里的主题回写,外部切别的 id 会被盖回(应用内切换走的是
  //    React state,不受影响;浅色主题的实际落地由 ui-shots 浅色截图覆盖)。
  {
    const id = "midnight";
    m.applyTheme(id);
    const th = m.THEMES.find((t) => t.id === id);
    const g = m.guardedColors(th.colors);
    const cs = getComputedStyle(document.documentElement);
    for (const [key, cssVar] of [["textFaint", "--text-faint"], ["textDim", "--text-dim"], ["accent", "--accent"]]) {
      const applied = cs.getPropertyValue(cssVar).trim();
      out.checks++;
      if (applied.toLowerCase() !== g[key].toLowerCase())
        fail(`applyTheme(${id}) ${cssVar}=${applied}, 应为 ${g[key]}`);
    }
  }

  // 5) 浅色主题 paper:强调色被加深(变暗),弱文字被提亮
  const paper = m.THEMES.find((t) => t.id === "paper");
  const gp = m.guardedColors(paper.colors);
  out.checks++;
  const lum = (hex) => {
    const n = parseInt(hex.slice(1), 16);
    return ((n >> 16) & 255) * 0.2126 + ((n >> 8) & 255) * 0.7152 + (n & 255) * 0.0722;
  };
  if (lum(gp.accent) >= lum(paper.colors.accent)) fail("paper 强调色未被加深");
  if (lum(gp.textFaint) >= lum(paper.colors.textFaint)) fail("paper 弱文字未被加深(深色化)");

  return out;
});

for (const th of result.themes) {
  console.log(
    `${th.id.padEnd(12)} faint ${th.faint[0]}→${th.faint[1]}  dim ${th.dim[0]}→${th.dim[1]}  accent ${th.accent[0]}→${th.accent[1]}`,
  );
}
console.log(`checks: ${result.checks}`);
if (result.failures.length || errors.length) {
  console.log("FAILURES:\n" + [...result.failures, ...errors].join("\n"));
  process.exitCode = 1;
} else {
  console.log("theme-guard: all ok");
}
await browser.close();
