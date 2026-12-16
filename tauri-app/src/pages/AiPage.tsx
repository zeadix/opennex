import { useI18n, useLanguage } from "../i18n-context";
import { useEffect, useRef, useState, useSyncExternalStore, KeyboardEvent } from "react";
import {
  FiSend,
  FiCpu,
  FiPlay,
  FiSkipForward,
  FiPlus,
  FiTrash2,
  FiRefreshCw,
  FiClock,
  FiCommand,
  FiTerminal,
  FiSettings,
  FiServer,
  FiArrowUpRight,
  FiGitBranch,
  FiAlertCircle,
  FiShield,
  FiCheck,
  FiCopy,
  FiX,
} from "react-icons/fi";
import ToolPanel from "../components/ToolPanel";
import { assistantText } from "../locales/assistant";
import { copyToClipboard } from "../terminal/clipboard";
import { confirm } from "../confirm";
import { invoke } from "../terminal/tauri";
import { focusedSlot, sendTo, getFocusedSlot, subscribeFocusedSlot, insertCommand } from "../terminal/registry";
import { addAiTask, getAiTasks, removeAiTask, stopAllTasks, subscribeAiTasks } from "../aiTasks";
import { useAiChatState, setAiChatState, type AiChatState, type AiMsg, type PendingAction } from "../aiChatState";
import {
  AI_MODES,
  DEFAULT_MODEL_LIMIT_KTOKENS,
  budgetTokens,
  estimateTokens,
  fitMessages,
  nextAiMode,
  parseAiMode,
  type AiPermissionMode,
} from "../aiChat";

type Msg = AiMsg;

export interface AiSource {
  id: string;
  name: string;
  baseUrl: string;
  apiKey: string;
}

export interface AiModelRef {
  /** `${sourceId}::${model}` */
  id: string;
  sourceId: string;
  model: string;
  /** 该模型的上下文预算（k token）；缺省用 DEFAULT_MODEL_LIMIT_KTOKENS。 */
  limitKTokens?: number;
}

export interface AiConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  sources: AiSource[];
  models: AiModelRef[];
  activeModelId: string;
  /** AI 全局权限模式。 */
  permissionMode: AiPermissionMode;
}

const CFG_KEY = "opennex-ai";
const DEF_BASE = "https://api.openai.com/v1";

function normalizeAiConfig(raw: any): AiConfig {
  const c: AiConfig = {
    baseUrl: DEF_BASE,
    apiKey: "",
    model: "gpt-4o-mini",
    permissionMode: "ask",
    ...raw,
  };
  c.permissionMode = parseAiMode(c.permissionMode);
  // 迁移：旧的单源字段 → sources/models（保留兼容）。
  if (!Array.isArray(c.sources) || c.sources.length === 0) {
    c.sources = [
      {
        id: "default",
        name: c.baseUrl === DEF_BASE ? "OpenAI" : "API",
        baseUrl: c.baseUrl || DEF_BASE,
        apiKey: c.apiKey || "",
      },
    ];
  }
  if (!Array.isArray(c.models)) {
    const m = String(c.model || "gpt-4o-mini").trim();
    c.models = m ? [{ id: "default::" + m, sourceId: "default", model: m }] : [];
  }
  // 限额字段消毒：只保留正数；兼容上一版字段名 limitKChars（本就仅
  // 存在数小时，值语义一并迁移为 k token）。
  c.models = c.models.map((m: any) => {
    const raw = m.limitKTokens ?? m.limitKChars;
    return { ...m, limitKTokens: Number(raw) > 0 ? Number(raw) : undefined };
  });
  if (!c.activeModelId || !c.models.some((m) => m.id === c.activeModelId)) {
    c.activeModelId = c.models[0]?.id ?? "";
  }
  return c;
}

export function loadAiConfig(): AiConfig {
  try {
    return normalizeAiConfig(JSON.parse(localStorage.getItem(CFG_KEY) ?? "{}"));
  } catch {
    return normalizeAiConfig({});
  }
}
export function saveAiConfig(c: AiConfig) {
  localStorage.setItem(CFG_KEY, JSON.stringify(c));
}

