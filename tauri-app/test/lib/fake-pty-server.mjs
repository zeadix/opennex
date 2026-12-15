// 测试后端:极简 WebSocket "PTY",模拟三类前台状态——
//   shell  提示符(应用应允许自动匹配)
//   tui    备用屏幕全屏 TUI(输入是对话,不是指令)
//   repl   不切备用屏幕的子程序(交互式解释器)
// 与真实 Rust 后端同样的约定:
//   - 连接后先发状态帧 {"type":"ptyState",...},再回放滚动缓冲尾部
//   - 状态变化时推状态帧
//   - 服务端→客户端:二进制帧 = 终端输出,文本帧 = 控制消息
import crypto from "node:crypto";
import net from "node:net";

const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

function frame(opcode, payload) {
  const len = payload.length;
  let head;
  if (len < 126) head = Buffer.from([0x80 | opcode, len]);
  else if (len < 65536) {
    head = Buffer.alloc(4);
    head[0] = 0x80 | opcode;
    head[1] = 126;
    head.writeUInt16BE(len, 2);
  } else {
    head = Buffer.alloc(10);
    head[0] = 0x80 | opcode;
    head[1] = 127;
    head.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([head, payload]);
}

/** 解析缓冲里的完整(客户端→服务端,带掩码)帧;返回 {frames, rest}。 */
export function parseFrames(buf) {
  const frames = [];
  let off = 0;
  for (;;) {
    if (buf.length - off < 2) break;
    const opcode = buf[off] & 0x0f;
    const masked = !!(buf[off + 1] & 0x80);
    let len = buf[off + 1] & 0x7f;
    let p = off + 2;
    if (len === 126) {
      if (buf.length - p < 2) break;
      len = buf.readUInt16BE(p);
      p += 2;
    } else if (len === 127) {
      if (buf.length - p < 8) break;
      len = Number(buf.readBigUInt64BE(p));
      p += 8;
    }
    const mk = masked ? 4 : 0;
    if (buf.length - p < mk + len) break;
    const payload = Buffer.from(buf.subarray(p + mk, p + mk + len));
    if (masked) {
      const key = buf.subarray(p, p + 4);
      for (let i = 0; i < payload.length; i++) payload[i] ^= key[i % 4];
    }
    frames.push({ opcode, payload });
    off = p + mk + len;
  }
  return { frames, rest: buf.subarray(off) };
}

export function startFakePtyServer({
  port = 19997,
  scrollbackCap = 512 * 1024,
  /** 预置一段仿真的命令记录(界面截图用,让终端看起来像在真实使用) */
  seed = false,
} = {}) {
  const sessions = new Map();
  let bigFiller = false;

  const sess = (id) => {
    if (!sessions.has(id)) {
      sessions.set(id, {
        id,
        mode: "shell",
        line: "",
        msgs: [],        // tui/repl 模式下按回车提交的内容
        rawIn: "",       // 收到的全部原始输入
        markIn: 0,       // rawIn 的"标记点"(读取自 mark 以来的输入)
        scrollback: seed && !sessions.has(id) ? Buffer.from(SEED) : Buffer.alloc(0),
        alt: false,
        fgShell: true,
        fgName: "",      // 稳定前台程序名(空 = shell 在前台),与真实后端的帧一致
        sockets: new Set(),
      });
    }
    return sessions.get(id);
  };

  const send = (s, data, { replay = true } = {}) => {
    if (replay) {
      s.scrollback = Buffer.concat([s.scrollback, data]);
      if (s.scrollback.length > scrollbackCap) {
        s.scrollback = s.scrollback.subarray(s.scrollback.length - scrollbackCap);
      }
    }
    for (const sock of s.sockets) sock.write(frame(0x2, data));
  };
  const sendState = (s) => {
    const json = JSON.stringify({
      type: "ptyState",
      alt: s.alt,
      fgShell: s.fgShell,
      fgName: s.fgName,
      atPrompt: s.fgShell && !s.alt,
    });
    for (const sock of s.sockets) sock.write(frame(0x1, Buffer.from(json)));
  };
  /** 后端「发布了稳定前台程序名」(标签自动命名的数据源);空串 = 回到 shell。 */
  const setFgName = (s, name) => {
    if (s.fgName === name) return;
    s.fgName = name;
    sendState(s);
  };
  const setState = (s, alt, fgShell) => {
    if (s.alt === alt && s.fgShell === fgShell) return;
    s.alt = alt;
    s.fgShell = fgShell;
    sendState(s);
  };

  const PROMPT = "user@h:~$ ";
  const P = "\x1b[1;32muser@h\x1b[0m:\x1b[1;34m~/proj/opennex\x1b[0m$ ";
  const SEED = [
    `${P}git status`,
    "\r\nOn branch dev",
    "\r\nYour branch is up to date with 'origin/dev'.",
    "\r\n",
    "\r\nChanges not staged for commit:",
    "\r\n  \x1b[31mmodified:   src/App.tsx\x1b[0m",
    "\r\n  \x1b[31mmodified:   src/terminal/TerminalPane.tsx\x1b[0m",
    "\r\n",
    `\r\n${P}npm run build`,
    "\r\n\x1b[32m✓\x1b[0m built in 2.03s",
    "\r\n",
    `${P}cargo test --lib`,
    "\r\nrunning 24 tests",
    "\r\n........................",
    "\r\n\x1b[32mtest result: ok.\x1b[0m 24 passed; 0 failed; 0 ignored",
    "\r\n",
    `${P}`,
  ].join("");
  const prompt = () => (seed ? P : PROMPT);
  const tuiFrame = () => {
    const w = 100;
    const bar = "─".repeat(w - 2);
    const out =
      `\x1b[1;36m┌${bar}┐\x1b[0m\r\n` +
      `\x1b[1;36m│\x1b[0m \x1b[1mFAKE TUI\x1b[0m${" ".repeat(w - 11)}\x1b[1;36m│\x1b[0m\r\n` +
      `\x1b[1;36m└${bar}┘\x1b[0m\r\n\r\n` +
      `  conversation area — what you type here is a CHAT MESSAGE, not a shell command\r\n\r\n` +
      `  > `;
    return out;
  };
  const enterTui = (s) => {
    s.mode = "tui";
    s.line = "";
    send(s, Buffer.from("\x1b[?1049h\x1b[H\x1b[2J\x1b[?25l"), { replay: true });
    if (bigFiller) {
      // 模拟长时间运行后输出量超过滚动缓冲上限:开头的 1049h 被挤出去
      send(s, Buffer.from("\x1b[H\x1b[2J"));
      const row = "scrollback filler line aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\r\n";
      send(s, Buffer.from(row.repeat(6000)));
    }
    send(s, Buffer.from("\x1b[H\x1b[2J" + tuiFrame()));
    setState(s, true, false);
  };
  const enterRepl = (s) => {
    s.mode = "repl";
    s.line = "";
    send(s, Buffer.from("\r\nPython 3.12.0 (fake REPL) — `Ctrl+D` to exit\r\n>>> "));
    setState(s, false, false);
  };
  const exitChild = (s) => {
    if (s.alt) send(s, Buffer.from("\x1b[?1049l\x1b[?25h"));
    s.mode = "shell";
    s.line = "";
    setFgName(s, "");
    send(s, Buffer.from(`\r\n${prompt()}`));
    setState(s, false, true);
  };

  /** 行编辑(三种模式通用):退格 / Ctrl+U 清行,并同步屏幕。 */
  const edit = (s, ch) => {
    if ((ch === "\x7f" || ch === "\b") && s.line) {
      s.line = s.line.slice(0, -1);
      send(s, Buffer.from("\b \b"));
      return true;
    }
    if (ch === "\x15" && s.line) {
      send(s, Buffer.from("\b \b".repeat(s.line.length)));
      s.line = "";
      return true;
    }
    return false;
  };

  const onInput = (s, data) => {
    s.rawIn += data;
    for (const ch of data) {
      if (s.mode === "shell") {
        if (ch === "\r") {
          if (s.line === "tui") {
            send(s, Buffer.from("\r\n"));
            enterTui(s);
          } else if (s.line === "repl") {
            send(s, Buffer.from("\r\n"));
            enterRepl(s);
          } else {
            send(s, Buffer.from(`\r\nran: ${s.line}\r\n${prompt()}`));
            s.line = "";
          }
        } else if (edit(s, ch)) {
          // 已处理
        } else if (ch >= " ") {
          s.line += ch;
          send(s, Buffer.from(ch));
        } else {
          send(s, Buffer.from(`^${String.fromCharCode(ch.charCodeAt(0) + 64)}`));
        }
      } else if (s.mode === "tui") {
        if (ch === "\r") {
          s.msgs.push(s.line);
          send(s, Buffer.from(`\r\n  [submitted] ${s.line}\r\n\r\n  > `));
          s.line = "";
        } else if (ch === "\x03") {
          exitChild(s);
        } else if (edit(s, ch)) {
          // 已处理
        } else if (ch >= " ") {
          s.line += ch;
          send(s, Buffer.from(ch));
        }
      } else {
        // repl
        if (ch === "\r") {
          s.msgs.push(s.line);
          if (s.line === "exit") {
            send(s, Buffer.from("\r\n"));
            exitChild(s);
          } else {
            send(s, Buffer.from(`\r\n>>> `));
          }
          s.line = "";
        } else if (ch === "\x04") {
          exitChild(s);
        } else if (edit(s, ch)) {
          // 已处理
        } else if (ch >= " ") {
          s.line += ch;
          send(s, Buffer.from(ch));
        }
      }
    }
  };

  const server = net.createServer((socket) => {
    let handshaken = false;
    let acc = Buffer.alloc(0);
    let s = null;
    socket.on("data", (d) => {
      acc = Buffer.concat([acc, d]);
      if (!handshaken) {
        const text = acc.toString("latin1");
        if (!text.includes("\r\n\r\n")) return;
        const m = /GET (\S+) HTTP/.exec(text);
        const url = new URL(m[1], "http://x");
        if (url.pathname !== "/ws") {
          socket.end("HTTP/1.1 404 Not Found\r\n\r\n");
          return;
        }
        const key = /Sec-WebSocket-Key: (.+)/.exec(text)[1].trim();
        socket.write(
          "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
            "Sec-WebSocket-Accept: " +
            crypto.createHash("sha1").update(key + GUID).digest("base64") +
            "\r\n\r\n",
        );
        handshaken = true;
        acc = acc.subarray(Buffer.byteLength(text.slice(0, text.indexOf("\r\n\r\n") + 4)));
        s = sess(url.searchParams.get("session") || "?");
        s.sockets.add(socket);
        // 与真实后端一致:先状态帧,后回放滚动缓冲尾部
        sendState(s);
        if (s.scrollback.length) socket.write(frame(0x2, s.scrollback));
      }
      const { frames, rest } = parseFrames(acc);
      acc = rest;
      for (const f of frames) {
        if (f.opcode === 0x2) onInput(s, f.payload.toString("utf8"));
        else if (f.opcode === 0x8) socket.end();
      }
    });
    socket.on("close", () => s && s.sockets.delete(socket));
    socket.on("error", () => {});
  });

  return new Promise((resolve) => {
    server.listen(port, "127.0.0.1", () =>
      resolve({
        sessions,
        setBigFiller: (v) => (bigFiller = v),
        /** 自 mark 以来该会话收到的原始输入(用于断言"没有多插东西") */
        inputSince: (id, mark = 0) => sess(id).rawIn.slice(mark),
        mark: (id) => (sess(id).markIn = sess(id).rawIn.length),
        inputSinceMark: (id) => {
          const x = sess(id);
          return x.rawIn.slice(x.markIn);
        },
        msgs: (id) => sess(id).msgs,
        line: (id) => sess(id).line,
        mode: (id) => sess(id).mode,
        notifyHistory: (id) => {
          const message = frame(0x1, Buffer.from(JSON.stringify({ type: "historyRecorded" })));
          for (const socket of sess(id).sockets) socket.write(message);
        },
        fgName: (id, name) => setFgName(sess(id), name),
        scrollbackHead: (id) => sess(id).scrollback.subarray(0, 40).toString("latin1"),
        /** 丢弃会话(下一轮从全新状态开始)。 */
        reset: (id) => {
          const x = sessions.get(id);
          if (x) for (const sock of x.sockets) sock.destroy();
          sessions.delete(id);
        },
        close: () => new Promise((r) => server.close(r)),
      }),
    );
  });
}
