import type { FitAddon } from "@xterm/addon-fit";
import type { IBufferCell, Terminal } from "@xterm/xterm";
import { CanvasAddon } from "@xterm/addon-canvas";

/** 「底色延伸」用到的终端主题色(与 readTerminalTheme 同源)。 */
export interface EdgeTheme {
  background: string;
  ansi: string[];
}

// xterm 自带的 16 色缺省值:主题没给出某个下标时用它。
const ANSI_FALLBACK = [
  "#2e3436", "#cc0000", "#4e9a06", "#c4a000", "#3465a4", "#75507b", "#06989a", "#d3d7cf",
  "#555753", "#ef2929", "#8ae234", "#fce94f", "#729fcf", "#ad7fa8", "#34e2e2", "#eeeeec",
];

function paletteCss(n: number, theme: EdgeTheme): string {
  if (n < 16) return theme.ansi[n] ?? ANSI_FALLBACK[n];
  if (n < 232) {
    const i = n - 16;
    const v = [0, 95, 135, 175, 215, 255];
    return `rgb(${v[(i / 36) | 0]},${v[((i / 6) | 0) % 6]},${v[i % 6]})`;
  }
  const c = 8 + (n - 232) * 10;
  return `rgb(${c},${c},${c})`;
}

/** 单元格最终显示的底色(反显时取前景色,与 xterm 的绘制规则一致)。 */
function cellBg(cell: IBufferCell, theme: EdgeTheme): string {
  const inverse = cell.isInverse();
  if (inverse) {
    if (cell.isFgRGB()) return `#${cell.getFgColor().toString(16).padStart(6, "0")}`;
    if (cell.isFgPalette()) return paletteCss(cell.getFgColor(), theme);
    return theme.background;
  }
  if (cell.isBgRGB()) return `#${cell.getBgColor().toString(16).padStart(6, "0")}`;
  if (cell.isBgPalette()) return paletteCss(cell.getBgColor(), theme);
  return theme.background;
}

export interface RendererHandle {
  /** 画布渲染器是否生效(false = 仍在 DOM 渲染器上)。 */
  canvas: boolean;
  /** 字体加载完成后调用:字形图集里可能已缓存了回退字体的字形。 */
  fontsLoaded: () => void;
}

/**
 * 切到画布渲染器。xterm 5.5 的核心包只带 DOM 渲染器——它把整行文字交给
 * 浏览器排版,回退字体(中文、箭头、制表符)的步进与单元格不一致时,后面
 * 的字符整体偏移,表格就撕裂了。画布渲染器逐格拷贝字形(网格天然锁定),
 * 盒线/块元素由程序绘制,不依赖任何系统字体。初始化失败则留在 DOM 渲染器。
 */
export function installRenderer(term: Terminal): RendererHandle {
  try {
    const addon = new CanvasAddon();
    term.loadAddon(addon);
    return {
      canvas: true,
      fontsLoaded: () => {
        try {
          addon.clearTextureAtlas();
        } catch {
          /* 图集已随终端释放 */
        }
      },
    };
  } catch {
    return { canvas: false, fontsLoaded: () => {} };
  }
}

let measureCtx: CanvasRenderingContext2D | null = null;

/**
 * 画布渲染器的格宽只能取整数设备像素(xterm 默认向下取整)。JetBrains
 * Mono 的 0.6em 字宽在多数字号下不是整数(16px → 9.6px),直接向下取整
 * 会让字距比字体设计值紧 6%;这里离哪个整数近就取哪个(需要进位时
 * letterSpacing=1,它同样按整数设备像素生效)。只在画布渲染器下调用:
 * DOM 渲染器按字体真实步进排版,加字距反而变松。
 */
export function tuneCellWidth(term: Terminal, canvas: boolean): void {
  if (!canvas) return;
  let dev: number | null = null;
  try {
    measureCtx ??= document.createElement("canvas").getContext("2d");
    if (measureCtx) {
      measureCtx.font = `${term.options.fontWeight} ${term.options.fontSize}px ${term.options.fontFamily}`;
      dev = measureCtx.measureText("W").width * (window.devicePixelRatio || 1);
    }
  } catch {
    dev = null;
  }
  const spacing = dev !== null && dev - Math.floor(dev) >= 0.5 ? 1 : 0;
  if (term.options.letterSpacing !== spacing) term.options.letterSpacing = spacing;
}

/** 让 FitAddon 按容器全宽计算列数(默认会把滚动条宽度扣掉,macOS 上扣 15px)。 */
export function dropScrollbarAllowance(term: Terminal): void {
  try {
    const core = (term as unknown as { _core?: { viewport?: { scrollBarWidth: number } } })._core;
    if (core?.viewport) core.viewport.scrollBarWidth = 0;
  } catch {
    /* 私有路径缺失:保持 xterm 默认 */
  }
}

