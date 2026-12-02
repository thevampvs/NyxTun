import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  Activity,
  ArrowUpDown,
  Check,
  Globe,
  Link2,
  Loader2,
  Plus,
  Power,
  RefreshCw,
  Search,
  Settings,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Star,
  Trash2,
  Wifi,
  X,
} from "lucide-react";
import "./App.css";
import { SettingsModal } from "./SettingsModal";
import type {
  AppSettings,
  ConnectionStatus,
  DeepLinkPayload,
  InitialStateDto,
  PingResult,
  ProxyMode,
  ServerNodeDto,
  SubscriptionInfo,
} from "./types";

const PROTOCOLS = ["all", "vless", "vmess", "trojan", "ss", "hy2"] as const;

function formatBytes(bytes: number | null | undefined): string {
  if (bytes == null || bytes < 0) return "—";
  if (bytes === 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / Math.pow(1024, i)).toFixed(i >= 2 ? 1 : 0)} ${units[i]}`;
}

function formatExpire(ts: number | null | undefined): string {
  if (!ts) return "Без срока";
  const d = new Date(ts * 1000);
  return d.toLocaleDateString("ru-RU", { day: "2-digit", month: "short", year: "numeric" });
}

function latencyColor(ms: number | null): string {
  if (ms == null) return "text-slate-500";
  if (ms < 100) return "text-emerald-400";
  if (ms < 250) return "text-amber-400";
  return "text-rose-400";
}

export function App() {
  const [subscriptions, setSubscriptions] = useState<SubscriptionInfo[]>([]);
  const [nodes, setNodes] = useState<ServerNodeDto[]>([]);
  const [status, setStatus] = useState<ConnectionStatus>({
    connected: false,
    mode: "system_proxy",
    is_admin: false,
    active_node_id: null,
    active_node_name: null,
    clash_port: null,
    error: null,
  });

  const [inputUrl, setInputUrl] = useState("");
  const [isImporting, setIsImporting] = useState(false);
  const [isConnecting, setIsConnecting] = useState(false);
  const [isPinging, setIsPinging] = useState(false);
  const [refreshingSubId, setRefreshingSubId] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [deepLinkPrompt, setDeepLinkPrompt] = useState<DeepLinkPayload | null>(null);
  const [tunAdminPrompt, setTunAdminPrompt] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [settings, setSettings] = useState<AppSettings>({
    mixed_port: 10808,
    remote_dns: "1.1.1.1",
    dns_strategy: "prefer_ipv4",
    tun_stack: "system",
    strict_route: true,
    bypass_lan: true,
    bypass_ru: false,
    auto_connect: false,
    app_split_mode: "all",
    split_apps: [],
    direct_domains: [],
    proxy_domains: [],
  });

  const [search, setSearch] = useState("");
  const [protocolFilter, setProtocolFilter] = useState<(typeof PROTOCOLS)[number]>("all");
  const [onlyFavorites, setOnlyFavorites] = useState(false);
  const [selectedSubId, setSelectedSubId] = useState<string | null>(null);
  const [sortByPing, setSortByPing] = useState(false);

  const listParentRef = useRef<HTMLDivElement>(null);

  const applyInitialState = useCallback((data: InitialStateDto) => {
    setSubscriptions(data.subscriptions);
    setNodes(data.nodes);
    setStatus(data.status);
    if (data.settings) setSettings(data.settings);
  }, []);

  useEffect(() => {
    invoke<InitialStateDto>("get_initial_state")
      .then(applyInitialState)
      .catch((err) => setErrorBanner(String(err)));

    const unlistenStatus = listen<ConnectionStatus>("connection-status", (e) => {
      setStatus(e.payload);
      if (e.payload.error) {
        setErrorBanner(e.payload.error);
      }
    });

    const unlistenDeepLink = listen<DeepLinkPayload>("deep-link-import", (e) => {
      setDeepLinkPrompt(e.payload);
    });

    return () => {
      unlistenStatus.then((fn) => fn());
      unlistenDeepLink.then((fn) => fn());
    };
  }, [applyInitialState]);

  const handleToggleConnect = async () => {
    setErrorBanner(null);
    if (!status.connected && status.mode === "tun" && !status.is_admin) {
      setTunAdminPrompt(true);
      return;
    }
    setIsConnecting(true);
    try {
      const next = await invoke<ConnectionStatus>(
        status.connected ? "disconnect" : "connect"
      );
      setStatus(next);
    } catch (err) {
      setErrorBanner(String(err));
    } finally {
      setIsConnecting(false);
    }
  };

  const handleModeChange = async (mode: ProxyMode) => {
    if (mode === status.mode) return;
    setErrorBanner(null);
    if (mode === "tun" && !status.is_admin) {
      setTunAdminPrompt(true);
      return;
    }
    setIsConnecting(true);
    try {
      const next = await invoke<ConnectionStatus>("set_mode", { mode });
      setStatus(next);
    } catch (err) {
      setErrorBanner(String(err));
    } finally {
      setIsConnecting(false);
    }
  };

  const handleRelaunchAdmin = async () => {
    setErrorBanner(null);
    try {
      await invoke("relaunch_as_admin");
    } catch (err) {
      setTunAdminPrompt(false);
      setErrorBanner(String(err));
      try {
        const next = await invoke<ConnectionStatus>("set_mode", { mode: "system_proxy" });
        setStatus(next);
      } catch {
        // ignore
      }
    }
  };

  const handleCancelTunAdmin = async () => {
    setTunAdminPrompt(false);
    if (status.mode !== "system_proxy") {
      try {
        const next = await invoke<ConnectionStatus>("set_mode", { mode: "system_proxy" });
        setStatus(next);
      } catch {
        // ignore
      }
    }
  };

  const handleSaveSettings = async (nextSettings: AppSettings) => {
    setErrorBanner(null);
    const updated = await invoke<InitialStateDto>("update_settings", {
      settings: nextSettings,
    });
    applyInitialState(updated);
  };

  const handleToggleFavorite = async (e: React.MouseEvent, nodeId: string) => {
    e.stopPropagation();
    try {
      const favIds = await invoke<string[]>("toggle_favorite", { nodeId });
      const favSet = new Set(favIds);
      setNodes((prev) =>
        prev.map((n) => ({ ...n, is_favorite: favSet.has(n.id) }))
      );
    } catch (err) {
      setErrorBanner(String(err));
    }
  };

  const handleSelectNode = async (nodeId: string) => {
    setErrorBanner(null);
    try {
      const next = await invoke<ConnectionStatus>("select_node", { nodeId });
      setStatus(next);
    } catch (err) {
      setErrorBanner(String(err));
    }
  };

  const handleAddOrImport = async (rawValue?: string, customName?: string | null) => {
    const val = (rawValue ?? inputUrl).trim();
    if (!val) return;
    setErrorBanner(null);
    setIsImporting(true);
    try {
      let updated: InitialStateDto;
      if (val.startsWith("http://") || val.startsWith("https://")) {
        updated = await invoke<InitialStateDto>("add_or_update_subscription", {
          url: val,
          name: customName ?? null,
        });
      } else {
        updated = await invoke<InitialStateDto>("import_raw_key", {
          rawKey: val,
        });
      }
      applyInitialState(updated);
      if (!rawValue) setInputUrl("");
      setDeepLinkPrompt(null);
    } catch (err) {
      setErrorBanner(String(err));
    } finally {
      setIsImporting(false);
    }
  };

  const handleRefreshSub = async (sub: SubscriptionInfo) => {
    if (!sub.url.startsWith("http")) return;
    setErrorBanner(null);
    setRefreshingSubId(sub.id);
    try {
      const updated = await invoke<InitialStateDto>("add_or_update_subscription", {
        url: sub.url,
        name: sub.name,
      });
      applyInitialState(updated);
    } catch (err) {
      setErrorBanner(String(err));
    } finally {
      setRefreshingSubId(null);
    }
  };

  const handleDeleteSub = async (subId: string) => {
    setErrorBanner(null);
    try {
      const updated = await invoke<InitialStateDto>("delete_subscription", { subId });
      applyInitialState(updated);
    } catch (err) {
      setErrorBanner(String(err));
    }
  };

  const handlePingAll = async () => {
    if (nodes.length === 0 || isPinging) return;
    setErrorBanner(null);
    setIsPinging(true);
    try {
      const results = await invoke<PingResult[]>("ping_all");
      const map = new Map(results.map((r) => [r.node_id, r.latency_ms]));
      setNodes((prev) =>
        prev.map((n) => (map.has(n.id) ? { ...n, latency_ms: map.get(n.id) ?? null } : n))
      );
    } catch (err) {
      setErrorBanner(String(err));
    } finally {
      setIsPinging(false);
    }
  };

  // Instant in-memory filtering & sorting for 1000+ servers
  const filteredNodes = useMemo(() => {
    const q = search.trim().toLowerCase();
    let list = nodes.filter((n) => {
      if (selectedSubId && n.subscription_id !== selectedSubId) return false;
      if (onlyFavorites && !n.is_favorite) return false;
      if (protocolFilter !== "all" && n.protocol !== protocolFilter) return false;
      if (!q) return true;
      return (
        n.name.toLowerCase().includes(q) ||
        n.address.toLowerCase().includes(q) ||
        n.protocol.toLowerCase().includes(q) ||
        (n.country && n.country.toLowerCase().includes(q))
      );
    });

    if (sortByPing) {
      list = [...list].sort((a, b) => {
        const la = a.latency_ms ?? Number.MAX_SAFE_INTEGER;
        const lb = b.latency_ms ?? Number.MAX_SAFE_INTEGER;
        return la - lb;
      });
    }
    return list;
  }, [nodes, search, protocolFilter, onlyFavorites, selectedSubId, sortByPing]);

  const rowVirtualizer = useVirtualizer({
    count: filteredNodes.length,
    getScrollElement: () => listParentRef.current,
    estimateSize: () => 58,
    overscan: 12,
  });

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[#07090e] text-slate-200">
      {/* Left Sidebar: Brand, Connect, Mode & Subscriptions */}
      <aside className="flex w-80 shrink-0 flex-col border-r border-slate-800/80 bg-[#0b0e16]">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800/70 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-cyan-500/30 bg-cyan-500/10 text-cyan-400 shadow-[0_0_15px_rgba(34,211,238,0.18)]">
              <span className="text-sm font-black tracking-tighter">N</span>
            </div>
            <div>
              <h1 className="text-sm font-semibold tracking-wide text-slate-100">NyxTun</h1>
              <p className="text-[11px] text-slate-500">sing-box • zero telemetry</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                status.connected
                  ? "bg-emerald-500/15 text-emerald-400 border border-emerald-500/30"
                  : "bg-slate-800/80 text-slate-400 border border-slate-700/60"
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  status.connected ? "bg-emerald-400 animate-pulse" : "bg-slate-500"
                }`}
              />
              {status.connected ? "Connected" : "Offline"}
            </span>
            <button
              onClick={() => setShowSettings(true)}
              title="Настройки"
              className="rounded-lg border border-slate-800 bg-slate-900/80 p-1.5 text-slate-400 hover:border-slate-700 hover:text-cyan-300 cursor-pointer"
            >
              <Settings className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Big Connect Button & Mode Toggle */}
        <div className="flex flex-col items-center gap-4 border-b border-slate-800/70 px-5 py-6">
          <button
            onClick={handleToggleConnect}
            disabled={isConnecting}
            className={`group relative flex h-28 w-28 items-center justify-center rounded-full border-2 transition-all duration-300 cursor-pointer ${
              status.connected
                ? "border-cyan-400/80 bg-cyan-500/10 text-cyan-300 shadow-[0_0_35px_rgba(34,211,238,0.25)] hover:bg-cyan-500/20"
                : "border-slate-700 bg-slate-900/90 text-slate-400 hover:border-slate-500 hover:text-slate-200"
            } disabled:opacity-60`}
          >
            {isConnecting ? (
              <Loader2 className="h-9 w-9 animate-spin text-cyan-400" />
            ) : (
              <Power className="h-9 w-9 transition-transform group-hover:scale-105" />
            )}
          </button>

          <div className="text-center">
            <p className="text-xs font-medium text-slate-300 truncate max-w-[240px]">
              {status.active_node_name ?? "Сервер не выбран"}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500">
              {status.connected
                ? status.mode === "tun"
                  ? "TUN • strict_route + DoH"
                  : "System Proxy • 127.0.0.1:10808"
                : "Нажмите для подключения"}
            </p>
          </div>

          {/* Mode Switcher */}
          <div className="grid w-full grid-cols-2 rounded-xl bg-slate-900/90 p-1 border border-slate-800">
            <button
              onClick={() => handleModeChange("system_proxy")}
              className={`flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-medium transition cursor-pointer ${
                status.mode === "system_proxy"
                  ? "bg-slate-800 text-cyan-300 shadow-sm"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <Globe className="h-3.5 w-3.5" />
              System Proxy
            </button>
            <button
              onClick={() => handleModeChange("tun")}
              className={`flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-medium transition cursor-pointer ${
                status.mode === "tun"
                  ? "bg-slate-800 text-cyan-300 shadow-sm"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              TUN
            </button>
          </div>
        </div>

        {/* Add Subscription / Key */}
        <div className="border-b border-slate-800/70 p-4">
          <label className="mb-1.5 block text-[11px] font-medium uppercase tracking-wider text-slate-400">
            Подписка или ключ
          </label>
          <div className="flex gap-1.5">
            <input
              type="text"
              value={inputUrl}
              onChange={(e) => setInputUrl(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleAddOrImport()}
              placeholder="https://... или vless://..."
              className="w-full rounded-lg border border-slate-800 bg-slate-900/80 px-2.5 py-1.5 text-xs text-slate-200 placeholder:text-slate-600 focus:border-cyan-500/60 focus:outline-none"
            />
            <button
              onClick={() => handleAddOrImport()}
              disabled={isImporting || !inputUrl.trim()}
              title="Добавить"
              className="flex shrink-0 items-center justify-center rounded-lg bg-cyan-500/20 px-2.5 text-cyan-300 border border-cyan-500/30 hover:bg-cyan-500/30 disabled:opacity-40 cursor-pointer"
            >
              {isImporting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Plus className="h-4 w-4" />
              )}
            </button>
          </div>
        </div>

        {/* Subscriptions List */}
        <div className="flex-1 overflow-y-auto p-3 space-y-2">
          {subscriptions.length > 0 && (
            <div className="flex items-center justify-between px-1 pb-0.5 text-[11px] text-slate-400">
              <span>Подписки ({subscriptions.length})</span>
              {selectedSubId && (
                <button
                  onClick={() => setSelectedSubId(null)}
                  className="text-cyan-400 hover:text-cyan-300 cursor-pointer"
                >
                  Показать все
                </button>
              )}
            </div>
          )}
          {subscriptions.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-800 p-4 text-center text-xs text-slate-500">
              Добавьте URL подписки или вставьте URI-ключ
            </div>
          ) : (
            subscriptions.map((sub) => {
              const used = (sub.upload_bytes ?? 0) + (sub.download_bytes ?? 0);
              const total = sub.total_bytes ?? 0;
              const pct = total > 0 ? Math.min(100, Math.round((used / total) * 100)) : 0;
              const isSelected = selectedSubId === sub.id;

              return (
                <div
                  key={sub.id}
                  onClick={() => setSelectedSubId(isSelected ? null : sub.id)}
                  className={`rounded-xl border p-3 text-xs transition cursor-pointer ${
                    isSelected
                      ? "border-cyan-500/60 bg-cyan-500/10 shadow-[0_0_15px_rgba(34,211,238,0.08)]"
                      : "border-slate-800/80 bg-slate-900/50 hover:border-slate-700"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-slate-200 truncate">{sub.name}</span>
                    <div className="flex items-center gap-1 shrink-0">
                      {sub.url.startsWith("http") && (
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            handleRefreshSub(sub);
                          }}
                          disabled={refreshingSubId === sub.id}
                          title="Обновить подписку"
                          className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-cyan-300 cursor-pointer"
                        >
                          <RefreshCw
                            className={`h-3.5 w-3.5 ${
                              refreshingSubId === sub.id ? "animate-spin text-cyan-400" : ""
                            }`}
                          />
                        </button>
                      )}
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          if (selectedSubId === sub.id) setSelectedSubId(null);
                          handleDeleteSub(sub.id);
                        }}
                        title="Удалить"
                        className="rounded p-1 text-slate-500 hover:bg-slate-800 hover:text-rose-400 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="mt-1.5 flex items-center justify-between text-[11px] text-slate-400">
                    <span>{sub.node_count} серв.</span>
                    <span>{formatExpire(sub.expire_timestamp)}</span>
                  </div>

                  {total > 0 && (
                    <div className="mt-2">
                      <div className="mb-1 flex justify-between text-[10px] text-slate-500">
                        <span>{formatBytes(used)}</span>
                        <span>{formatBytes(total)}</span>
                      </div>
                      <div className="h-1 w-full overflow-hidden rounded-full bg-slate-800">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-cyan-400 to-indigo-400"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </aside>

      {/* Main Content: Search, Filters & Virtualized Server List */}
      <main className="flex flex-1 flex-col overflow-hidden">
        {/* Deep Link Import Banner */}
        {deepLinkPrompt && (
          <div className="flex items-center justify-between gap-3 border-b border-cyan-500/30 bg-cyan-500/10 px-5 py-2.5 text-xs">
            <div className="flex items-center gap-2 min-w-0">
              <Link2 className="h-4 w-4 shrink-0 text-cyan-400" />
              <span className="truncate text-cyan-100">
                Импорт по ссылке ({deepLinkPrompt.kind === "url" ? "подписка" : "ключ"}):{" "}
                <code className="text-cyan-300">{deepLinkPrompt.value}</code>
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                onClick={() => handleAddOrImport(deepLinkPrompt.value, deepLinkPrompt.name)}
                disabled={isImporting}
                className="flex items-center gap-1 rounded-md bg-cyan-500 px-2.5 py-1 font-medium text-slate-950 hover:bg-cyan-400 cursor-pointer"
              >
                <Check className="h-3.5 w-3.5" />
                Добавить
              </button>
              <button
                onClick={() => setDeepLinkPrompt(null)}
                className="rounded p-1 text-slate-400 hover:text-slate-200 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}

        {/* Error Banner */}
        {errorBanner && (
          <div className="flex items-center justify-between gap-3 border-b border-rose-500/30 bg-rose-500/10 px-5 py-2 text-xs text-rose-200">
            <span className="truncate">{errorBanner}</span>
            <button
              onClick={() => setErrorBanner(null)}
              className="rounded p-0.5 text-rose-300 hover:text-white cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Toolbar: Search, Protocol Filter, Sort & Ping All */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800/70 bg-[#090c13] px-5 py-3.5">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={`Поиск среди ${nodes.length} серверов...`}
              className="w-full rounded-xl border border-slate-800 bg-slate-900/70 py-2 pl-9 pr-3 text-xs text-slate-200 placeholder:text-slate-500 focus:border-cyan-500/60 focus:outline-none"
            />
          </div>

          <div className="flex items-center gap-1.5">
            {PROTOCOLS.map((proto) => (
              <button
                key={proto}
                onClick={() => setProtocolFilter(proto)}
                className={`rounded-lg px-2.5 py-1.5 text-[11px] font-medium uppercase transition cursor-pointer ${
                  protocolFilter === proto
                    ? "bg-cyan-500/20 text-cyan-300 border border-cyan-500/30"
                    : "bg-slate-900 text-slate-400 border border-slate-800 hover:text-slate-200"
                }`}
              >
                {proto}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => setOnlyFavorites((v) => !v)}
              className={`flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition cursor-pointer ${
                onlyFavorites
                  ? "border-amber-500/40 bg-amber-500/15 text-amber-300"
                  : "border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200"
              }`}
            >
              <Star className={`h-3.5 w-3.5 ${onlyFavorites ? "fill-amber-400 text-amber-400" : ""}`} />
              Избранное
            </button>

            <button
              onClick={() => setSortByPing((v) => !v)}
              className={`flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition cursor-pointer ${
                sortByPing
                  ? "border-cyan-500/40 bg-cyan-500/15 text-cyan-300"
                  : "border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200"
              }`}
            >
              <ArrowUpDown className="h-3.5 w-3.5" />
              По пингу
            </button>

            <button
              onClick={handlePingAll}
              disabled={isPinging || nodes.length === 0}
              className="flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800/80 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
            >
              {isPinging ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-cyan-400" />
              ) : (
                <Activity className="h-3.5 w-3.5 text-cyan-400" />
              )}
              Пинг всех
            </button>
          </div>
        </div>

        {/* Virtualized Server List */}
        <div ref={listParentRef} className="flex-1 overflow-y-auto px-5 py-3">
          {filteredNodes.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center text-slate-500">
              <Shield className="mb-3 h-10 w-10 text-slate-700" />
              <p className="text-sm font-medium text-slate-400">
                {nodes.length === 0 ? "Нет серверов" : "Ничего не найдено"}
              </p>
              <p className="mt-1 text-xs text-slate-600">
                {nodes.length === 0
                  ? "Добавьте подписку или ключ слева"
                  : "Измените поисковый запрос или фильтр протокола"}
              </p>
            </div>
          ) : (
            <div
              style={{
                height: `${rowVirtualizer.getTotalSize()}px`,
                width: "100%",
                position: "relative",
              }}
            >
              {rowVirtualizer.getVirtualItems().map((virtualRow) => {
                const node = filteredNodes[virtualRow.index];
                const isActive = status.active_node_id === node.id;

                return (
                  <div
                    key={node.id}
                    style={{
                      position: "absolute",
                      top: 0,
                      left: 0,
                      width: "100%",
                      height: `${virtualRow.size}px`,
                      transform: `translateY(${virtualRow.start}px)`,
                    }}
                    className="pb-1.5"
                  >
                    <button
                      onClick={() => handleSelectNode(node.id)}
                      className={`flex h-full w-full items-center justify-between rounded-xl border px-4 text-left transition cursor-pointer ${
                        isActive
                          ? "border-cyan-500/50 bg-cyan-500/10 shadow-[0_0_20px_rgba(34,211,238,0.08)]"
                          : "border-slate-800/70 bg-[#0c1018] hover:border-slate-700 hover:bg-[#101521]"
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div
                          className={`h-2 w-2 shrink-0 rounded-full ${
                            isActive
                              ? status.connected
                                ? "bg-emerald-400 shadow-[0_0_8px_#34d399]"
                                : "bg-cyan-400"
                              : "bg-slate-700"
                          }`}
                        />
                        {node.country && (
                          <span className="shrink-0 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-semibold text-slate-300">
                            {node.country}
                          </span>
                        )}
                        <div className="min-w-0">
                          <div className="truncate text-xs font-medium text-slate-100">
                            {node.name}
                          </div>
                          <div className="truncate text-[11px] text-slate-500">
                            {node.address}:{node.port}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-3 shrink-0 ml-3">
                        <span className="rounded-md border border-slate-800 bg-slate-900 px-2 py-0.5 text-[10px] font-semibold uppercase text-slate-400">
                          {node.protocol}
                        </span>
                        <div
                          className={`flex w-16 items-center justify-end gap-1 text-xs font-mono ${latencyColor(
                            node.latency_ms
                          )}`}
                        >
                          <Wifi className="h-3 w-3 opacity-70" />
                          <span>{node.latency_ms != null ? `${node.latency_ms}ms` : "—"}</span>
                        </div>
                        <span
                          role="button"
                          onClick={(e) => handleToggleFavorite(e, node.id)}
                          title={node.is_favorite ? "Убрать из избранного" : "В избранное"}
                          className="rounded p-1 text-slate-500 hover:bg-slate-800 hover:text-amber-400"
                        >
                          <Star
                            className={`h-3.5 w-3.5 ${
                              node.is_favorite ? "fill-amber-400 text-amber-400" : ""
                            }`}
                          />
                        </span>
                      </div>
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </main>

      {/* Settings Modal */}
      {showSettings && (
        <SettingsModal
          settings={settings}
          mode={status.mode}
          onClose={() => setShowSettings(false)}
          onSave={handleSaveSettings}
        />
      )}

      {/* TUN Admin Elevation Modal */}
      {tunAdminPrompt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-[#0d111a] p-5 shadow-2xl">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400 border border-amber-500/30">
                <ShieldAlert className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-sm font-semibold text-slate-100">
                  Требуются права администратора
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-slate-400">
                  Для работы режима <span className="text-cyan-300 font-medium">TUN</span> (системный виртуальный адаптер) приложение должно быть запущено от имени администратора.
                </p>
              </div>
            </div>

            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                onClick={handleCancelTunAdmin}
                className="rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800 cursor-pointer"
              >
                Отмена (System Proxy)
              </button>
              <button
                onClick={handleRelaunchAdmin}
                className="rounded-xl bg-cyan-500 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-400 cursor-pointer"
              >
                Перезапустить от админа
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
