import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Activity, Search, Trash2, X } from "lucide-react";
import { t, type LangCode } from "./i18n";
import type { ConnectionsSnapshot } from "./types";

interface ConnectionsModalProps {
  lang: LangCode;
  onClose: () => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)) - 1, units.length - 1);
  return `${(bytes / Math.pow(1024, i + 1)).toFixed(1)} ${units[i]}`;
}

export function ConnectionsModal({ lang, onClose }: ConnectionsModalProps) {
  const [snap, setSnap] = useState<ConnectionsSnapshot>({
    upload_total: 0,
    download_total: 0,
    connections: [],
  });
  const [filter, setFilter] = useState("");

  useEffect(() => {
    let active = true;
    const load = () => {
      invoke<ConnectionsSnapshot>("get_connections")
        .then((data) => {
          if (active) setSnap(data);
        })
        .catch(() => {});
    };
    load();
    const id = setInterval(load, 1500);
    return () => {
      active = false;
      clearInterval(id);
    };
  }, []);

  const handleCloseAll = async () => {
    await invoke("close_connections").catch(() => {});
    const data = await invoke<ConnectionsSnapshot>("get_connections").catch(() => null);
    if (data) setSnap(data);
  };

  const q = filter.trim().toLowerCase();
  const list = snap.connections.filter(
    (c) =>
      !q ||
      c.process.toLowerCase().includes(q) ||
      c.host.toLowerCase().includes(q) ||
      c.outbound.toLowerCase().includes(q)
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-md p-2 sm:p-4 pt-safe pb-safe">
      <div className="nyx-glass flex h-[90vh] sm:h-[560px] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-white/12 bg-[#0c101d]/90 shadow-2xl">
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-3.5">
          <div className="flex items-center gap-2.5 text-[13px] font-semibold text-zinc-100">
            <Activity className="h-4 w-4 text-zinc-400" />
            {t(lang, "activeConnections")} ({snap.connections.length})
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={handleCloseAll}
              className="flex items-center gap-1 rounded-md border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-[11px] font-medium text-zinc-300 hover:bg-zinc-800 hover:text-rose-300 cursor-pointer"
            >
              <Trash2 className="h-3 w-3" />
              {t(lang, "closeAll")}
            </button>
            <button
              onClick={onClose}
              className="rounded-md p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="border-b border-white/10 bg-black/20 px-5 py-2.5">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
            <input
              type="text"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder={t(lang, "connFilter")}
              className="w-full rounded-md border border-zinc-800 bg-zinc-950 py-1.5 pl-8 pr-3 text-[12px] text-zinc-200 placeholder:text-zinc-600 focus:border-zinc-600 focus:outline-none"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-3 space-y-1">
          {list.length === 0 ? (
            <div className="flex h-full items-center justify-center text-[12px] text-zinc-500">
              {t(lang, "noActiveConnections")}
            </div>
          ) : (
            list.map((c) => {
              const isDirect = c.outbound.toLowerCase() === "direct";
              return (
                <div
                  key={c.id}
                  className="flex items-center justify-between gap-3 rounded-lg border border-zinc-800/70 bg-zinc-900/40 px-3 py-2 text-[11.5px]"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-semibold text-zinc-200 truncate">
                        {c.process}
                      </span>
                      <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] uppercase text-zinc-400">
                        {c.network}
                      </span>
                    </div>
                    <div className="mt-0.5 truncate font-mono text-[11px] text-zinc-500">
                      {c.host}
                    </div>
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    <span className="font-mono text-[11px] text-zinc-400 tabular-nums">
                      ↓ {formatBytes(c.download)} / ↑ {formatBytes(c.upload)}
                    </span>
                    <span
                      className={`rounded px-2 py-0.5 text-[10px] font-semibold uppercase ${
                        isDirect
                          ? "bg-zinc-800 text-zinc-300 border border-zinc-700"
                          : "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
                      }`}
                    >
                      {c.outbound}
                    </span>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
