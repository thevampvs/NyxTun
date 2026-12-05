import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  Activity,
  ArrowUpDown,
  Check,
  Download,
  Globe,
  Link2,
  Loader2,
  Plus,
  Power,
  RefreshCw,
  Search,
  Server,
  Settings,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Star,
  Trash2,
  X,
} from "lucide-react";
import "./App.css";
import { ConnectionsModal } from "./ConnectionsModal";
import { getIntlLocale, normalizeLang, t, type LangCode } from "./i18n";
import { SettingsModal } from "./SettingsModal";
import type {
  AppSettings,
  ConnectionStatus,
  DeepLinkPayload,
  InitialStateDto,
  IpInfo,
  PingResult,
  ProxyMode,
  ServerNodeDto,
  SubscriptionInfo,
  TrafficStats,
  UpdateInfo,
} from "./types";

const PROTOCOLS = ["all", "vless", "vmess", "trojan", "ss", "hy2"] as const;

function formatBytes(bytes: number | null | undefined): string {
  if (bytes == null || bytes < 0) return "—";
  if (bytes === 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / Math.pow(1024, i)).toFixed(i >= 2 ? 1 : 0)} ${units[i]}`;
}

function formatExpire(ts: number | null | undefined, lang: LangCode): string {
  if (!ts) return t(lang, "noExpiry");
  const d = new Date(ts * 1000);
  return d.toLocaleDateString(getIntlLocale(lang), { day: "2-digit", month: "short", year: "numeric" });
}

function latencyColor(ms: number | null): string {
  if (ms == null) return "text-zinc-600";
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
  const [showConnections, setShowConnections] = useState(false);
  const [mobileTab, setMobileTab] = useState<"home" | "servers">("home");
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
  const [traffic, setTraffic] = useState<TrafficStats | null>(null);
  const [ipInfo, setIpInfo] = useState<IpInfo | null>(null);
  const [checkingIp, setCheckingIp] = useState(false);
  const [settings, setSettings] = useState<AppSettings>({
    language: "ru",
    mixed_port: 10808,
    remote_dns: "1.1.1.1",
    dns_strategy: "prefer_ipv4",
    tun_stack: "system",
    strict_route: true,
    bypass_lan: true,
    bypass_ru: false,
    adblock: false,
    auto_connect: false,
    autostart: false,
    start_minimized: false,
    show_notification: true,
    app_split_mode: "all",
    split_apps: [],
    direct_domains: [],
    proxy_domains: [],
    theme: {
      name: "Obsidian",
      accent: "#10b981",
      bg_color: "#09090b",
      surface_color: "#101013",
      bg_image: "",
      bg_blur: 8,
      bg_dim: 65,
      panel_opacity: 88,
    },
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

    invoke<UpdateInfo | null>("check_for_updates")
      .then((info) => {
        if (info) setUpdateInfo(info);
      })
      .catch(() => {
        // Ignore offline/update check errors silently
      });

    const unlistenStatus = listen<ConnectionStatus>("connection-status", (e) => {
      setStatus(e.payload);
      if (!e.payload.connected) {
        setTraffic(null);
      }
      if (e.payload.error) {
        setErrorBanner(e.payload.error);
      }
    });

    const unlistenTraffic = listen<TrafficStats>("traffic-stats", (e) => {
      setTraffic(e.payload);
    });

    const unlistenDeepLink = listen<DeepLinkPayload>("deep-link-import", (e) => {
      setDeepLinkPrompt(e.payload);
    });

    const syncVpn = () => {
      invoke<ConnectionStatus>("sync_vpn_status")
        .then((next) => {
          setStatus(next);
          if (!next.connected) setTraffic(null);
        })
        .catch(() => {});
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") syncVpn();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", syncVpn);

    return () => {
      unlistenStatus.then((fn) => fn());
      unlistenTraffic.then((fn) => fn());
      unlistenDeepLink.then((fn) => fn());
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", syncVpn);
    };
  }, [applyInitialState]);

  const navStateRef = useRef({ showSettings, showConnections, tunAdminPrompt, mobileTab });
  navStateRef.current = { showSettings, showConnections, tunAdminPrompt, mobileTab };

  useEffect(() => {
    const onPopState = () => {
      const cur = navStateRef.current;
      if (cur.showSettings) {
        setShowSettings(false);
      } else if (cur.showConnections) {
        setShowConnections(false);
      } else if (cur.tunAdminPrompt) {
        setTunAdminPrompt(false);
      } else if (cur.mobileTab === "servers") {
        setMobileTab("home");
      }
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  const openSettingsModal = () => {
    window.history.pushState({ nyx: "settings" }, "");
    setShowSettings(true);
  };

  const closeSettingsModal = () => {
    if (window.history.state?.nyx === "settings") {
      window.history.back();
    } else {
      setShowSettings(false);
    }
  };

  const openConnectionsModal = () => {
    window.history.pushState({ nyx: "connections" }, "");
    setShowConnections(true);
  };

  const closeConnectionsModal = () => {
    if (window.history.state?.nyx === "connections") {
      window.history.back();
    } else {
      setShowConnections(false);
    }
  };

  const switchMobileTab = (tab: "home" | "servers") => {
    if (tab === "servers" && mobileTab !== "servers") {
      window.history.pushState({ nyx: "servers" }, "");
    }
    setMobileTab(tab);
  };

  const handleToggleConnect = async () => {
    setErrorBanner(null);
    const isMob = status.platform === "android" || status.platform === "ios";
    if (!isMob && !status.connected && status.mode === "tun" && !status.is_admin) {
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

  const handleCheckIp = async () => {
    if (checkingIp) return;
    setCheckingIp(true);
    try {
      const info = await invoke<IpInfo>("check_external_ip");
      setIpInfo(info);
    } catch (err) {
      setErrorBanner(String(err));
    } finally {
      setCheckingIp(false);
    }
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
    estimateSize: () => 52,
    overscan: 12,
  });

  const lang = normalizeLang(settings.language);
  const isMobilePlatform = status.platform === "android" || status.platform === "ios";
  const theme = settings.theme;
  const hasBgImage = Boolean(theme?.bg_image?.trim());
  const surfaceAlpha = hasBgImage ? (theme?.panel_opacity ?? 88) / 100 : 1;

  const hexToRgba = (hex: string, alpha: number) => {
    const clean = hex.replace("#", "");
    if (clean.length !== 6) return `rgba(16, 16, 19, ${alpha})`;
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  };

  return (
    <div
      className="relative flex flex-col md:flex-row h-screen w-screen overflow-hidden text-zinc-200 pt-safe"
      style={{ backgroundColor: theme?.bg_color || "#09090b" }}
    >
      {/* Custom Background Image Layer */}
      {hasBgImage && (
        <>
          <div
            className="pointer-events-none fixed inset-0 z-0 bg-cover bg-center scale-105"
            style={{
              backgroundImage: `url("${theme.bg_image}")`,
              filter: `blur(${theme.bg_blur ?? 8}px)`,
            }}
          />
          <div
            className="pointer-events-none fixed inset-0 z-0"
            style={{ backgroundColor: `rgba(0, 0, 0, ${(theme.bg_dim ?? 65) / 100})` }}
          />
        </>
      )}

      {/* Left Sidebar (Home view on mobile) */}
      <aside
        className={`relative z-10 w-full md:w-76 flex-1 md:flex-initial shrink-0 flex-col md:border-r border-zinc-800/80 backdrop-blur-md overflow-hidden ${
          mobileTab === "home" ? "flex" : "hidden md:flex"
        }`}
        style={{ backgroundColor: hexToRgba(theme?.surface_color || "#101013", surfaceAlpha) }}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-zinc-800/70 px-4 py-3.5">
          <div className="flex items-center gap-2.5">
            <img
              src="/nyxtun-logo.png"
              alt="NyxTun"
              className="h-7 w-7 rounded-md object-cover"
            />
            <div className="leading-tight">
              <div className="text-[13px] font-semibold text-zinc-100">NyxTun</div>
              <div className="text-[11px] text-zinc-500">sing-box core</div>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <span
              className={`inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-[11px] font-medium ${
                status.connected
                  ? "bg-emerald-500/10 text-emerald-400 border border-emerald-500/25"
                  : "bg-zinc-900 text-zinc-500 border border-zinc-800"
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  status.connected ? "bg-emerald-400" : "bg-zinc-600"
                }`}
              />
              {status.connected ? "Online" : "Offline"}
            </span>
            <button
              onClick={openSettingsModal}
              title={t(lang, "settings")}
              className="rounded-md border border-zinc-800 bg-zinc-900/90 p-1.5 text-zinc-400 hover:border-zinc-700 hover:text-zinc-100 transition cursor-pointer"
            >
              <Settings className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Connection Control */}
        <div className="flex flex-col gap-4 border-b border-zinc-800/70 px-4 py-6">
          <button
            onClick={handleToggleConnect}
            disabled={isConnecting}
            className={`group flex w-full flex-col items-center justify-center gap-3 rounded-xl border px-4 py-6 text-center transition cursor-pointer ${
              status.connected
                ? "border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/15"
                : "border-zinc-800 bg-zinc-900/80 hover:border-zinc-700 hover:bg-zinc-900"
            } disabled:opacity-60`}
          >
            <div
              className={`flex h-16 w-16 items-center justify-center rounded-full border transition ${
                status.connected
                  ? ""
                  : "border-zinc-700 bg-zinc-800 text-zinc-300 group-hover:border-zinc-500 group-hover:text-white"
              }`}
              style={
                status.connected
                  ? {
                      borderColor: theme?.accent || "#10b981",
                      backgroundColor: hexToRgba(theme?.accent || "#10b981", 0.18),
                      color: theme?.accent || "#10b981",
                    }
                  : undefined
              }
            >
              {isConnecting ? (
                <Loader2 className="h-7 w-7 animate-spin" />
              ) : (
                <Power className="h-7 w-7" />
              )}
            </div>
            <div className="w-full min-w-0">
              <div className="text-[14px] font-semibold text-zinc-100">
                {isConnecting
                  ? t(lang, "applying")
                  : status.connected
                  ? t(lang, "connected")
                  : t(lang, "connect")}
              </div>
              <div className="mt-1 truncate text-[11px] text-zinc-400">
                {status.active_node_name ?? t(lang, "noServerSelected")}
              </div>
            </div>
          </button>

          {/* Mode Switcher (Desktop only; Android/iOS use native system VPN) */}
          {!isMobilePlatform && (
            <div className="grid grid-cols-2 rounded-lg bg-zinc-950 p-0.5 border border-zinc-800/90">
              <button
                onClick={() => handleModeChange("system_proxy")}
                className={`flex items-center justify-center gap-1.5 rounded-md py-1.5 text-[12px] font-medium transition cursor-pointer ${
                  status.mode === "system_proxy"
                    ? "bg-zinc-800 text-zinc-100"
                    : "text-zinc-500 hover:text-zinc-300"
                }`}
              >
                <Globe className="h-3.5 w-3.5" />
                System Proxy
              </button>
              <button
                onClick={() => handleModeChange("tun")}
                className={`flex items-center justify-center gap-1.5 rounded-md py-1.5 text-[12px] font-medium transition cursor-pointer ${
                  status.mode === "tun"
                    ? "bg-zinc-800 text-zinc-100"
                    : "text-zinc-500 hover:text-zinc-300"
                }`}
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                TUN
              </button>
            </div>
          )}

          {/* Live Speed + IP Check */}
          <div className="flex items-center justify-between text-[11px] text-zinc-400">
            <div className="font-mono tabular-nums">
              {status.connected && traffic ? (
                <span>
                  <span className="text-emerald-400">↓ {formatBytes(traffic.down_bps)}/s</span>
                  {" · "}
                  <span className="text-zinc-300">↑ {formatBytes(traffic.up_bps)}/s</span>
                </span>
              ) : (
                <span className="text-zinc-600">↓ 0 B/s · ↑ 0 B/s</span>
              )}
            </div>
            <button
              onClick={handleCheckIp}
              disabled={checkingIp}
              title={t(lang, "checkIp")}
              className="rounded border border-zinc-800 bg-zinc-900 px-2 py-0.5 text-[10px] font-medium text-zinc-300 hover:border-zinc-700 hover:text-white cursor-pointer"
            >
              {checkingIp ? "..." : ipInfo ? `${ipInfo.country_code ?? ""} ${ipInfo.ip}` : t(lang, "checkIp")}
            </button>
          </div>
        </div>

        {/* Add Subscription / Key */}
        <div className="border-b border-zinc-800/70 px-4 py-3">
          <div className="flex gap-1.5">
            <input
              type="text"
              value={inputUrl}
              onChange={(e) => setInputUrl(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleAddOrImport()}
              placeholder={t(lang, "subPlaceholder")}
              className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-[12px] text-zinc-200 placeholder:text-zinc-600 focus:border-zinc-600 focus:outline-none"
            />
            <button
              onClick={() => handleAddOrImport()}
              disabled={isImporting || !inputUrl.trim()}
              title={t(lang, "add")}
              className="flex shrink-0 items-center justify-center rounded-md bg-zinc-100 px-2.5 text-zinc-950 hover:bg-white disabled:opacity-35 transition cursor-pointer"
            >
              {isImporting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Plus className="h-3.5 w-3.5" />
              )}
            </button>
          </div>
        </div>

        {/* Subscriptions List */}
        <div className="flex-1 overflow-y-auto p-3 space-y-1.5">
          {subscriptions.length > 0 && (
            <div className="flex items-center justify-between px-1 pb-1 text-[11px] text-zinc-500">
              <span>{t(lang, "subscriptions")} ({subscriptions.length})</span>
              {selectedSubId && (
                <button
                  onClick={() => setSelectedSubId(null)}
                  className="text-zinc-300 hover:text-white cursor-pointer"
                >
                  {t(lang, "resetFilter")}
                </button>
              )}
            </div>
          )}
          {subscriptions.length === 0 ? (
            <div className="rounded-lg border border-dashed border-zinc-800 p-4 text-center text-[12px] text-zinc-500">
              {t(lang, "noSubscriptions")}
            </div>
          ) : (
            subscriptions.map((sub) => {
              const used = (sub.upload_bytes ?? 0) + (sub.download_bytes ?? 0);
              const total = sub.total_bytes ?? 0;
              const pct = total > 0 ? Math.min(100, Math.round((used / total) * 100)) : 0;
              const isSelected = selectedSubId === sub.id;
              const isExpired =
                sub.expire_timestamp != null &&
                sub.expire_timestamp > 0 &&
                sub.expire_timestamp * 1000 < Date.now();
              const isExhausted = total > 0 && used >= total;

              return (
                <div
                  key={sub.id}
                  onClick={() => setSelectedSubId(isSelected ? null : sub.id)}
                  className={`rounded-lg border p-2.5 text-[12px] transition cursor-pointer ${
                    isExpired || isExhausted
                      ? "border-rose-500/40 bg-rose-500/5"
                      : isSelected
                      ? "border-zinc-500 bg-zinc-800/70"
                      : "border-zinc-800/80 bg-zinc-900/50 hover:border-zinc-700"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="font-medium text-zinc-200 truncate">{sub.name}</span>
                      {(isExpired || isExhausted) && (
                        <span className="shrink-0 rounded bg-rose-500/20 px-1.5 py-0.5 text-[9px] font-semibold uppercase text-rose-300 border border-rose-500/30">
                          {isExpired ? t(lang, "expired") : t(lang, "limitReached")}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-0.5 shrink-0">
                      {sub.url.startsWith("http") && (
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            handleRefreshSub(sub);
                          }}
                          disabled={refreshingSubId === sub.id}
                          title="Обновить подписку"
                          className="rounded p-1 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200 cursor-pointer"
                        >
                          <RefreshCw
                            className={`h-3.5 w-3.5 ${
                              refreshingSubId === sub.id ? "animate-spin text-zinc-200" : ""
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
                        className="rounded p-1 text-zinc-500 hover:bg-zinc-800 hover:text-rose-400 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="mt-1 flex items-center justify-between text-[11px] text-zinc-500 tabular-nums">
                    <span>{sub.node_count} {t(lang, "serversShort")}</span>
                    <span>{formatExpire(sub.expire_timestamp, lang)}</span>
                  </div>

                  {total > 0 && (
                    <div className="mt-2">
                      <div className="mb-1 flex justify-between text-[10px] text-zinc-500 tabular-nums">
                        <span>{formatBytes(used)}</span>
                        <span>{formatBytes(total)}</span>
                      </div>
                      <div className="h-1 w-full overflow-hidden rounded-full bg-zinc-800">
                        <div
                          className="h-full rounded-full bg-zinc-300"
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

      {/* Main Content (Servers view on mobile) */}
      <main
        className={`relative z-10 flex-1 flex-col overflow-hidden ${
          mobileTab === "servers" ? "flex" : "hidden md:flex"
        }`}
        style={
          hasBgImage
            ? { backgroundColor: hexToRgba(theme?.bg_color || "#09090b", Math.max(0.2, surfaceAlpha * 0.65)) }
            : undefined
        }
      >
        {/* GitHub Update Banner */}
        {updateInfo && (
          <div className="flex items-center justify-between gap-3 border-b border-emerald-500/25 bg-emerald-500/10 px-5 py-2 text-[12px]">
            <div className="flex items-center gap-2 min-w-0">
              <Download className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
              <span className="truncate text-zinc-200">
                {t(lang, "updateAvailable")} <b>NyxTun v{updateInfo.latest_version}</b>{" "}
                <span className="text-zinc-400">({t(lang, "installed")} v{updateInfo.current_version})</span>
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                onClick={() => openUrl(updateInfo.download_url)}
                className="rounded-md bg-emerald-500 px-2.5 py-1 text-[11px] font-semibold text-zinc-950 hover:bg-emerald-400 cursor-pointer"
              >
                {status.platform === "android" ? t(lang, "downloadApk") : t(lang, "downloadExe")}
              </button>
              <button
                onClick={() => openUrl(updateInfo.release_url)}
                className="rounded-md border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-[11px] font-medium text-zinc-300 hover:bg-zinc-800 cursor-pointer"
              >
                GitHub
              </button>
              <button
                onClick={() => setUpdateInfo(null)}
                className="rounded p-1 text-zinc-400 hover:text-zinc-200 cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Deep Link Import Banner */}
        {deepLinkPrompt && (
          <div className="flex items-center justify-between gap-3 border-b border-zinc-800 bg-zinc-900 px-5 py-2 text-[12px]">
            <div className="flex items-center gap-2 min-w-0">
              <Link2 className="h-3.5 w-3.5 shrink-0 text-zinc-300" />
              <span className="truncate text-zinc-200">
                Импорт ({deepLinkPrompt.kind === "url" ? "подписка" : "ключ"}):{" "}
                <code className="text-zinc-400">{deepLinkPrompt.value}</code>
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                onClick={() => handleAddOrImport(deepLinkPrompt.value, deepLinkPrompt.name)}
                disabled={isImporting}
                className="flex items-center gap-1 rounded-md bg-zinc-100 px-2.5 py-1 text-[11px] font-semibold text-zinc-950 hover:bg-white cursor-pointer"
              >
                <Check className="h-3 w-3" />
                Добавить
              </button>
              <button
                onClick={() => setDeepLinkPrompt(null)}
                className="rounded p-1 text-zinc-400 hover:text-zinc-200 cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Error Banner */}
        {errorBanner && (
          <div className="flex items-center justify-between gap-3 border-b border-rose-500/25 bg-rose-500/10 px-5 py-2 text-[12px] text-rose-200">
            <span className="truncate font-mono text-[11px]">{errorBanner}</span>
            <button
              onClick={() => setErrorBanner(null)}
              className="rounded p-0.5 text-rose-300 hover:text-white cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-zinc-800/70 bg-[#0d0d10] px-5 py-3">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={`${t(lang, "searchPlaceholder")} (${nodes.length})...`}
              className="w-full rounded-md border border-zinc-800 bg-zinc-950 py-1.5 pl-8 pr-3 text-[12px] text-zinc-200 placeholder:text-zinc-600 focus:border-zinc-600 focus:outline-none"
            />
          </div>

          <div className="flex items-center gap-1">
            {PROTOCOLS.map((proto) => (
              <button
                key={proto}
                onClick={() => setProtocolFilter(proto)}
                className={`rounded-md px-2 py-1 text-[11px] font-medium uppercase transition cursor-pointer ${
                  protocolFilter === proto
                    ? "bg-zinc-200 text-zinc-950"
                    : "bg-zinc-900 text-zinc-400 border border-zinc-800 hover:text-zinc-200"
                }`}
              >
                {proto}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5">
            <button
              onClick={() => setOnlyFavorites((v) => !v)}
              className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-[12px] font-medium transition cursor-pointer ${
                onlyFavorites
                  ? "border-amber-500/40 bg-amber-500/10 text-amber-300"
                  : "border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-zinc-200"
              }`}
            >
              <Star className={`h-3.5 w-3.5 ${onlyFavorites ? "fill-amber-400 text-amber-400" : ""}`} />
              {t(lang, "favorites")}
            </button>

            <button
              onClick={() => setSortByPing((v) => !v)}
              className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-[12px] font-medium transition cursor-pointer ${
                sortByPing
                  ? "border-zinc-600 bg-zinc-800 text-zinc-100"
                  : "border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-zinc-200"
              }`}
            >
              <ArrowUpDown className="h-3.5 w-3.5" />
              {t(lang, "pingSort")}
            </button>

            <button
              onClick={handlePingAll}
              disabled={isPinging || nodes.length === 0}
              className="flex items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-800 px-2.5 py-1.5 text-[12px] font-medium text-zinc-100 hover:bg-zinc-700 disabled:opacity-40 transition cursor-pointer"
            >
              {isPinging ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Activity className="h-3.5 w-3.5" />
              )}
              {t(lang, "pingAll")}
            </button>

            <button
              onClick={openConnectionsModal}
              disabled={!status.connected}
              title={t(lang, "activeConnections")}
              className="flex items-center gap-1.5 rounded-md border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-[12px] font-medium text-zinc-300 hover:bg-zinc-800 disabled:opacity-40 transition cursor-pointer"
            >
              {t(lang, "connections")}
            </button>
          </div>
        </div>

        {/* Virtualized Server List */}
        <div ref={listParentRef} className="flex-1 overflow-y-auto px-5 py-2.5">
          {filteredNodes.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center text-zinc-500">
              <Shield className="mb-2.5 h-8 w-8 text-zinc-700" />
              <p className="text-[13px] font-medium text-zinc-400">
                {nodes.length === 0 ? t(lang, "noServers") : t(lang, "nothingFound")}
              </p>
              <p className="mt-0.5 text-[12px] text-zinc-600">
                {nodes.length === 0 ? t(lang, "addLeftHint") : t(lang, "changeFilterHint")}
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
                    className="pb-1"
                  >
                    <button
                      onClick={() => handleSelectNode(node.id)}
                      className={`flex h-full w-full items-center justify-between rounded-lg border px-3.5 text-left transition cursor-pointer ${
                        isActive
                          ? "border-zinc-500 bg-zinc-800/75"
                          : "border-zinc-800/70 bg-[#101014] hover:border-zinc-700 hover:bg-[#141419]"
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div
                          className={`h-2 w-2 shrink-0 rounded-full ${
                            isActive
                              ? status.connected
                                ? "bg-emerald-400"
                                : "bg-zinc-200"
                              : "bg-zinc-700"
                          }`}
                        />
                        {node.country && (
                          <span className="shrink-0 rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] font-semibold text-zinc-300">
                            {node.country}
                          </span>
                        )}
                        <div className="min-w-0">
                          <div className="truncate text-[12.5px] font-medium text-zinc-100">
                            {node.name}
                          </div>
                          <div className="truncate font-mono text-[11px] text-zinc-500">
                            {node.address}:{node.port}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2.5 shrink-0 ml-3">
                        <span className="rounded border border-zinc-800 bg-zinc-900 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-zinc-400">
                          {node.protocol}
                        </span>
                        <div
                          className={`w-14 text-right font-mono text-[12px] tabular-nums ${latencyColor(
                            node.latency_ms
                          )}`}
                        >
                          {node.latency_ms != null ? `${node.latency_ms} ms` : "—"}
                        </div>
                        <span
                          role="button"
                          onClick={(e) => handleToggleFavorite(e, node.id)}
                          title={node.is_favorite ? "Убрать из избранного" : "В избранное"}
                          className="rounded p-1 text-zinc-500 hover:bg-zinc-800 hover:text-amber-400"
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

      {/* Mobile Bottom Navigation Bar */}
      <nav
        className="relative z-20 grid grid-cols-4 border-t border-zinc-800/80 md:hidden pb-safe"
        style={{ backgroundColor: hexToRgba(theme?.surface_color || "#101013", 0.96) }}
      >
        <button
          onClick={() => switchMobileTab("home")}
          className={`flex flex-col items-center justify-center gap-1 py-2.5 text-[10px] font-medium transition ${
            mobileTab === "home" ? "text-zinc-100" : "text-zinc-500"
          }`}
        >
          <Power className="h-4 w-4" />
          <span>{t(lang, "navHome")}</span>
        </button>
        <button
          onClick={() => switchMobileTab("servers")}
          className={`flex flex-col items-center justify-center gap-1 py-2.5 text-[10px] font-medium transition ${
            mobileTab === "servers" ? "text-zinc-100" : "text-zinc-500"
          }`}
        >
          <Server className="h-4 w-4" />
          <span>
            {t(lang, "navServers")} ({nodes.length})
          </span>
        </button>
        <button
          onClick={() => status.connected && openConnectionsModal()}
          disabled={!status.connected}
          className="flex flex-col items-center justify-center gap-1 py-2.5 text-[10px] font-medium text-zinc-500 disabled:opacity-40"
        >
          <Activity className="h-4 w-4" />
          <span>{t(lang, "connections")}</span>
        </button>
        <button
          onClick={openSettingsModal}
          className="flex flex-col items-center justify-center gap-1 py-2.5 text-[10px] font-medium text-zinc-500"
        >
          <Settings className="h-4 w-4" />
          <span>{t(lang, "settings")}</span>
        </button>
      </nav>

      {/* Settings Modal */}
      {showSettings && (
        <SettingsModal
          settings={settings}
          mode={status.mode}
          platform={status.platform}
          onClose={closeSettingsModal}
          onSave={handleSaveSettings}
          onProfileImported={applyInitialState}
        />
      )}

      {/* Connections Monitor Modal */}
      {showConnections && (
        <ConnectionsModal lang={lang} onClose={closeConnectionsModal} />
      )}

      {/* TUN Admin Elevation Modal */}
      {tunAdminPrompt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-xl border border-zinc-800 bg-[#101014] p-5 shadow-2xl">
            <div className="flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-400 border border-amber-500/30">
                <ShieldAlert className="h-4 w-4" />
              </div>
              <div>
                <h2 className="text-[13px] font-semibold text-zinc-100">
                  {t(lang, "adminRequired")}
                </h2>
                <p className="mt-1 text-[12px] leading-relaxed text-zinc-400">
                  {t(lang, "adminTunDesc")}
                </p>
              </div>
            </div>

            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                onClick={handleCancelTunAdmin}
                className="rounded-md border border-zinc-700 bg-zinc-900 px-3.5 py-1.5 text-[12px] font-medium text-zinc-300 hover:bg-zinc-800 cursor-pointer"
              >
                {t(lang, "cancelProxy")}
              </button>
              <button
                onClick={handleRelaunchAdmin}
                className="rounded-md bg-zinc-100 px-3.5 py-1.5 text-[12px] font-semibold text-zinc-950 hover:bg-white cursor-pointer"
              >
                {t(lang, "relaunchAdmin")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
