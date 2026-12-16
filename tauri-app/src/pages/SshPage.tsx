import ToolPanel from "../components/ToolPanel";
import { useI18n } from "../i18n-context";
import { useState } from "react";
import { FiCopy, FiEdit2, FiPlus, FiServer, FiTrash2 } from "react-icons/fi";
import EmptyState from "../components/EmptyState";
import { confirm } from "../confirm";

export interface SshHost {
  id: number;
  name: string;
  user: string;
  host: string;
  port: number;
}

const KEY = "opennex-ssh-hosts";

export function loadHosts(): SshHost[] {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "[]");
  } catch {
    return [];
  }
}
export function saveHosts(hosts: SshHost[]) {
  localStorage.setItem(KEY, JSON.stringify(hosts));
}

export default function SshPage({
  hosts,
  onHosts,
  onConnect,
}: {
  hosts: SshHost[];
  onHosts: (h: SshHost[]) => void;
  onConnect: (host: SshHost) => void;
}) {
  const T = useI18n();
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState({ name: "", user: "", host: "", port: 22 });

  const openForm = (h?: SshHost) => {
    setEditingId(h?.id ?? null);
    setForm(
      h ? { name: h.name, user: h.user, host: h.host, port: h.port } : { name: "", user: "", host: "", port: 22 },
    );
    setAdding(true);
  };

  const valid =
    !!form.host.trim() && !!form.user.trim() && Number.isInteger(form.port) && form.port > 0 && form.port <= 65535;
  const submit = () => {
    if (!valid) return;
    if (editingId != null) {
      onHosts(
        hosts.map((h) =>
          h.id === editingId
            ? {
                ...h,
                name: form.name || `${form.user}@${form.host}`,
                user: form.user,
                host: form.host,
                port: form.port || 22,
              }
            : h,
        ),
      );
    } else {
      const h: SshHost = {
        id: Date.now(),
        name: form.name || `${form.user}@${form.host}`,
        user: form.user,
        host: form.host,
        port: form.port || 22,
      };
      onHosts([...hosts, h]);
    }
    setForm({ name: "", user: "", host: "", port: 22 });
    setEditingId(null);
    setAdding(false);
  };

  return (
    <ToolPanel
      title={T.sshHosts}
      icon={FiServer}
      actions={
        !adding &&
        hosts.length > 0 && (
          <button className="tool-btn tool-primary" onClick={() => openForm()}>
            <FiPlus size={14} />
            {T.uNew}
          </button>
        )
      }
    >
      <div className="tool-body">
        <div className="tool-stack">
          {adding && (
            <form
              className="tool-card space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                submit();
              }}
              onKeyDown={(e) => {
                if (e.key === "Escape" && !e.nativeEvent.isComposing) {
                  e.stopPropagation();
                  setAdding(false);
                }
              }}
            >
              <h3 className="tool-label">{editingId != null ? T.uEdit : T.uNew} · SSH</h3>
              <div className="grid grid-cols-[minmax(0,1fr)_80px] gap-2">
                <label className="tool-sub">
                  {T.name}
                  <input
                    autoFocus
                    className="dialog-input"
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                  />
                </label>
                <label className="tool-sub">
                  {T.port}
                  <input
                    className="dialog-input"
                    type="number"
                    required
                    min={1}
                    max={65535}
                    value={form.port || ""}
                    onChange={(e) => setForm({ ...form, port: Number(e.target.value) })}
                  />
                </label>
                <label className="tool-sub col-span-2">
                  {T.hostAddr}
                  <input
                    className="dialog-input"
                    required
                    placeholder="example.com"
                    value={form.host}
                    onChange={(e) => setForm({ ...form, host: e.target.value })}
                  />
                </label>
                <label className="tool-sub col-span-2">
                  {T.user}
                  <input
                    className="dialog-input"
                    required
                    value={form.user}
                    onChange={(e) => setForm({ ...form, user: e.target.value })}
                  />
                </label>
              </div>
              <div className="tool-row justify-end">
                <button type="button" className="tool-btn" onClick={() => setAdding(false)}>
                  {T.cancel}
                </button>
                <button disabled={!valid} className="tool-btn tool-primary">
                  {editingId != null ? T.uSaveChanges : T.save}
                </button>
              </div>
            </form>
          )}
          {!adding && !hosts.length && (
            <EmptyState
              icon={<FiServer size={21} />}
              text={T.noHosts}
              actionLabel={T.uNew}
              onAction={() => openForm()}
            />
          )}
          {hosts.map((h) => (
            <div key={h.id} className="tool-row tool-card ssh-row flex-wrap !gap-1">
              <button
                className="tool-row grow basis-32 text-left hover:text-[var(--accent)]"
                onClick={() => onConnect(h)}
              >
                <FiServer size={16} color="var(--accent)" />
                <span className="min-w-0">
                  <strong className="block font-medium">
                    {h.name === h.user + "@" + h.host ? h.host : h.name}
                  </strong>
                  <span className="tool-sub font-mono">
                    {h.user}@{h.host}:{h.port}
                  </span>
                </span>
              </button>
              <div className="ml-auto flex">
                <button
                  className="icon-btn"
                  title={T.uEdit}
                  onClick={() => {
                    openForm(h);
                  }}
                >
                  <FiEdit2 size={14} />
                </button>
                <button
                  className="icon-btn"
                  title={T.uDuplicateHost}
                  onClick={() => {
                    const copy: SshHost = {
                      ...h,
                      id: Date.now(),
                      name: T.uHostCopyName.replace("{name}", () => h.name),
                    };
                    onHosts([...hosts, copy]);
                  }}
                >
                  <FiCopy size={14} />
                </button>
                <button
                  className="icon-btn tool-danger"
                  title={T.uDelete}
                  onClick={async () => {
                    // 删除主机配置不可恢复:先确认。
                    if (
                      !(await confirm({
                        title: T.uDelete,
                        message: T.uDeleteHostConfirm.replace("{name}", () => h.name),
                      }))
                    )
                      return;
                    onHosts(hosts.filter((x) => x.id !== h.id));
                  }}
                >
                  <FiTrash2 size={14} />
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </ToolPanel>
  );
}
