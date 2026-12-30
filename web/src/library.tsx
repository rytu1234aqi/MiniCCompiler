import { useEffect, useRef, useState } from "react";
import { History, Clock3, FileText, X } from "lucide-react";
import type { useLibrary } from "./drafts";
export { readSetting, writeSetting, useLibrary } from "./drafts";
export function usePopup() {
  const root = useRef<HTMLDivElement>(null);
  const [open, set] = useState(false);
  useEffect(() => {
    if (!open) return;
    const dismiss = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) set(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        set(false);
        root.current
          ?.querySelector<HTMLButtonElement>("button[aria-expanded]")
          ?.focus({ preventScroll: true });
      }
    };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", key);
    };
  }, [open]);
  return { root, open, set };
}
export function Library({
  lib,
  load,
}: {
  lib: ReturnType<typeof useLibrary>;
  load: (action: () => void) => void;
}) {
  const { root, open, set } = usePopup();
  const [history, showHistory] = useState(false);
  const time = (at: number) =>
    new Date(at).toLocaleString("zh-CN", {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    });
  return (
    <div className="library menuRoot" ref={root}>
      <button
        title="最近文件与版本历史"
        aria-expanded={open}
        onClick={() => {
          lib.flush();
          set(!open);
        }}
      >
        <History />
      </button>
      {open && (
        <section className="fly">
          <div className="detail">
            <button
              className={!history ? "active" : ""}
              onClick={() => showHistory(false)}
            >
              最近文件
            </button>
            <button
              className={history ? "active" : ""}
              onClick={() => showHistory(true)}
            >
              版本历史
            </button>
            <div className="spacer" />
            <button title="关闭记录" onClick={() => set(false)}>
              <X />
            </button>
          </div>
          <small>
            {history
              ? lib.current.file + " · 点击版本可恢复"
              : "最近 12 个文件 · 本次会话内容请下载备份"}
          </small>
          <div className="recents">
            {history ? (
              lib.current.history.length ? (
                lib.current.history.map((v, i) => (
                  <button
                    key={i}
                    title={v.src.slice(0, 300)}
                    onClick={() => {
                      set(false);
                      load(() => lib.restore(v.src));
                    }}
                  >
                    <Clock3 />
                    <span>
                      {time(v.at)}
                      <small>{v.src.trim().slice(0, 90) || "空白文件"}</small>
                    </span>
                  </button>
                ))
              ) : (
                <p>编辑后会自动保留之前的版本</p>
              )
            ) : (
              lib.list.map((d, i) => (
                <button
                  key={d.id}
                  title={d.src.slice(0, 300)}
                  onClick={() => {
                    set(false);
                    if (i) load(() => lib.open(d));
                  }}
                >
                  <FileText />
                  <span>
                    {d.file} {i === 0 ? "· 当前" : ""}
                    <small>
                      {time(d.at)}　{d.src.length} 字符
                    </small>
                  </span>
                </button>
              ))
            )}
          </div>
          <small>自动保存只更新本地副本。下载可另存源码。</small>
        </section>
      )}
    </div>
  );
}
