// 危险操作的确认(Promise)。App 挂载 <ConfirmHost /> 负责显示;各处调用
// `if (await confirm({...})) ...` 即可,不必各自维护一份弹窗状态。
import { useEffect, useState } from "react";
import ConfirmDialog from "./components/ConfirmDialog";

export interface ConfirmOptions {
  title: string;
  message?: string;
  okText?: string;
  cancelText?: string;
}

interface Pending extends ConfirmOptions {
  id: number;
}

const pending = new Map<number, (ok: boolean) => void>();
let nextId = 0;

/** 弹出确认框;没有宿主响应(极早期、异常路径)时一律按「取消」处理。 */
export function confirm(opts: ConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => {
    const id = ++nextId;
    pending.set(id, resolve);
    window.dispatchEvent(new CustomEvent("opennex-confirm", { detail: { id, ...opts } satisfies Pending }));
  });
}

function settle(id: number, ok: boolean) {
  const resolve = pending.get(id);
  pending.delete(id);
  resolve?.(ok);
}

/** 全局唯一的确认框宿主。 */
export function ConfirmHost() {
  const [current, setCurrent] = useState<Pending | null>(null);
  useEffect(() => {
    const onAsk = (e: Event) => setCurrent((e as CustomEvent<Pending>).detail);
    window.addEventListener("opennex-confirm", onAsk);
    return () => window.removeEventListener("opennex-confirm", onAsk);
  }, []);
  if (!current) return null;
  const close = (ok: boolean) => {
    settle(current.id, ok);
    setCurrent(null);
  };
  return (
    <ConfirmDialog
      title={current.title}
      message={current.message}
      okText={current.okText}
      cancelText={current.cancelText}
      onOk={() => close(true)}
      onCancel={() => close(false)}
    />
  );
}