export default function AiPage({ uiSnapshot }: { uiSnapshot?: () => unknown }) {
  const T = useI18n();
  const A = assistantText(useLanguage());
  const slot = useSyncExternalStore(subscribeFocusedSlot, getFocusedSlot);
  const draft = useRef<HTMLTextAreaElement>(null);
  const [copied, setCopied] = useState(-1);
  useEffect(() => {
    if (copied < 0) return;
    const id = window.setTimeout(() => setCopied(-1), 1400);
    return () => window.clearTimeout(id);
  }, [copied]);
  const [cfg, setCfg] = useState<AiConfig>(loadAiConfig);
  const persistCfg = (c: AiConfig) => {
    setCfg(c);
    saveAiConfig(c);
  };
  const [editing, setEditing] = useState(false);
  const [inserted, setInserted] = useState(-1);
  // 对话、草稿、计划与待确认队列放在模块级(aiChatState.ts):面板是常驻的
  // dock 标签页,拖到别的标签组 / 关掉再打开都会重挂载组件,这些状态要活得
  // 比组件久;请求在途时面板被收起,回复也照样留在这里。
  const chat = useAiChatState();
  const { messages, input, busy, agentPlan, agentStep, agentLog, tab, pendingSchedules } = chat;
  function update<K extends keyof AiChatState>(
    key: K,
    value: AiChatState[K] | ((prev: AiChatState[K]) => AiChatState[K]),
  ): void {
    setAiChatState((s) => ({
      [key]: typeof value === "function" ? (value as (p: AiChatState[K]) => AiChatState[K])(s[key]) : value,
    }));
  }
  const setInput = (v: string) => update("input", v);
  const setMessages = (v: Msg[]) => update("messages", v);
  const setBusy = (v: boolean) => update("busy", v);
  const setAgentPlan = (v: string[] | null) => update("agentPlan", v);
  const setAgentStep = (v: number | ((s: number) => number)) => update("agentStep", v);
  const setAgentLog = (v: string[] | ((s: string[]) => string[])) => update("agentLog", v);
  const setPendingSchedules = (v: PendingAction[] | ((s: PendingAction[]) => PendingAction[])) =>
    update("pendingSchedules", v);
  const setTab = (v: "chat" | "agent") => update("tab", v);
  const bottomRef = useRef<HTMLDivElement>(null);
  const aiTasks = useSyncExternalStore(subscribeAiTasks, getAiTasks);

  // ---- 权限模式（咨询 / 询问 / 自由） ------------------------------------
  // consult: 纯聊天，无任何终端/任务操作；ask: 关键操作需确认；
  // free: 全部直接执行。Shift+Tab 在面板内循环切换。
  const mode: AiPermissionMode = cfg.permissionMode;
  const setMode = (m: AiPermissionMode) => persistCfg({ ...cfg, permissionMode: m });
  const modeLabel = (m: AiPermissionMode) =>
    m === "consult" ? T.uModeConsult : m === "ask" ? T.uModeAsk : T.uModeFree;
  // 裸 Tab 不碰:它是键盘焦点移动键——以前在输入框里按 Tab 会把权限模式
  // 从「询问」切成「自由」(AI 的指令从此不再确认),等于误触解除保险。
  const onTabCycle = (e: KeyboardEvent) => {
    if (e.key === "Tab" && e.shiftKey && e.target === draft.current && !busy) {
      e.preventDefault();
      setMode(nextAiMode(mode));
    }
  };

  const activeModel = () => cfg.models.find((m) => m.id === cfg.activeModelId) ?? cfg.models[0] ?? null;
  const sourceOf = (m: AiModelRef | null | undefined) =>
    cfg.sources.find((s) => s.id === m?.sourceId) ?? cfg.sources[0] ?? null;

  // ---- AI 控制界面：解析回复中的 @@ACTION 指令并按权限模式执行 ----------
  // consult: 全部阻止（仅提示）；ask: 会操作终端的指令（runAt 延时单次、
  // addSchedule 周期）进待确认队列，其余无害指令直接执行；free: 全部直接执行。
  const pendingLabel = (p: PendingAction) =>
    p.kind === "once"
      ? `${A.once} · +${p.delaySec ?? 0}s · ${p.command}`
      : `${A.repeat} · ${p.everySec ?? 0}s · ${p.command}`;
  const runActions = (
    content: string,
    mode: AiPermissionMode,
  ): { display: string; executed: string[]; pending: PendingAction[] } => {
    const executed: string[] = [];
    const rest: string[] = [];
    const pending: PendingAction[] = [];
    let blocked = false;
    for (const line of content.split("\n")) {
      const t = line.trim();
      if (!t.startsWith("@@ACTION")) {
        rest.push(line);
        continue;
      }
      if (mode === "consult") {
        blocked = true;
        continue;
      }
      try {
        const a = JSON.parse(t.slice("@@ACTION".length).trim());
        const slot = a.slot === undefined || a.slot === null ? focusedSlot.value : Number(a.slot);
        if (a.action === "runAt" && a.command && Number(a.delaySec) >= 0) {
          const spec: PendingAction = {
            kind: "once",
            command: String(a.command),
            slot,
            delaySec: Number(a.delaySec),
          };
          if (mode === "ask") {
            pending.push(spec);
          } else {
            addAiTask(spec);
            executed.push(`✓ 已安排：${spec.delaySec}s 后向终端 ${spec.slot} 执行「${spec.command}」`);
          }
        } else if (a.action === "addSchedule" && a.command && Number(a.everySec) > 0) {
          const spec: PendingAction = {
            kind: "repeat",
            command: String(a.command),
            slot,
            everySec: Number(a.everySec),
          };
          if (mode === "ask") {
            pending.push(spec);
          } else {
            addAiTask(spec);
            executed.push(`✓ 已创建定时任务：每 ${spec.everySec}s 向终端 ${spec.slot} 执行「${spec.command}」`);
          }
        } else if (a.action === "stopSchedule" && a.taskId) {
          removeAiTask(String(a.taskId));
          executed.push(`✓ 已停止定时任务 ${a.taskId}`);
        } else if (a.action === "switchModel" && a.model) {
          const m = cfg.models.find(
            (x) => x.model === a.model || x.id === a.model || x.id.endsWith("::" + a.model),
          );
          if (m) {
            persistCfg({ ...cfg, activeModelId: m.id });
            executed.push(`✓ 已切换模型 ${m.model}`);
          } else {
            executed.push(`✗ 未找到模型 ${a.model}`);
          }
        }
      } catch {
        /* 忽略无法解析的指令行 */
      }
    }
    let display = rest.join("\n").trimEnd();
    if (blocked) display += (display ? "\n\n" : "") + `⚠ ${T.uBlockedByConsult}`;
    return { display, executed, pending };
  };

  const send = async () => {
    const text = input.trim();
    if (!text || busy) return;
    if (!activeModel()) {
      setEditing(true);
      return;
    }
    const next: Msg[] = [...messages, { role: "user" as const, content: text }];
    setMessages(next);
    setInput("");
    setBusy(true);
    try {
      const am = activeModel();
      const src = sourceOf(am);
      if (!am || !src) throw new Error(T.uConfigModel);
      // 界面快照 + 可用模型/任务/操作规范：让 AI 能理解并控制界面。
      const snap = typeof uiSnapshot === "function" ? uiSnapshot() : null;
      const sys = [
        "你是 OpenNex 终端管理器内置的 AI 助手，可以控制软件界面。",
        snap ? "当前界面状态(JSON)：" + JSON.stringify(snap) : "",
        "已添加模型：" + (cfg.models.map((m) => m.model).join(", ") || "无"),
        "当前任务：" +
          (aiTasks.length
            ? JSON.stringify(
                aiTasks.map((t) => ({
                  id: t.id,
                  kind: t.kind,
                  everySec: t.everySec,
                  runAtSec: t.runAtSec,
                  command: t.command,
                })),
              )
            : "无"),
        "要控制界面（延时执行、定时执行、停止任务、切换模型），在回复中用单独的行输出指令，每行一条，格式：",
        '@@ACTION {"action":"runAt","delaySec":5,"command":"top","slot":null}',
        '@@ACTION {"action":"addSchedule","everySec":20,"command":"ls","slot":null}',
        '@@ACTION {"action":"stopSchedule","taskId":"任务id"}',
        '@@ACTION {"action":"switchModel","model":"模型名"}',
        "runAt：延时单次执行，delaySec 秒后执行一次即自动移除。addSchedule：周期执行，每 everySec 秒一次直到停止。",
        "涉及多个时间点的编排（如「5 秒后启动 top，运行 3 秒停止，再过 3 秒打印当前目录」）时，必须按时间顺序拆成多条 runAt，delaySec 从现在起累加（例：5、8、11，命令依次为 top、q、pwd）。",
        "slot 为终端编号（null/省略 = 当前聚焦终端）。除指令行外，用用户的语言正常简洁回答；不要虚构执行结果。",
      ]
        .filter(Boolean)
        .join("\n");
      const reply = await invoke<string>("ai_chat", {
        baseUrl: src.baseUrl,
        apiKey: src.apiKey,
        model: am.model,
        // 上下文预算（按模型的 k token 限额，默认 150k）：system 永久
        // 保留，历史从最新往前整条装配，只发装得下的最近尾部。
        messages: [
          { role: "system", content: sys },
          ...fitMessages(next, 0, Math.max(budgetTokens(am.limitKTokens) - estimateTokens(sys), 0)),
        ],
      });
      const { display, executed, pending } = runActions(reply, mode);
      if (pending.length) setPendingSchedules((p) => [...p, ...pending]);
      const suffix = executed.length ? "\n\n" + executed.join("\n") : "";
      setMessages([...next, { role: "assistant" as const, content: display + suffix }]);
    } catch (e) {
      setMessages([...next, { role: "assistant" as const, content: `⚠ ${e}` }]);
    } finally {
      setBusy(false);
      bottomRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  };

  // ---- agent mode -------------------------------------------------------

  const planGoal = async () => {
    const goal = input.trim();
    if (!goal || busy) return;
    const am = activeModel();
    const src = sourceOf(am);
    if (!am || !src) return;
    setInput("");
    setBusy(true);
    setAgentPlan(null);
    setAgentStep(0);
    setAgentLog([T.uGoalLog.replace("{goal}", () => goal)]);
    try {
      const reply = await invoke<string>("ai_chat", {
        baseUrl: src.baseUrl,
        apiKey: src.apiKey,
        model: am.model,
        messages: [
          {
            role: "system",
            content:
              '你是终端命令规划器。根据用户目标输出一个 JSON 对象：{"commands": ["cmd1", "cmd2", ...]}。每个命令是单行 shell 命令，按执行顺序排列。只输出 JSON，不要其他内容。',
          },
          { role: "user", content: goal },
        ],
      });
      const parsed = JSON.parse(
        reply.replace(/^[\s\S]*?```json\s*|```[\s\S]*$/g, "").trim() || reply.slice(reply.indexOf("{")),
      );
      const cmds: string[] = Array.isArray(parsed.commands) ? parsed.commands : [String(parsed)];
      setAgentPlan(cmds);
      setAgentStep(0);
      setAgentLog((l) => [...l, T.uPlanSteps.replace("{count}", String(cmds.length))]);
    } catch (e) {
      setAgentLog((l) => [...l, `⚠ ${T.uPlanFailed}: ${e}`]);
    } finally {
      setBusy(false);
    }
  };

  const runStep = (cmd: string) => {
    sendTo(focusedSlot.value, new TextEncoder().encode(cmd + "\r"));
    setAgentLog((l) => [...l, `▶ ${cmd}`]);
    setAgentStep((s) => s + 1);
  };

  /** 自由模式专用：把剩余计划一次性全部执行（每条仍是逐条写入并回车）。 */
  const runAll = () => {
    if (!agentPlan) return;
    const remaining = agentPlan.slice(agentStep);
    for (const cmd of remaining) {
      sendTo(focusedSlot.value, new TextEncoder().encode(cmd + "\r"));
    }
    setAgentLog((l) => [...l, ...remaining.map((c) => `▶ ${c}`)]);
    setAgentStep((s) => s + remaining.length);
  };

  // ---- 模型源 / 模型管理（配置页） --------------------------------------
  const [fetching, setFetching] = useState<Record<string, boolean>>({});
  const [fetched, setFetched] = useState<Record<string, string[]>>({});
  const [fetchErr, setFetchErr] = useState<Record<string, string>>({});

  const setSource = (i: number, patch: Partial<AiSource>) =>
    setCfg((c) => ({ ...c, sources: c.sources.map((s, k) => (k === i ? { ...s, ...patch } : s)) }));

  const addSource = () =>
    setCfg((c) => ({
      ...c,
      sources: [
        ...c.sources,
        {
          id: "src-" + Date.now().toString(36),
          name: A.source + " " + (c.sources.length + 1),
          baseUrl: "http://localhost:11434/v1",
          apiKey: "",
        },
      ],
    }));

  const removeSource = (i: number) => {
    const sid = cfg.sources[i]?.id;
    setCfg((c) => ({
      ...c,
      sources: c.sources.filter((_, k) => k !== i),
      models: c.models.filter((m) => m.sourceId !== sid),
      activeModelId:
        cfg.activeModelId && cfg.models.some((m) => m.id === cfg.activeModelId && m.sourceId !== sid)
          ? c.activeModelId
          : (c.models.filter((m) => m.sourceId !== sid)[0]?.id ?? ""),
    }));
  };

  const fetchModelsFor = async (sourceId: string) => {
    const s = cfg.sources.find((x) => x.id === sourceId);
    if (!s) return;
    setFetching((m) => ({ ...m, [sourceId]: true }));
    setFetchErr((m) => ({ ...m, [sourceId]: "" }));
    try {
      const list = await invoke<string[]>("ai_models", { baseUrl: s.baseUrl, apiKey: s.apiKey });
      setFetched((prev) => ({ ...prev, [sourceId]: list }));
    } catch (e) {
      setFetchErr((prev) => ({ ...prev, [sourceId]: String(e) }));
    } finally {
      setFetching((m) => ({ ...m, [sourceId]: false }));
    }
  };

  const toggleModel = (sourceId: string, model: string) => {
    const id = sourceId + "::" + model;
    const has = cfg.models.some((m) => m.id === id);
    const models = has ? cfg.models.filter((m) => m.id !== id) : [...cfg.models, { id, sourceId, model }];
    const activeModelId =
      cfg.activeModelId && models.some((m) => m.id === cfg.activeModelId)
        ? cfg.activeModelId
        : (models[0]?.id ?? "");
    setCfg({ ...cfg, models, activeModelId });
  };

  const removeModel = (id: string) => {
    const models = cfg.models.filter((m) => m.id !== id);
    const activeModelId = cfg.activeModelId === id ? (models[0]?.id ?? "") : cfg.activeModelId;
    setCfg({ ...cfg, models, activeModelId });
  };

  useEffect(() => {
    const el = draft.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = el.scrollHeight + "px";
  }, [input, editing, tab]);

  const insertReply = async (msg: string, index: number) => {
    const line = msg.split("\n").find((l) => l.trim() && !l.trim().startsWith("```")) ?? "";
    let result = insertCommand(slot, line);
    if (result === "append" || result === "remote") {
      if (
        !(await confirm({
          title: T.hpOnly,
          message: (result === "remote" ? T.hpRemote : T.hpAppend) + "\n" + line,
        }))
      )
        return;
      result = insertCommand(slot, line, result);
    }
    setInserted(result === "ok" ? index : -1);
    if (result !== "ok") {
      const detail =
        result === "unsafe"
          ? T.hpUnsafe
          : result === "broadcast"
            ? T.hpBroadcast
            : result === "unavailable"
              ? T.hpOffline
              : T.hpPrompt;
      window.dispatchEvent(new CustomEvent("opennex-toast", { detail }));
    }
  };

  if (tab === "agent") {
    return (
      <div className="flex h-full flex-col" onKeyDown={onTabCycle}>
        <div className="flex items-center justify-between border-b border-[var(--border)] px-5 py-2.5">
          <span className="flex items-center gap-2 text-[13px] font-medium">
            <FiCpu size={15} className="text-[var(--accent)]" /> {T.agentTitle}
            <span className="rounded-full border border-[var(--border)] px-2 py-0.5 text-[10px] font-normal text-[var(--text-dim)]">
              {modeLabel(mode)}
            </span>
          </span>
          <button
            className="text-[12px] text-[var(--text-dim)] hover:text-[var(--accent)]"
            onClick={() => setTab("chat")}
          >
            {T.uChatMode}
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          <div className="mb-3 text-[12px] text-[var(--text-dim)]">{T.uAgentHint}</div>
          <div className="flex gap-2">
            <input
              className="dialog-input"
              placeholder={T.uGoalExample}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && !busy && planGoal()}
              style={{ userSelect: "text" }}
            />
            <button
              className="shrink-0 rounded-md bg-[var(--accent-dim)] px-4 text-[12px] text-[var(--accent)] hover:brightness-125 disabled:opacity-50"
              disabled={busy || !input.trim()}
              onClick={planGoal}
            >
              {busy ? T.uPlanning : T.uGeneratePlan}
            </button>
          </div>
          {agentPlan && (
            <div className="mt-4 space-y-2">
              {agentPlan.map((cmd, i) => (
                <div
                  key={i}
                  className={`flex items-center gap-2 rounded-md border px-3 py-2 ${
                    i < agentStep ? "border-[var(--border)] opacity-50" : "border-[var(--accent)]"
                  }`}
                >
                  <span className="font-mono text-[11px] text-[var(--text-faint)]">#{i + 1}</span>
                  <span className="min-w-0 flex-1 truncate font-mono text-[12px]">{cmd}</span>
                  {i === agentStep && mode !== "consult" && (
                    <>
                      {/* 询问模式：逐步「执行」即逐条确认；自由模式额外提供全部执行。 */}
                      <button
                        className="flex items-center gap-1 rounded-md bg-[var(--accent-dim)] px-2.5 py-1 text-[11px] text-[var(--accent)]"
                        onClick={() => {
                          runStep(cmd);
                        }}
                      >
                        <FiPlay size={11} /> {T.uExecute}
                      </button>
                      {mode === "free" && (
                        <button
                          className="flex items-center gap-1 rounded-md border border-[var(--border)] px-2.5 py-1 text-[11px] text-[var(--text-dim)] hover:text-[var(--accent)]"
                          onClick={runAll}
                        >
                          {T.uRunAll}
                        </button>
                      )}
                      <button
                        className="flex items-center gap-1 rounded-md border border-[var(--border)] px-2.5 py-1 text-[11px] text-[var(--text-dim)]"
                        onClick={() => {
                          setAgentLog((l) => [...l, `⊘ ${T.uSkip}: ${cmd}`]);
                          setAgentStep((s) => s + 1);
                        }}
                      >
                        <FiSkipForward size={11} /> {T.uSkip}
                      </button>
                    </>
                  )}
                  {i === agentStep && mode === "consult" && (
                    <span className="text-[11px] text-[var(--text-faint)]">{T.uAgentBlocked}</span>
                  )}
                </div>
              ))}
              {agentStep >= agentPlan.length && (
                <div className="rounded-md border border-[var(--success)] px-3 py-2 text-[12px] text-[var(--success)]">
                  {T.uPlanDone}
                </div>
              )}
            </div>
          )}
          {agentLog.length > 0 && (
            <div className="mt-4 rounded-md border border-[var(--border)] bg-[var(--bg-panel)] p-3 font-mono text-[11px] text-[var(--text-dim)]">
              {agentLog.map((l, i) => (
                <div key={i}>{l}</div>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  if (editing) {
    const cancel = () => {
      setCfg(loadAiConfig());
      setFetched({});
      setFetchErr({});
      setEditing(false);
    };
    return (
      <ToolPanel
        title={T.uAiSettings}
        icon={FiSettings}
        actions={
          <button className="icon-btn" title={T.uClose} onClick={cancel}>
            <FiX size={16} />
          </button>
        }
      >
        <div
          className="tool-body"
          onKeyDown={(e) => {
            if (e.key === "Escape" && !e.nativeEvent.isComposing) {
              e.stopPropagation();
              cancel();
            }
          }}
        >
          <div className="tool-stack">
            {cfg.sources.map((s, i) => (
              <div key={s.id} className="tool-card ai-provider">
                <div className="tool-label">
                  <FiServer size={15} />
                  {A.source} {i + 1}
                  {cfg.sources.length > 1 && (
                    <button
                      className="icon-btn tool-danger ml-auto"
                      title={T.uDelete}
                      onClick={() => removeSource(i)}
                    >
                      <FiTrash2 size={14} />
                    </button>
                  )}
                </div>
                <label>
                  {T.name}
                  <input
                    className="dialog-input"
                    value={s.name}
                    onChange={(e) => setSource(i, { name: e.target.value })}
                  />
                </label>
                <label>
                  {T.uApiBaseUrl}
                  <input
                    className="dialog-input"
                    value={s.baseUrl}
                    placeholder={DEF_BASE}
                    onChange={(e) => setSource(i, { baseUrl: e.target.value })}
                  />
                </label>
                <label>
                  API Key
                  <input
                    type="password"
                    autoComplete="off"
                    className="dialog-input"
                    value={s.apiKey}
                    placeholder={A.keyHint}
                    onChange={(e) => setSource(i, { apiKey: e.target.value })}
                  />
                </label>
                <button
                  className="tool-btn"
                  disabled={fetching[s.id] || !s.baseUrl.trim()}
                  onClick={() => fetchModelsFor(s.id)}
                >
                  <FiRefreshCw size={13} className={fetching[s.id] ? "animate-spin" : ""} />
                  {A.fetch}
                </button>
                {fetchErr[s.id] && (
                  <p role="alert" className="text-[var(--danger)]">
                    {fetchErr[s.id]}
                  </p>
                )}
                {fetched[s.id] && (
                  <div className="max-h-40 overflow-auto">
                    {!fetched[s.id].length && T.noResults}
                    {fetched[s.id].map((m) => (
                      <label key={m} className="tool-row cursor-pointer py-1">
                        <input
                          type="checkbox"
                          className="accent-[var(--accent)]"
                          checked={cfg.models.some((x) => x.id === s.id + "::" + m)}
                          onChange={() => toggleModel(s.id, m)}
                        />
                        {m}
                      </label>
                    ))}
                  </div>
                )}
              </div>
            ))}
            <button className="tool-btn border-dashed" onClick={addSource}>
              <FiPlus size={14} />
              {A.add}
            </button>
            <div>
              <div className="tool-label">
                {A.models}
                <span className="tool-count">{cfg.models.length}</span>
              </div>
              {cfg.models.map((m) => (
                <div className="tool-row tool-item flex-wrap" key={m.id}>
                  <span className="min-w-0 flex-1 basis-24 font-mono text-xs">{m.model}</span>
                  <label className="tool-row tool-sub" title={T.uModelLimitHint}>
                    {T.uModelLimit}
                    <input
                      type="number"
                      min={4}
                      max={2000}
                      className="dialog-input !w-16 !p-1"
                      placeholder={String(DEFAULT_MODEL_LIMIT_KTOKENS)}
                      value={m.limitKTokens ?? ""}
                      onChange={(e) => {
                        const n = parseInt(e.target.value, 10);
                        setCfg({
                          ...cfg,
                          models: cfg.models.map((x) =>
                            x.id === m.id ? { ...x, limitKTokens: n > 0 ? n : undefined } : x,
                          ),
                        });
                      }}
                    />
                    k
                  </label>
                  <button className="icon-btn tool-danger" title={T.uDelete} onClick={() => removeModel(m.id)}>
                    <FiX size={14} />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
        <footer className="tool-row ai-save">
          <button className="tool-btn" onClick={cancel}>
            {T.cancel}
          </button>
          <button
            className="tool-btn tool-primary"
            onClick={() => {
              saveAiConfig(cfg);
              setEditing(false);
            }}
          >
            <FiCheck size={14} />
            {T.save}
          </button>
        </footer>
      </ToolPanel>
    );
  }

  const examples = [
    [FiTerminal, A.explain],
    [FiAlertCircle, A.debug],
    [FiGitBranch, A.git],
  ] as const;
  return (
    <ToolPanel
      title={T.ai}
      icon={FiCommand}
      className="ai-panel"
      actions={
        <button
          className="icon-btn"
          title={T.uConfigModel}
          aria-label={T.uConfigModel}
          disabled={busy}
          onClick={() => setEditing(true)}
        >
          <FiSettings size={16} />
        </button>
      }
    >
      <div className="ai-space" onKeyDown={onTabCycle}>
        {/* 定时任务列表（AI 创建的延时/定时执行命令），按时间顺序展示 */}
        {aiTasks.length > 0 && (
          <div className="ai-tasks">
            <div className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold text-[var(--text-dim)]">
              <FiClock size={11} /> {A.tasks} · {aiTasks.length}
              <button
                className="ml-auto font-normal text-[var(--danger)] hover:underline"
                onClick={() => stopAllTasks()}
              >
                {A.stopAll}
              </button>
            </div>
            <div className="space-y-1">
              {aiTasks.map((t) => (
                <div
                  key={t.id}
                  className="flex items-center gap-2 rounded-md border border-[var(--border)] bg-[var(--bg-panel)] px-2.5 py-1.5 text-[11px]"
                >
                  <span
                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${t.enabled ? "bg-[var(--success)]" : "bg-[var(--text-faint)]"}`}
                  />
                  <span className="min-w-0 flex-1 truncate">{t.label}</span>
                  <span className="shrink-0 rounded border border-[var(--border)] px-1 text-[10px] text-[var(--text-faint)]">
                    {t.kind === "once" ? `${A.once} · ${t.slot ?? slot}` : `${A.repeat} · ${t.everySec}s`}
                  </span>
                  <button
                    className="shrink-0 text-[var(--danger)] hover:underline"
                    onClick={() => removeAiTask(t.id)}
                  >
                    {A.stop}
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="tool-body ai-feed">
          {!messages.length && (
            <div className="ai-welcome">
              <div className="ai-mark" aria-hidden="true">
                <FiTerminal size={26} />
                <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M9 4Q10 13 18 14Q10 15 9 24Q8 15 0 14Q8 13 9 4M19 0Q20 5 24 5Q20 6 19 11Q18 6 14 5Q18 5 19 0" />
                </svg>
              </div>
              <h3>{A.welcome}</h3>
              <p className="tool-sub">{A.hint}</p>
              <div className="ai-examples">
                {examples.map(([Icon, example]) => (
                  <button
                    key={example}
                    onClick={() => {
                      setInput(input ? input + "\n" + example : example);
                      draft.current?.focus();
                    }}
                  >
                    <Icon size={15} />
                    <span>{example}</span>
                    <FiArrowUpRight size={14} />
                  </button>
                ))}
              </div>
              <button className="tool-btn" onClick={() => setEditing(true)}>
                <FiSettings size={13} />
                {T.uConfigModel}
              </button>
            </div>
          )}
          <div className="tool-stack" role="log">
            {messages.map((m, i) => (
              <div key={i} className="ai-turn" data-role={m.role}>
                {m.role === "assistant" && (
                  <div className="tool-label">
                    <FiCommand size={14} />
                    {T.ai}
                  </div>
                )}
                <div className="ai-message" data-error={m.content.startsWith("⚠")}>
                  {m.content}
                </div>
                {m.role === "assistant" && !m.content.startsWith("⚠") && (
                  <div className="tool-row mt-1">
                    <button
                      className="icon-btn"
                      title={copied === i ? T.uCopied : T.copy}
                      onClick={async () => {
                        if (await copyToClipboard(m.content)) setCopied(i);
                        else window.dispatchEvent(new CustomEvent("opennex-toast", { detail: T.hpCopyError }));
                      }}
                    >
                      {copied === i ? <FiCheck size={14} /> : <FiCopy size={14} />}
                    </button>
                    <button
                      className="tool-btn"
                      disabled={mode === "consult"}
                      title={mode === "consult" ? T.uBlockedByConsult : T.hpNote}
                      onClick={() => insertReply(m.content, i)}
                    >
                      {inserted === i ? <FiCheck size={13} /> : <FiTerminal size={13} />}
                      {T.insertToTerminal}
                    </button>
                  </div>
                )}
              </div>
            ))}
            {busy && (
              <div className="tool-row tool-sub">
                <FiRefreshCw className="animate-spin" />
                {T.uThinking}
              </div>
            )}
            <div ref={bottomRef} />
          </div>
        </div>
        {/* 询问模式：AI 请求创建定时任务时的确认条 */}
        {pendingSchedules.length > 0 && (
          <div className="ai-tasks">
            <div className="mb-1 text-[11px] text-[var(--text-dim)]">{T.uConfirmSchedule}</div>
            <div className="space-y-0.5">
              {pendingSchedules.map((p, i) => (
                <div key={i} className="whitespace-pre-wrap font-mono text-[11px] text-[var(--text-dim)]">
                  {pendingLabel(p)} → #{p.slot ?? slot}
                </div>
              ))}
            </div>
            <div className="mt-1.5 flex gap-2">
              <button
                className="rounded-md bg-[var(--accent-dim)] px-3 py-1 text-[11px] text-[var(--accent)] hover:brightness-125"
                onClick={() => {
                  for (const p of pendingSchedules) {
                    addAiTask(p);
                  }
                  setPendingSchedules([]);
                }}
              >
                {T.uAllow}
              </button>
              <button
                className="rounded-md border border-[var(--border)] px-3 py-1 text-[11px] text-[var(--text-dim)] hover:text-[var(--danger)]"
                onClick={() => setPendingSchedules([])}
              >
                {T.uDeny}
              </button>
            </div>
          </div>
        )}

        <div className="ai-composer">
          <div className="tool-row ai-context">
            <FiTerminal size={14} />
            <span title={T.uCurrentTerminal}>
              <span className="ai-target-label">{T.uCurrentTerminal} </span>#{slot || "—"}
            </span>
            <select
              className="tool-select"
              value={cfg.activeModelId}
              aria-label={A.models}
              disabled={busy || !cfg.models.length}
              onChange={(e) => persistCfg({ ...cfg, activeModelId: e.target.value })}
            >
              {!cfg.models.length && <option value="">{T.uConfigModel}</option>}
              {cfg.models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.model} · {sourceOf(m)?.name}
                </option>
              ))}
            </select>
          </div>
          <div className="ai-box">
            <textarea
              ref={draft}
              rows={2}
              value={input}
              aria-label={T.uAskHint}
              placeholder={T.uAskHint}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (
                  e.key === "Enter" &&
                  !e.shiftKey &&
                  !e.nativeEvent.isComposing &&
                  e.nativeEvent.keyCode !== 229
                ) {
                  e.preventDefault();
                  void send();
                }
              }}
            />
            <div className="tool-row">
              <label className="ai-permission" data-mode={mode}>
                <FiShield size={14} />
                <select
                  aria-label={A.permissions}
                  value={mode}
                  disabled={busy}
                  onChange={(e) => setMode(e.target.value as AiPermissionMode)}
                >
                  {AI_MODES.map((m) => (
                    <option key={m} value={m}>
                      {modeLabel(m)}
                    </option>
                  ))}
                </select>
              </label>
              <button
                className="tool-btn tool-primary ml-auto"
                title={T.uSend + " (Enter)"}
                aria-label={T.uSend}
                onClick={send}
                disabled={busy || !input.trim()}
              >
                <FiSend size={14} />
                <span>{T.uSend}</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </ToolPanel>
  );
}