/**
 * 画布像素缓冲守护。xterm 用 ResizeObserver 的 devicePixelContentBoxSize
 * 同步各层 canvas 的像素尺寸;Chromium 在部分环境下把它回报成 CSS 像素
 * (实测:缩放模拟,如无头测试),画布被缩到 1/4 而绘制坐标仍是设备像素——
 * 终端只剩左上角、放大四倍。这里在尺寸写入后校对:像素缓冲应等于 CSS 尺寸
 * × 设备像素比,明显不符就纠正并重绘;引擎回报正确时什么都不做。
 */
export function guardCanvasBacking(term: Terminal, host: HTMLElement): () => void {
  const screen = host.querySelector<HTMLElement>(".xterm-screen");
  if (!screen || typeof MutationObserver === "undefined") return () => {};
  const fix = (c: HTMLCanvasElement, prop: "width" | "height", dpr: number, zoom: number): boolean => {
    const css = parseFloat(c.style[prop]);
    if (!(css > 0)) return false;
    const want = Math.round(css * dpr * zoom);
    // CSS 尺寸是设备尺寸 / DPR 后取整的,回乘允许 1 个设备像素的出入。
    if (Math.abs(c[prop] - want) <= Math.max(1, dpr)) return false;
    c[prop] = want;
    return true;
  };
  let queued = false;
  const check = () => {
    queued = false;
    const dpr = window.devicePixelRatio || 1;
    // 祖先若带 CSS zoom,样式里的 px 与屏幕上的设备像素还差一个缩放系数。
    const zoom = screen.offsetWidth > 0 ? screen.getBoundingClientRect().width / screen.offsetWidth : 1;
    let fixed = false;
    for (const c of screen.querySelectorAll("canvas")) {
      fixed = fix(c, "width", dpr, zoom) || fixed;
      fixed = fix(c, "height", dpr, zoom) || fixed;
    }
    if (fixed) term.refresh(0, term.rows - 1);
  };
  // 尺寸写入发生在 xterm 的 ResizeObserver 回调里;MutationObserver 回调作为
  // 微任务紧随其后执行,赶在下一帧绘制之前。
  const observer = new MutationObserver(() => {
    if (queued) return;
    queued = true;
    queueMicrotask(check);
  });
  observer.observe(screen, { attributes: true, attributeFilter: ["width", "height"], subtree: true });
  return () => {
    observer.disconnect();
  };
}

function fitBacking(canvas: HTMLCanvasElement, dpr: number): void {
  const r = canvas.getBoundingClientRect();
  const w = Math.max(0, Math.round(r.width * dpr));
  const h = Math.max(0, Math.round(r.height * dpr));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
}

/**
 * 余量延伸:容器的宽高一般不是格宽的整数倍,网格右边/下边会剩出不足一
 * 格的空隙。把最后一列/最后一行单元格的底色延伸过去(Ghostty 的
 * window-padding-color=extend 同款):全屏 TUI(opencode/vim/htop)自带的
 * 底色因此一直铺到容器边缘,不再露出一条终端底色;shell 下最后一列是
 * 默认底色,看起来与原来无异。网格本身保持完全均匀。
 */
