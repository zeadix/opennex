/** 终端默认字体栈。JetBrains Mono 随包内置,是拉丁主字体;第二位是同样随包
 *  内置的 "OpenNex CJK"(Maple Mono CN 子集):补中文、日文假名、箭头/对勾等
 *  符号,步进与 JBM 严格成 1:2,三个系统拿到的字形完全一致。其后的系统字体
 *  只兜底子集没覆盖到的字(繁体、生僻字、韩文),字形是否对齐网格由画布渲染
 *  器逐格拷贝保证,这个栈只决定"缺的字形从哪个字体取"。 */
export const TERM_CJK_FAMILY = "OpenNex CJK";

export const DEFAULT_TERM_FONT =
  '"JetBrains Mono", "OpenNex CJK", "Cascadia Code", "Fira Code", "DejaVu Sans Mono", Menlo, Consolas, ' +
  '"Noto Sans Mono CJK SC", "Sarasa Mono SC", "Maple Mono NF CN", "PingFang SC", ' +
  '"Microsoft YaHei", ui-monospace, monospace';

/** 保留自选字体的原生常规和粗体，仅调整内置字体栈。 */
export function terminalFontOptions() {
  const fontFamily = getComputedStyle(document.documentElement).getPropertyValue("--mono").trim() || DEFAULT_TERM_FONT;
  const builtin = fontFamily === DEFAULT_TERM_FONT;
  return {
    fontFamily,
    fontWeight: builtin ? 300 : 400,
    fontWeightBold: builtin ? 500 : 700,
  };
}

/** 首次输出前同时加载普通文本和 ANSI 粗体，防止画布缓存临时回退字形。 */
export async function preloadTermFonts(size: number): Promise<void> {
  if (!document.fonts?.load) return;
  const { fontFamily, fontWeight, fontWeightBold } = terminalFontOptions();
  await Promise.allSettled([fontWeight, fontWeightBold].map(weight =>
    document.fonts.load(`${weight} ${size}px ${fontFamily}`, "W中→✓")
  ));
}
