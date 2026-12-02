import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  AppWindow,
  Check,
  Globe,
  Loader2,
  Plus,
  RefreshCw,
  Settings,
  Shield,
  Sliders,
  X,
} from "lucide-react";
import type { AppSettings, AppSplitMode, ProxyMode } from "./types";

interface SettingsModalProps {
  settings: AppSettings;
  mode: ProxyMode;
  onClose: () => void;
  onSave: (next: AppSettings) => Promise<void>;
}

type TabId = "apps" | "routing" | "network";

export function SettingsModal({ settings, mode, onClose, onSave }: SettingsModalProps) {
  const [draft, setDraft] = useState<AppSettings>(() => ({
    ...settings,
    split_apps: [...settings.split_apps],
    direct_domains: [...settings.direct_domains],
    proxy_domains: [...settings.proxy_domains],
  }));
  const [tab, setTab] = useState<TabId>("apps");
  const [saving, setSaving] = useState(false);

  const [newAppInput, setNewAppInput] = useState("");
  const [runningApps, setRunningApps] = useState<string[]>([]);
  const [loadingApps, setLoadingApps] = useState(false);
  const [appSearch, setAppSearch] = useState("");

  const [directText, setDirectText] = useState(settings.direct_domains.join(", "));
  const [proxyText, setProxyText] = useState(settings.proxy_domains.join(", "));

  const handleLoadRunningApps = async () => {
    setLoadingApps(true);
    try {
      const list = await invoke<string[]>("list_running_apps");
      setRunningApps(list);
    } finally {
      setLoadingApps(false);
    }
  };

  const toggleApp = (exe: string) => {
    const lower = exe.toLowerCase();
    const exists = draft.split_apps.some((a) => a.toLowerCase() === lower);
    setDraft((prev) => ({
      ...prev,
      split_apps: exists
        ? prev.split_apps.filter((a) => a.toLowerCase() !== lower)
        : [...prev.split_apps, exe],
    }));
  };

  const handleAddManualApp = () => {
    const clean = newAppInput.trim();
    if (!clean) return;
    const normalized = clean.toLowerCase().endsWith(".exe") ? clean : `${clean}.exe`;
    if (!draft.split_apps.some((a) => a.toLowerCase() === normalized.toLowerCase())) {
      setDraft((prev) => ({ ...prev, split_apps: [...prev.split_apps, normalized] }));
    }
    setNewAppInput("");
  };

  const parseDomains = (raw: string) =>
    raw
      .split(/[\s,;]+/)
      .map((s) => s.trim())
      .filter(Boolean);

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSave({
        ...draft,
        direct_domains: parseDomains(directText),
        proxy_domains: parseDomains(proxyText),
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const filteredRunning = runningApps.filter((a) =>
    a.toLowerCase().includes(appSearch.trim().toLowerCase())
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-4">
      <div className="flex h-[560px] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-800 bg-[#0b0e16] shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800/80 px-5 py-3.5">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
            <Settings className="h-4 w-4 text-cyan-400" />
            Настройки NyxTun
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-200 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex gap-1 border-b border-slate-800/80 bg-[#080b11] px-5 py-2">
          <button
            onClick={() => setTab("apps")}
            className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition cursor-pointer ${
              tab === "apps"
                ? "bg-cyan-500/15 text-cyan-300 border border-cyan-500/30"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            <AppWindow className="h-3.5 w-3.5" />
            Программы (Split Tunneling)
          </button>
          <button
            onClick={() => setTab("routing")}
            className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition cursor-pointer ${
              tab === "routing"
                ? "bg-cyan-500/15 text-cyan-300 border border-cyan-500/30"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            <Globe className="h-3.5 w-3.5" />
            Маршрутизация и обход
          </button>
          <button
            onClick={() => setTab("network")}
            className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition cursor-pointer ${
              tab === "network"
                ? "bg-cyan-500/15 text-cyan-300 border border-cyan-500/30"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            <Sliders className="h-3.5 w-3.5" />
            Сеть, DNS и TUN
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
          {tab === "apps" && (
            <>
              {mode !== "tun" && (
                <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-[11px] text-amber-200">
                  Раздельное туннелирование по приложениям работает в режиме <b>TUN</b>. В режиме System Proxy прокси используются только программами, которые поддерживают системный прокси Windows.
                </div>
              )}

              <div>
                <label className="mb-2 block text-[11px] font-medium uppercase tracking-wider text-slate-400">
                  Режим туннелирования программ
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: "all", label: "Все программы", desc: "Весь трафик через VPN" },
                      { id: "include", label: "Только выбранные", desc: "VPN только для списка" },
                      { id: "exclude", label: "Кроме выбранных", desc: "Список идёт напрямую" },
                    ] as { id: AppSplitMode; label: string; desc: string }[]
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      onClick={() => setDraft((p) => ({ ...p, app_split_mode: opt.id }))}
                      className={`rounded-xl border p-3 text-left transition cursor-pointer ${
                        draft.app_split_mode === opt.id
                          ? "border-cyan-500/60 bg-cyan-500/10 text-cyan-200"
                          : "border-slate-800 bg-slate-900/60 text-slate-400 hover:border-slate-700"
                      }`}
                    >
                      <div className="font-semibold">{opt.label}</div>
                      <div className="mt-0.5 text-[10px] opacity-75">{opt.desc}</div>
                    </button>
                  ))}
                </div>
              </div>

              {draft.app_split_mode !== "all" && (
                <>
                  {/* Selected apps chips */}
                  <div>
                    <label className="mb-1.5 block text-[11px] font-medium text-slate-400">
                      Выбранные процессы ({draft.split_apps.length})
                    </label>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={newAppInput}
                        onChange={(e) => setNewAppInput(e.target.value)}
                        onKeyDown={(e) => e.key === "Enter" && handleAddManualApp()}
                        placeholder="Например: discord.exe, chrome.exe, telegram.exe"
                        className="flex-1 rounded-lg border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs text-slate-200 placeholder:text-slate-600 focus:border-cyan-500/60 focus:outline-none"
                      />
                      <button
                        onClick={handleAddManualApp}
                        className="flex items-center gap-1 rounded-lg bg-cyan-500/20 px-3 py-1.5 text-cyan-300 border border-cyan-500/30 hover:bg-cyan-500/30 cursor-pointer"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Добавить
                      </button>
                    </div>

                    {draft.split_apps.length > 0 && (
                      <div className="mt-2.5 flex flex-wrap gap-1.5">
                        {draft.split_apps.map((app) => (
                          <span
                            key={app}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-2.5 py-1 text-[11px] text-cyan-200"
                          >
                            {app}
                            <button
                              onClick={() => toggleApp(app)}
                              className="text-cyan-400 hover:text-white cursor-pointer"
                            >
                              <X className="h-3 w-3" />
                            </button>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Running apps picker */}
                  <div className="rounded-xl border border-slate-800 bg-slate-900/40 p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-slate-300">
                        Выбрать из запущенных процессов Windows
                      </span>
                      <button
                        onClick={handleLoadRunningApps}
                        disabled={loadingApps}
                        className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] text-slate-200 hover:bg-slate-700 cursor-pointer"
                      >
                        <RefreshCw className={`h-3 w-3 ${loadingApps ? "animate-spin" : ""}`} />
                        {runningApps.length > 0 ? "Обновить список" : "Показать запущенные"}
                      </button>
                    </div>

                    {runningApps.length > 0 && (
                      <>
                        <input
                          type="text"
                          value={appSearch}
                          onChange={(e) => setAppSearch(e.target.value)}
                          placeholder="Фильтр процессов..."
                          className="mt-2.5 w-full rounded-lg border border-slate-800 bg-slate-950/70 px-2.5 py-1.5 text-xs text-slate-200 placeholder:text-slate-600 focus:border-cyan-500/60 focus:outline-none"
                        />
                        <div className="mt-2 grid max-h-40 grid-cols-2 gap-1.5 overflow-y-auto pr-1">
                          {filteredRunning.map((exe) => {
                            const checked = draft.split_apps.some(
                              (a) => a.toLowerCase() === exe.toLowerCase()
                            );
                            return (
                              <button
                                key={exe}
                                onClick={() => toggleApp(exe)}
                                className={`flex items-center justify-between rounded-lg border px-2.5 py-1.5 text-left text-[11px] transition cursor-pointer ${
                                  checked
                                    ? "border-cyan-500/50 bg-cyan-500/15 text-cyan-200"
                                    : "border-slate-800/80 bg-slate-900/70 text-slate-400 hover:text-slate-200"
                                }`}
                              >
                                <span className="truncate">{exe}</span>
                                {checked && <Check className="h-3 w-3 shrink-0 text-cyan-400" />}
                              </button>
                            );
                          })}
                        </div>
                      </>
                    )}
                  </div>
                </>
              )}
            </>
          )}

          {tab === "routing" && (
            <div className="space-y-4">
              <label className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-900/50 p-3.5 cursor-pointer">
                <div>
                  <div className="font-medium text-slate-200">Обход локальной сети (LAN)</div>
                  <div className="text-[11px] text-slate-500">
                    Локальные IP (192.168.x.x, 10.x.x.x, 127.0.0.1) идут напрямую
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={draft.bypass_lan}
                  onChange={(e) => setDraft((p) => ({ ...p, bypass_lan: e.target.checked }))}
                  className="h-4 w-4 accent-cyan-500"
                />
              </label>

              <label className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-900/50 p-3.5 cursor-pointer">
                <div>
                  <div className="font-medium text-slate-200">Обход российских доменов (.ru, .su, .рф)</div>
                  <div className="text-[11px] text-slate-500">
                    Открывать российские сайты напрямую без VPN
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={draft.bypass_ru}
                  onChange={(e) => setDraft((p) => ({ ...p, bypass_ru: e.target.checked }))}
                  className="h-4 w-4 accent-cyan-500"
                />
              </label>

              <div>
                <label className="mb-1.5 block text-[11px] font-medium text-slate-400">
                  Домены напрямую (через запятую)
                </label>
                <textarea
                  rows={2}
                  value={directText}
                  onChange={(e) => setDirectText(e.target.value)}
                  placeholder="vk.com, yandex.ru, store.steampowered.com"
                  className="w-full rounded-xl border border-slate-800 bg-slate-900/70 p-2.5 text-xs text-slate-200 placeholder:text-slate-600 focus:border-cyan-500/60 focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-[11px] font-medium text-slate-400">
                  Домены принудительно через VPN (через запятую)
                </label>
                <textarea
                  rows={2}
                  value={proxyText}
                  onChange={(e) => setProxyText(e.target.value)}
                  placeholder="discord.com, youtube.com, openai.com"
                  className="w-full rounded-xl border border-slate-800 bg-slate-900/70 p-2.5 text-xs text-slate-200 placeholder:text-slate-600 focus:border-cyan-500/60 focus:outline-none"
                />
              </div>
            </div>
          )}

          {tab === "network" && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1.5 block text-[11px] font-medium text-slate-400">
                    Удалённый DoH DNS-сервер
                  </label>
                  <select
                    value={["1.1.1.1", "8.8.8.8", "9.9.9.9"].includes(draft.remote_dns) ? draft.remote_dns : "custom"}
                    onChange={(e) => {
                      if (e.target.value !== "custom") {
                        setDraft((p) => ({ ...p, remote_dns: e.target.value }));
                      }
                    }}
                    className="w-full rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-xs text-slate-200 focus:border-cyan-500/60 focus:outline-none"
                  >
                    <option value="1.1.1.1">Cloudflare (1.1.1.1)</option>
                    <option value="8.8.8.8">Google (8.8.8.8)</option>
                    <option value="9.9.9.9">Quad9 (9.9.9.9)</option>
                  </select>
                </div>

                <div>
                  <label className="mb-1.5 block text-[11px] font-medium text-slate-400">
                    Стратегия DNS
                  </label>
                  <select
                    value={draft.dns_strategy}
                    onChange={(e) => setDraft((p) => ({ ...p, dns_strategy: e.target.value }))}
                    className="w-full rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-xs text-slate-200 focus:border-cyan-500/60 focus:outline-none"
                  >
                    <option value="prefer_ipv4">Prefer IPv4</option>
                    <option value="ipv4_only">IPv4 Only</option>
                    <option value="prefer_ipv6">Prefer IPv6</option>
                    <option value="ipv6_only">IPv6 Only</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1.5 block text-[11px] font-medium text-slate-400">
                    Стек TUN-интерфейса
                  </label>
                  <select
                    value={draft.tun_stack}
                    onChange={(e) => setDraft((p) => ({ ...p, tun_stack: e.target.value }))}
                    className="w-full rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-xs text-slate-200 focus:border-cyan-500/60 focus:outline-none"
                  >
                    <option value="system">System (быстрый)</option>
                    <option value="gvisor">gVisor (совместимость)</option>
                    <option value="mixed">Mixed (System + gVisor)</option>
                  </select>
                </div>

                <div>
                  <label className="mb-1.5 block text-[11px] font-medium text-slate-400">
                    Локальный порт прокси (Mixed)
                  </label>
                  <input
                    type="number"
                    min={1024}
                    max={65535}
                    value={draft.mixed_port}
                    onChange={(e) =>
                      setDraft((p) => ({
                        ...p,
                        mixed_port: Math.max(1024, Math.min(65535, Number(e.target.value) || 10808)),
                      }))
                    }
                    className="w-full rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-xs text-slate-200 focus:border-cyan-500/60 focus:outline-none"
                  />
                </div>
              </div>

              <label className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-900/50 p-3.5 cursor-pointer">
                <div className="flex items-center gap-2.5">
                  <Shield className="h-4 w-4 text-cyan-400" />
                  <div>
                    <div className="font-medium text-slate-200">Strict Route (Kill Switch в TUN)</div>
                    <div className="text-[11px] text-slate-500">
                      Блокирует утечки трафика мимо туннеля в режиме TUN
                    </div>
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={draft.strict_route}
                  onChange={(e) => setDraft((p) => ({ ...p, strict_route: e.target.checked }))}
                  className="h-4 w-4 accent-cyan-500"
                />
              </label>

              <label className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-900/50 p-3.5 cursor-pointer">
                <div>
                  <div className="font-medium text-slate-200">Автоподключение при запуске</div>
                  <div className="text-[11px] text-slate-500">
                    Автоматически подключаться к последнему серверу при старте NyxTun
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={draft.auto_connect}
                  onChange={(e) => setDraft((p) => ({ ...p, auto_connect: e.target.checked }))}
                  className="h-4 w-4 accent-cyan-500"
                />
              </label>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 border-t border-slate-800/80 bg-[#080b11] px-5 py-3">
          <button
            onClick={onClose}
            className="rounded-xl border border-slate-700 bg-slate-900 px-4 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800 cursor-pointer"
          >
            Отмена
          </button>
          <button
            onClick={handleSave}
            disabled={saving}
            className="flex items-center gap-1.5 rounded-xl bg-cyan-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-50 cursor-pointer"
          >
            {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            Сохранить
          </button>
        </div>
      </div>
    </div>
  );
}