export function createEdgeFill(term: Terminal, host: HTMLElement, getTheme: () => EdgeTheme) {
  const right = host.appendChild(document.createElement("canvas"));
  const bottom = host.appendChild(document.createElement("canvas"));
  for (const c of [right, bottom]) {
    c.setAttribute("aria-hidden", "true");
    c.style.pointerEvents = "none";
  }
  right.style.cssText += "position:absolute;top:0;right:0;height:100%";
  bottom.style.cssText += "position:absolute;left:0;bottom:0;width:100%";
  const rc = right.getContext("2d");
  const bc = bottom.getContext("2d");
  const screen = host.querySelector<HTMLElement>(".xterm-screen");
  let cell: IBufferCell | undefined;

  const paint = () => {
    // 隐藏中的终端(非活动标签,display:none)没有几何可言;重新可见时 xterm 会
    // 触发重绘,届时再画。
    if (!screen || !rc || !bc || host.offsetWidth === 0 || host.offsetHeight === 0) return;
    const hostW = host.offsetWidth;
    const hostH = host.offsetHeight;
    // <canvas> 是替换元素:不会靠 left/right 自动拉伸,宽高必须显式给出,
    // 否则按固有尺寸 300×150 布局(并把像素缓冲越撑越大)。用比例定位:
    // 宿主若被 CSS zoom 缩放,px 值与 offset* 的口径不一致。
    right.style.width = `${(1 - (screen.offsetLeft + screen.offsetWidth) / hostW) * 100}%`;
    bottom.style.height = `${(1 - (screen.offsetTop + screen.offsetHeight) / hostH) * 100}%`;
    const dpr = window.devicePixelRatio || 1;
    fitBacking(right, dpr);
    fitBacking(bottom, dpr);
    // 网格恰好铺满容器:没有余量可画。
    if (right.width === 0 && right.height === 0 && bottom.width === 0 && bottom.height === 0) return;

    const theme = getTheme();
    const buf = term.buffer.active;
    const cols = term.cols;
    const rows = term.rows;
    const top = buf.viewportY;
    const colorAt = (y: number, x: number): string => {
      const line = y >= 0 && y < buf.length ? buf.getLine(y) : undefined;
      if (!line) return theme.background;
      cell = line.getCell(Math.max(0, Math.min(x, cols - 1)), cell);
      return cell ? cellBg(cell, theme) : theme.background;
    };

    // 默认底色的格子 xterm 自己是不画的(背景图模式下终端底色半透明,直接透出
    // 下层);余量同理——只画带显式底色的段,其余保持透明,叠色层次才与网格一致。
    const isDefault = (c: string | null) => c === null || c === theme.background;
    // 右侧竖条:每一行取最后一列的底色。
    const sr = screen.getBoundingClientRect();
    const rr = right.getBoundingClientRect();
    const y0 = (sr.top - rr.top) * dpr;
    const rh = sr.height / rows * dpr;
    rc.clearRect(0, 0, right.width, right.height);
    let prev: string | null = null;
    let start = 0;
    for (let y = 0; y <= rows; y++) {
      const cur = y < rows ? colorAt(top + y, cols - 1) : null;
      if (cur === prev) continue;
      if (!isDefault(prev)) {
        rc.fillStyle = prev!;
        rc.fillRect(0, Math.round(y0 + start * rh), right.width, Math.round(y0 + y * rh) - Math.round(y0 + start * rh));
      }
      prev = cur;
      start = y;
    }

    // 底部横条:每一列取最后一行的底色;越过网格右缘的部分沿用最后一列。
    const br = bottom.getBoundingClientRect();
    const x0 = (sr.left - br.left) * dpr;
    const cw = sr.width / cols * dpr;
    bc.clearRect(0, 0, bottom.width, bottom.height);
    prev = null;
    start = 0;
    for (let x = 0; x <= cols; x++) {
      const cur = x < cols ? colorAt(top + rows - 1, x) : null;
      if (cur === prev) continue;
      if (!isDefault(prev)) {
        bc.fillStyle = prev!;
        bc.fillRect(Math.round(x0 + start * cw), 0, Math.round(x0 + x * cw) - Math.round(x0 + start * cw), bottom.height);
      }
      prev = cur;
      start = x;
    }
    // 网格右缘之外的角落:沿用最后一列的底色。
    if (cols > 0) {
      const corner = colorAt(top + rows - 1, cols - 1);
      if (!isDefault(corner)) {
        bc.fillStyle = corner;
        bc.fillRect(Math.round(x0 + cols * cw), 0, bottom.width - Math.round(x0 + cols * cw), bottom.height);
      }
    }
  };

  const disposables = [term.onRender(paint), term.onScroll(paint)];
  return {
    paint,
    dispose: () => {
      for (const d of disposables) d.dispose();
      right.remove();
      bottom.remove();
    },
  };
}

/**
 * Canvas 的 CSS 格宽是「整张画布取整后的宽 / 旧列数」。分数 DPR 下直接
 * 用它反推新列数，临界宽度会在相邻两列间振荡。用设备像素格尺寸做一次
 * 换算，避免结果依赖旧网格。DOM 渲染器仍交给原生 FitAddon。
 */
export function fitTerminal(
  term: Terminal,
  host: HTMLElement,
  fit: FitAddon,
  canvas: boolean,
  beforeResize: () => void,
) {
  const service = (term as any)._core?._renderService;
  const cell = service?.dimensions?.device?.cell;
  if (!canvas || !cell?.width || !cell?.height) {
    const next = fit.proposeDimensions();
    if (next && (next.cols !== term.cols || next.rows !== term.rows)) beforeResize();
    fit.fit();
    return;
  }
  const dpr = window.devicePixelRatio || 1;
  const cols = Math.max(2, Math.floor(host.clientWidth * dpr / cell.width));
  const rows = Math.max(1, Math.floor(host.clientHeight * dpr / cell.height));
  if (cols !== term.cols || rows !== term.rows) {
    beforeResize();
    service.clear();
    term.resize(cols, rows);
  }
}
