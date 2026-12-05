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

/** 终端挂载前预载回退字体。画布渲染器把字形栅格化进图集,字体到位前画进去
 *  的是回退字形;提前请求可让首屏就直接用上内置字体(字体只在本地,毫秒级)。 */
export function preloadTermFallback(): void {
  try {
    void document.fonts?.load?.(`16px "${TERM_CJK_FAMILY}"`, "中→✓");
  } catch {
    /* FontFaceSet 不可用:退回按需加载 */
  }
}
