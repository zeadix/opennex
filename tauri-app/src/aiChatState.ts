// AI 助手面板的会话状态(对话、输入草稿、计划、待确认队列)。
//
// 放在模块级而不是组件里:面板是常驻的 dock 标签页,拖到别的标签组、关掉
// 再打开都会重挂载组件——放在组件 state 里的对话一拖就没了。请求在途时
// 面板被收起,回复也照样落到这里,重新打开时还在。
import { useSyncExternalStore } from "react";

export interface AiMsg {
  role: "user" | "assistant" | "system";
  content: string;
}

/** 询问模式下 @@ACTION 里会操作终端的指令(延时 / 定时),等待用户确认。 */
export interface PendingAction {
  kind: "once" | "repeat";
  command: string;
  slot: number | null;
  everySec?: number;
  delaySec?: number;
}

export interface AiChatState {
  messages: AiMsg[];
  /** 输入框草稿(对话与计划共用)。 */
  input: string;
  busy: boolean;
  tab: "chat" | "agent";
  agentPlan: string[] | null;
  agentStep: number;
  agentLog: string[];
  pendingSchedules: PendingAction[];
}

let state: AiChatState = {
  messages: [],
  input: "",
  busy: false,
  tab: "chat",
  agentPlan: null,
  agentStep: 0,
  agentLog: [],
  pendingSchedules: [],
};

const listeners = new Set<() => void>();

export function getAiChatState(): AiChatState {
  return state;
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

type Patch = Partial<AiChatState> | ((s: AiChatState) => Partial<AiChatState>);

export function setAiChatState(patch: Patch): void {
  const p = typeof patch === "function" ? patch(state) : patch;
  state = { ...state, ...p };
  listeners.forEach((l) => l());
}

export function useAiChatState(): AiChatState {
  return useSyncExternalStore(subscribe, getAiChatState);
}
