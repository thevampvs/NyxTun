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
  Folder,
  FolderPlus,
  Globe,
  Layers,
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
  Signal,
  Star,
  Trash2,
  X,
  Zap,
} from "lucide-react";
import "./App.css";
import { BackgroundCanvas } from "./components/BackgroundCanvas";
import { ConnectionsModal } from "./ConnectionsModal";
import { getIntlLocale, normalizeLang, t, type LangCode } from "./i18n";
import { SettingsModal } from "./SettingsModal";
import { DEFAULT_FOLDERS, folderMatchesNode, hexToRgba, THEME_PRESETS } from "./themePresets";
import type {
  AppSettings,
  ConnectionStatus,
  DeepLinkPayload,
  InitialStateDto,
  IpInfo,
  PingResult,
  ProxyMode,
  ServerFolder,
  ServerNodeDto,
  SubscriptionInfo,
  TrafficStats,
  UpdateInfo,
} from "./types";

const PROTOCOLS = ["all", "vless", "vmess", "trojan", "ss", "hy2"] as const;

function FolderIcon({ icon, className }: { icon: string; className?: string }) {
  switch (icon) {
    case "globe":
      return <Globe className={className} />;
    case "star":
      return <Star className={className} />;
    case "zap":
      return <Zap className={className} />;
    case "download":
      return <Download className={className} />;
    case "signal":
      return <Signal className={className} />;
    case "layers":
      return <Layers className={className} />;
    default:
      return <Folder className={className} />;
  }
}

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
    active_folder_id: null,
    resolved_node_name: null,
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
  const [activeFolderId, setActiveFolderId] = useState<string>("all");
  const [folderPickerNodeId, setFolderPickerNodeId] = useState<string | null>(null);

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
    auto_failover: true,
    failover_interval_sec: 25,
    anti_dpi: true,
    auto_exclude_countries: ["RU"],
    folders: DEFAULT_FOLDERS,
    app_split_mode: "all",
    split_apps: [],
    direct_domains: [],
    proxy_domains: [],
    theme: THEME_PRESETS[0],
  });

  const [search, setSearch] = useState("");
  const [protocolFilter, setProtocolFilter] = useState<(typeof PROTOCOLS)[number]>("all");
  const [selectedSubId, setSelectedSubId] = useState<string | null>(null);
  const [sortByPing, setSortByPing] = useState(false);

  const listParentRef = useRef<HTMLDivElement>(null);

  const applyInitialState = useCallback((data: InitialStateDto) => {
    setSubscriptions(data.subscriptions);
    setNodes(data.nodes);
    setStatus(data.status);
    if (data.settings) {
      setSettings({
        ...data.settings,
        auto_exclude_countries: data.settings.auto_exclude_countries ?? ["RU"],
        folders: data.settings.folders?.length ? data.settings.folders : DEFAULT_FOLDERS,
        theme: { ...THEME_PRESETS[0], ...data.settings.theme },
      });
    }
  }, []);

  useEffect(() => {
    invoke<InitialStateDto>("get_initial_state")
      .then(applyInitialState)
      .catch((err) => setErrorBanner(String(err)));

    invoke<UpdateInfo | null>("check_for_updates")
      .then((info) => {
        if (info) setUpdateInfo(info);
      })
      .catch(() => {});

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

  useEffect(() => {
    if (!status.connected || !status.active_node_id?.startsWith("auto:")) return;
    const id = setInterval(() => {
      invoke<ConnectionStatus>("sync_vpn_status")
        .then((next) => setStatus(next))
        .catch(() => {});
    }, 8000);
    return () => clearInterval(id);
  }, [status.connected, status.active_node_id]);

  const handleToggleConnect = async () => {
    setErrorBanner(null);
    const isMob = status.platform === "android" || status.platform === "ios";
    if (!isMob && !status.connected && status.mode === "tun" && !status.is_admin) {
      setTunAdminPrompt(true);
      return;
    }
    setIsConnecting(true);
    setIpInfo(null);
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
    setIpInfo(null);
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
      } catch {}
    }
  };

  const handleCancelTunAdmin = async () => {
    setTunAdminPrompt(false);
    if (status.mode !== "system_proxy") {
      try {
        const next = await invoke<ConnectionStatus>("set_mode", { mode: "system_proxy" });
        setStatus(next);
      } catch {}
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

  const handleToggleNodeInFolder = async (folderId: string, nodeId: string) => {
    setErrorBanner(null);
    try {
      const updated = await invoke<InitialStateDto>("toggle_node_in_folder", {
        folderId,
        nodeId,
      });
      applyInitialState(updated);
    } catch (err) {
      setErrorBanner(String(err));
    }
  };

  const handleSelectNode = async (nodeId: string) => {
    setErrorBanner(null);
    setIpInfo(null);
    try {
      const next = await invoke<ConnectionStatus>("select_node", { nodeId });
      setStatus(next);
    } catch (err) {
      setErrorBanner(String(err));
    }
  };

  const handleSelectAutoFolder = async (folderId: string) => {
    setErrorBanner(null);
    setIpInfo(null);
    try {
      const next = await invoke<ConnectionStatus>("select_auto_folder", { folderId });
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

  const allFolders: ServerFolder[] = useMemo(
    () => (settings.folders?.length ? settings.folders : DEFAULT_FOLDERS),
    [settings.folders]
  );

  const visibleFolders = useMemo(
    () => allFolders.filter((f) => f.enabled),
    [allFolders]
  );

  const activeFolder = useMemo(
    () => visibleFolders.find((f) => f.id === activeFolderId) ?? visibleFolders[0] ?? DEFAULT_FOLDERS[0],
    [visibleFolders, activeFolderId]
  );

  const folderCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const f of visibleFolders) {
      counts[f.id] = nodes.filter((n) => folderMatchesNode(f, n, allFolders)).length;
    }
    return counts;
  }, [visibleFolders, nodes, allFolders]);

  const assignableFolders = useMemo(
    () => allFolders.filter((f) => f.id !== "all" && f.id !== "favorites"),
    [allFolders]
  );

  const filteredNodes = useMemo(() => {
    const q = search.trim().toLowerCase();
    let list = nodes.filter((n) => {
      if (selectedSubId && n.subscription_id !== selectedSubId) return false;
      if (activeFolder && activeFolder.id !== "all" && !folderMatchesNode(activeFolder, n, allFolders)) {
        return false;
      }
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
  }, [nodes, search, protocolFilter, selectedSubId, activeFolder, allFolders, sortByPing]);

  const rowVirtualizer = useVirtualizer({
    count: filteredNodes.length,
    getScrollElement: () => listParentRef.current,
    estimateSize: () => 56,
    overscan: 12,
  });

  const lang = normalizeLang(settings.language);
  const isMobilePlatform = status.platform === "android" || status.platform === "ios";
  const theme = settings.theme || THEME_PRESETS[0];
  const accent = theme.accent || "#38bdf8";
  const stylePreset = theme.style_preset || "liquid_glass";
  const hasBgImage = Boolean(theme.bg_image?.trim());
  const isMinimal = stylePreset === "minimal";
  const isCyber = stylePreset === "cyber";
  const surfaceAlpha = isMinimal ? 0.96 : (theme.panel_opacity ?? 72) / 100;
  const blurPx = isMinimal ? 0 : Math.max(0, Math.min(32, theme.glass_blur ?? 18));
  const glowEnabled = Boolean(theme.border_glow) && !isMinimal;
  const isAutoActive = Boolean(status.active_node_id?.startsWith("auto:"));
  const isCurrentFolderAutoActive = status.active_node_id === `auto:${activeFolder.id}`;
  const currentFolderNodeCount = folderCounts[activeFolder.id] ?? 0;

  return (
    <div
      className="relative flex flex-col md:flex-row h-screen w-screen overflow-hidden text-zinc-200 pt-safe"
      style={{
        backgroundColor: theme.bg_color || "#060812",
        ["--nyx-accent-glow" as string]: hexToRgba(accent, 0.45),
      }}
    >
      {/* Animated Ambient Background Layer */}
      <BackgroundCanvas theme={theme} />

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
            style={{ backgroundColor: `rgba(0, 0, 0, ${(theme.bg_dim ?? 62) / 100})` }}
          />
        </>
      )}

      {/* Left Sidebar (Home view on mobile) */}
      <aside
        className={`relative z-10 w-full md:w-80 flex-1 md:flex-initial shrink-0 flex-col md:border-r overflow-hidden ${
          isMinimal ? "border-zinc-800/90" : "border-white/10 nyx-glass"
        } ${mobileTab === "home" ? "flex" : "hidden md:flex"}`}
        style={{
          backgroundColor: hexToRgba(theme.surface_color || "#0d1222", surfaceAlpha),
          backdropFilter: blurPx > 0 ? `blur(${blurPx}px) saturate(145%)` : undefined,
          WebkitBackdropFilter: blurPx > 0 ? `blur(${blurPx}px) saturate(145%)` : undefined,
        }}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/8 px-4 py-3.5">
          <div className="flex items-center gap-2.5">
            <img
              src="/nyxtun-logo.png"
              alt="NyxTun"
              className="h-8 w-8 rounded-xl object-cover shadow-md ring-1 ring-white/10"
            />
            <div className="leading-tight">
              <div className="flex items-center gap-1.5 text-[13.5px] font-semibold tracking-tight text-white">
                NyxTun
                <span className="rounded bg-white/10 px-1.5 py-0.5 text-[9px] font-semibold text-zinc-300">
                  v0.3
                </span>
              </div>
              <div className="text-[11px] text-zinc-400">sing-box · {settings.anti_dpi ? "Anti-DPI" : "core"}</div>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <span
              className={`inline-flex items-center gap-1.5 rounded-lg px-2 py-0.5 text-[11px] font-medium border ${
                status.connected
                  ? "text-white"
                  : "bg-black/25 text-zinc-400 border-white/10"
              }`}
              style={
                status.connected
                  ? {
                      backgroundColor: hexToRgba(accent, 0.16),
                      borderColor: hexToRgba(accent, 0.45),
                      color: accent,
                    }
                  : undefined
              }
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${status.connected ? "" : "bg-zinc-600"}`}
                style={status.connected ? { backgroundColor: accent } : undefined}
              />
              {status.connected ? "Online" : "Offline"}
            </span>
            <button
              onClick={openSettingsModal}
              title={t(lang, "settings")}
              className="rounded-lg border border-white/10 bg-white/5 p-1.5 text-zinc-300 hover:bg-white/10 hover:text-white transition cursor-pointer"
            >
              <Settings className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Hero Connection Control */}
        <div className="flex flex-col gap-3.5 border-b border-white/8 px-4 py-5">
          <button
            onClick={handleToggleConnect}
            disabled={isConnecting}
            className={`group relative flex w-full flex-col items-center justify-center gap-3 overflow-hidden rounded-2xl border px-4 py-6 text-center transition cursor-pointer ${
              isCyber ? "nyx-cyber-border" : "nyx-glass-card"
            } disabled:opacity-60`}
            style={{
              borderColor: status.connected
                ? hexToRgba(accent, glowEnabled ? 0.55 : 0.35)
                : "rgba(255,255,255,0.10)",
              background: status.connected
                ? `radial-gradient(circle at 50% 35%, ${hexToRgba(accent, 0.22)} 0%, ${hexToRgba(accent, 0.05)} 70%)`
                : "linear-gradient(180deg, rgba(255,255,255,0.06) 0%, rgba(255,255,255,0.02) 100%)",
              boxShadow:
                status.connected && glowEnabled
                  ? `0 0 36px -12px ${hexToRgba(accent, 0.65)}, inset 0 1px 0 rgba(255,255,255,0.18)`
                  : undefined,
            }}
          >
            <div className="relative flex h-18 w-18 items-center justify-center">
              {status.connected && !theme.reduce_motion && (
                <span
                  className="absolute inset-0 rounded-full border"
                  style={{
                    borderColor: hexToRgba(accent, 0.55),
                    animation: "nyx-pulse-ring 2.6s ease-out infinite",
                  }}
                />
              )}
              <div
                className="relative flex h-16 w-16 items-center justify-center rounded-full border transition duration-200"
                style={
                  status.connected
                    ? {
                        borderColor: accent,
                        backgroundColor: hexToRgba(accent, 0.20),
                        color: accent,
                        boxShadow: glowEnabled ? `0 0 24px -4px ${hexToRgba(accent, 0.7)}` : undefined,
                      }
                    : {
                        borderColor: "rgba(255,255,255,0.18)",
                        backgroundColor: "rgba(255,255,255,0.05)",
                        color: "#e4e4e7",
                      }
                }
              >
                {isConnecting ? (
                  <Loader2 className="h-7 w-7 animate-spin" />
                ) : (
                  <Power className="h-7 w-7" />
                )}
              </div>
            </div>

            <div className="w-full min-w-0">
              <div className="flex items-center justify-center gap-1.5 text-[14.5px] font-semibold text-white">
                {isConnecting
                  ? t(lang, "applying")
                  : status.connected
                  ? t(lang, "connected")
                  : t(lang, "connect")}
              </div>
              <div className="mt-1 truncate text-[11.5px] text-zinc-300/90">
                {status.active_node_name ?? t(lang, "noServerSelected")}
              </div>
              {isAutoActive && (
                <div
                  className="mt-1.5 inline-flex max-w-full items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-semibold"
                  style={{
                    backgroundColor: hexToRgba(accent, 0.16),
                    color: accent,
                  }}
                >
                  <Zap className="h-2.5 w-2.5 shrink-0" />
                  <span className="truncate">
                    {status.resolved_node_name
                      ? `${t(lang, "currentlyUsing")}: ${status.resolved_node_name}`
                      : t(lang, "autoModeActive")}
                  </span>
                </div>
              )}
            </div>
          </button>

          {/* Mode Switcher (Desktop only) */}
          {!isMobilePlatform && (
            <div className="grid grid-cols-2 gap-1 rounded-xl bg-black/30 p-1 border border-white/10">
              <button
                onClick={() => handleModeChange("system_proxy")}
                className={`flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-[12px] font-medium transition cursor-pointer ${
                  status.mode === "system_proxy"
                    ? "bg-white/12 text-white shadow-sm"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                <Globe className="h-3.5 w-3.5" />
                System Proxy
              </button>
              <button
                onClick={() => handleModeChange("tun")}
                className={`flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-[12px] font-medium transition cursor-pointer ${
                  status.mode === "tun"
                    ? "bg-white/12 text-white shadow-sm"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                TUN
              </button>
            </div>
          )}

          {/* Live Speed + IP Check */}
          <div className="flex items-center justify-between gap-2 rounded-xl border border-white/8 bg-black/20 px-3 py-2 text-[11px]">
            <div className="font-mono tabular-nums truncate">
              {status.connected && traffic ? (
                <span>
                  <span style={{ color: accent }}>↓ {formatBytes(traffic.down_bps)}/s</span>
                  <span className="text-zinc-600"> · </span>
                  <span className="text-zinc-200">↑ {formatBytes(traffic.up_bps)}/s</span>
                </span>
              ) : (
                <span className="text-zinc-500">↓ 0 B/s · ↑ 0 B/s</span>
              )}
            </div>
            <button
              onClick={handleCheckIp}
              disabled={checkingIp}
              title={t(lang, "checkIp")}
              className="shrink-0 rounded-lg border border-white/10 bg-white/5 px-2 py-0.5 text-[10px] font-medium text-zinc-200 hover:bg-white/12 cursor-pointer transition"
            >
              {checkingIp ? "..." : ipInfo ? `${ipInfo.country_code ?? ""} ${ipInfo.ip}` : t(lang, "checkIp")}
            </button>
          </div>
        </div>

        {/* Add Subscription / Key */}
        <div className="border-b border-white/8 px-4 py-3">
          <div className="flex gap-1.5">
            <input
              type="text"
              value={inputUrl}
              onChange={(e) => setInputUrl(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleAddOrImport()}
              placeholder={t(lang, "subPlaceholder")}
              className="w-full rounded-xl border border-white/10 bg-black/25 px-3 py-1.5 text-[12px] text-zinc-100 placeholder:text-zinc-500 focus:border-white/25 focus:outline-none"
            />
            <button
              onClick={() => handleAddOrImport()}
              disabled={isImporting || !inputUrl.trim()}
              title={t(lang, "add")}
              className="flex shrink-0 items-center justify-center rounded-xl px-3 text-zinc-950 font-semibold disabled:opacity-35 transition cursor-pointer"
              style={{ backgroundColor: accent }}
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
        <div className="flex-1 overflow-y-auto p-3 space-y-2">
          {subscriptions.length > 0 && (
            <div className="flex items-center justify-between px-1 pb-0.5 text-[11px] text-zinc-400">
              <span>{t(lang, "subscriptions")} ({subscriptions.length})</span>
              {selectedSubId && (
                <button
                  onClick={() => setSelectedSubId(null)}
                  className="text-zinc-200 hover:text-white cursor-pointer"
                >
                  {t(lang, "resetFilter")}
                </button>
              )}
            </div>
          )}
          {subscriptions.length === 0 ? (
            <div className="rounded-xl border border-dashed border-white/12 bg-white/[0.02] p-4 text-center text-[12px] text-zinc-400">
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
                  className={`nyx-glass-card rounded-xl border p-2.5 text-[12px] cursor-pointer ${
                    isExpired || isExhausted
                      ? "border-rose-500/40 bg-rose-500/10"
                      : isSelected
                      ? "bg-white/10"
                      : "border-white/8 bg-white/[0.03] hover:bg-white/[0.06]"
                  }`}
                  style={isSelected && !(isExpired || isExhausted) ? { borderColor: hexToRgba(accent, 0.5) } : undefined}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="font-medium text-zinc-100 truncate">{sub.name}</span>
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
                          title={t(lang, "refreshSub")}
                          className="rounded-lg p-1 text-zinc-400 hover:bg-white/10 hover:text-white cursor-pointer"
                        >
                          <RefreshCw
                            className={`h-3.5 w-3.5 ${
                              refreshingSubId === sub.id ? "animate-spin text-white" : ""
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
                        title={t(lang, "delete")}
                        className="rounded-lg p-1 text-zinc-400 hover:bg-white/10 hover:text-rose-400 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="mt-1 flex items-center justify-between text-[11px] text-zinc-400 tabular-nums">
                    <span>{sub.node_count} {t(lang, "serversShort")}</span>
                    <span>{formatExpire(sub.expire_timestamp, lang)}</span>
                  </div>

                  {total > 0 && (
                    <div className="mt-2">
                      <div className="mb-1 flex justify-between text-[10px] text-zinc-400 tabular-nums">
                        <span>{formatBytes(used)}</span>
                        <span>{formatBytes(total)}</span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                        <div
                          className="h-full rounded-full transition-all"
                          style={{ width: `${pct}%`, backgroundColor: accent }}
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
        style={{
          backgroundColor: isMinimal
            ? theme.bg_color
            : hexToRgba(theme.bg_color || "#060812", Math.max(0.18, surfaceAlpha * 0.42)),
          backdropFilter: blurPx > 0 && hasBgImage ? `blur(${Math.max(4, blurPx / 2)}px)` : undefined,
        }}
        onClick={() => folderPickerNodeId && setFolderPickerNodeId(null)}
      >
        {/* GitHub Update Banner */}
        {updateInfo && (
          <div
            className="flex items-center justify-between gap-3 border-b px-5 py-2 text-[12px] backdrop-blur-md"
            style={{
              backgroundColor: hexToRgba(accent, 0.12),
              borderColor: hexToRgba(accent, 0.3),
            }}
          >
            <div className="flex items-center gap-2 min-w-0">
              <Download className="h-3.5 w-3.5 shrink-0" style={{ color: accent }} />
              <span className="truncate text-zinc-100">
                {t(lang, "updateAvailable")} <b>NyxTun v{updateInfo.latest_version}</b>{" "}
                <span className="text-zinc-300">({t(lang, "installed")} v{updateInfo.current_version})</span>
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                onClick={() => openUrl(updateInfo.download_url)}
                className="rounded-lg px-2.5 py-1 text-[11px] font-semibold text-zinc-950 cursor-pointer"
                style={{ backgroundColor: accent }}
              >
                {status.platform === "android" ? t(lang, "downloadApk") : t(lang, "downloadExe")}
              </button>
              <button
                onClick={() => openUrl(updateInfo.release_url)}
                className="rounded-lg border border-white/15 bg-black/30 px-2.5 py-1 text-[11px] font-medium text-zinc-200 hover:bg-white/10 cursor-pointer"
              >
                GitHub
              </button>
              <button
                onClick={() => setUpdateInfo(null)}
                className="rounded p-1 text-zinc-300 hover:text-white cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Deep Link Import Banner */}
        {deepLinkPrompt && (
          <div className="flex items-center justify-between gap-3 border-b border-white/10 bg-black/35 backdrop-blur-md px-5 py-2 text-[12px]">
            <div className="flex items-center gap-2 min-w-0">
              <Link2 className="h-3.5 w-3.5 shrink-0 text-zinc-200" />
              <span className="truncate text-zinc-200">
                {t(lang, "importLabel")} ({deepLinkPrompt.kind === "url" ? t(lang, "subscriptionWord") : t(lang, "keyWord")}):{" "}
                <code className="text-zinc-400">{deepLinkPrompt.value}</code>
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                onClick={() => handleAddOrImport(deepLinkPrompt.value, deepLinkPrompt.name)}
                disabled={isImporting}
                className="flex items-center gap-1 rounded-lg bg-zinc-100 px-2.5 py-1 text-[11px] font-semibold text-zinc-950 hover:bg-white cursor-pointer"
              >
                <Check className="h-3 w-3" />
                {t(lang, "add")}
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
          <div className="flex items-center justify-between gap-3 border-b border-rose-500/30 bg-rose-500/15 backdrop-blur-md px-5 py-2 text-[12px] text-rose-100">
            <span className="truncate font-mono text-[11px]">{errorBanner}</span>
            <button
              onClick={() => setErrorBanner(null)}
              className="rounded p-0.5 text-rose-200 hover:text-white cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Smart Folder Pills Bar */}
        <div
          className="flex items-center gap-1.5 overflow-x-auto no-scrollbar border-b border-white/8 px-5 py-2.5"
          style={{
            backgroundColor: isMinimal ? undefined : "rgba(0,0,0,0.18)",
            backdropFilter: blurPx > 0 ? `blur(${Math.max(6, blurPx * 0.7)}px)` : undefined,
          }}
        >
          {visibleFolders.map((folder) => {
            const isActive = activeFolder.id === folder.id;
            const count = folderCounts[folder.id] ?? 0;
            const isFolderAuto = status.active_node_id === `auto:${folder.id}`;
            return (
              <button
                key={folder.id}
                onClick={() => setActiveFolderId(folder.id)}
                className={`nyx-folder-pill flex shrink-0 items-center gap-1.5 rounded-xl border px-3 py-1.5 text-[11.5px] font-medium cursor-pointer ${
                  isActive
                    ? "text-white shadow-sm"
                    : "border-white/8 bg-white/[0.04] text-zinc-400 hover:bg-white/[0.08] hover:text-zinc-100"
                }`}
                style={
                  isActive
                    ? {
                        backgroundColor: hexToRgba(accent, 0.18),
                        borderColor: hexToRgba(accent, glowEnabled ? 0.55 : 0.38),
                        boxShadow: glowEnabled ? `0 0 18px -8px ${hexToRgba(accent, 0.65)}` : undefined,
                      }
                    : undefined
                }
              >
                <FolderIcon
                  icon={folder.icon}
                  className="h-3.5 w-3.5 shrink-0"
                />
                <span>{folder.name}</span>
                {isFolderAuto && <Zap className="h-3 w-3 shrink-0" style={{ color: accent }} />}
                <span
                  className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold tabular-nums ${
                    isActive ? "bg-white/15 text-white" : "bg-black/25 text-zinc-400"
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        {/* Toolbar */}
        <div
          className="flex flex-wrap items-center justify-between gap-2.5 border-b border-white/8 px-5 py-2.5"
          style={{
            backgroundColor: isMinimal ? undefined : "rgba(0,0,0,0.12)",
          }}
        >
          <div className="relative flex-1 min-w-[180px]">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={`${t(lang, "searchPlaceholder")} (${filteredNodes.length})...`}
              className="w-full rounded-xl border border-white/10 bg-black/25 py-1.5 pl-9 pr-3 text-[12px] text-zinc-100 placeholder:text-zinc-500 focus:border-white/25 focus:outline-none"
            />
          </div>

          <div className="flex items-center gap-1 flex-wrap">
            {PROTOCOLS.map((proto) => (
              <button
                key={proto}
                onClick={() => setProtocolFilter(proto)}
                className={`rounded-lg px-2 py-1 text-[10.5px] font-semibold uppercase transition cursor-pointer ${
                  protocolFilter === proto
                    ? "text-zinc-950"
                    : "bg-white/[0.04] text-zinc-400 border border-white/8 hover:text-zinc-100 hover:bg-white/[0.08]"
                }`}
                style={protocolFilter === proto ? { backgroundColor: accent } : undefined}
              >
                {proto}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5">
            <button
              onClick={() => setSortByPing((v) => !v)}
              className={`flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-[11.5px] font-medium transition cursor-pointer ${
                sortByPing
                  ? "border-white/25 bg-white/12 text-white"
                  : "border-white/10 bg-white/[0.04] text-zinc-300 hover:bg-white/[0.08]"
              }`}
            >
              <ArrowUpDown className="h-3.5 w-3.5" />
              {t(lang, "pingSort")}
            </button>

            <button
              onClick={handlePingAll}
              disabled={isPinging || nodes.length === 0}
              className="nyx-liquid-btn flex items-center gap-1.5 rounded-xl border border-white/12 px-2.5 py-1.5 text-[11.5px] font-medium text-white hover:bg-white/12 disabled:opacity-40 transition cursor-pointer"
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
              className="flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.04] px-2.5 py-1.5 text-[11.5px] font-medium text-zinc-200 hover:bg-white/[0.08] disabled:opacity-40 transition cursor-pointer"
            >
              {t(lang, "connections")}
            </button>
          </div>
        </div>

        {/* Virtualized Server List + Pinned Best Server Auto-Failover Card */}
        <div ref={listParentRef} className="flex-1 overflow-y-auto px-5 py-3">
          {/* Best Server (Per-Folder Auto Failover) Card */}
          {currentFolderNodeCount > 0 && (
            <button
              onClick={() => handleSelectAutoFolder(activeFolder.id)}
              className={`nyx-glass-card mb-2.5 flex w-full items-center justify-between rounded-2xl border px-4 py-3 text-left cursor-pointer ${
                isCurrentFolderAutoActive && glowEnabled ? "nyx-cyber-border" : ""
              }`}
              style={{
                borderColor: isCurrentFolderAutoActive
                  ? hexToRgba(accent, 0.65)
                  : "rgba(255,255,255,0.12)",
                background: isCurrentFolderAutoActive
                  ? `linear-gradient(135deg, ${hexToRgba(accent, 0.24)} 0%, ${hexToRgba(accent, 0.06)} 100%)`
                  : "linear-gradient(135deg, rgba(255,255,255,0.07) 0%, rgba(255,255,255,0.02) 100%)",
              }}
            >
              <div className="flex items-center gap-3 min-w-0">
                <div
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border"
                  style={{
                    backgroundColor: hexToRgba(accent, isCurrentFolderAutoActive ? 0.26 : 0.14),
                    borderColor: hexToRgba(accent, isCurrentFolderAutoActive ? 0.6 : 0.3),
                    color: accent,
                  }}
                >
                  <Zap className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-[13px] font-semibold text-white">
                    <span className="truncate">
                      {t(lang, "bestServerTitle")} · {activeFolder.name}
                    </span>
                    {isCurrentFolderAutoActive && (
                      <span
                        className="shrink-0 rounded-full px-2 py-0.5 text-[9.5px] font-bold uppercase tracking-wide"
                        style={{
                          backgroundColor: hexToRgba(accent, 0.25),
                          color: accent,
                        }}
                      >
                        Active
                      </span>
                    )}
                  </div>
                  <div className="truncate text-[11px] text-zinc-400">
                    {isCurrentFolderAutoActive && status.resolved_node_name
                      ? `${t(lang, "currentlyUsing")}: ${status.resolved_node_name}`
                      : `${t(lang, "bestServerDesc")} (${currentFolderNodeCount} ${t(lang, "serversShort")})`}
                  </div>
                </div>
              </div>
              <div
                className="ml-3 shrink-0 rounded-lg border px-2.5 py-1 text-[10.5px] font-semibold"
                style={{
                  borderColor: hexToRgba(accent, 0.4),
                  color: isCurrentFolderAutoActive ? "#09090b" : accent,
                  backgroundColor: isCurrentFolderAutoActive ? accent : hexToRgba(accent, 0.10),
                }}
              >
                AUTO
              </div>
            </button>
          )}

          {filteredNodes.length === 0 ? (
            <div className="flex h-64 flex-col items-center justify-center text-zinc-400">
              <Shield className="mb-2.5 h-8 w-8 text-zinc-600" />
              <p className="text-[13px] font-medium text-zinc-300">
                {nodes.length === 0 ? t(lang, "noServers") : t(lang, "nothingFound")}
              </p>
              <p className="mt-0.5 text-[12px] text-zinc-500">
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
                const isPickerOpen = folderPickerNodeId === node.id;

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
                      zIndex: isPickerOpen ? 30 : 1,
                    }}
                    className="pb-1.5"
                  >
                    <div
                      onClick={() => handleSelectNode(node.id)}
                      role="button"
                      tabIndex={0}
                      className={`nyx-glass-card relative flex h-full w-full items-center justify-between rounded-xl border px-3.5 text-left cursor-pointer ${
                        isActive
                          ? "bg-white/10"
                          : "border-white/8 bg-white/[0.03] hover:bg-white/[0.06]"
                      }`}
                      style={
                        isActive
                          ? {
                              borderColor: hexToRgba(accent, glowEnabled ? 0.6 : 0.42),
                              boxShadow: glowEnabled
                                ? `0 0 20px -10px ${hexToRgba(accent, 0.7)}, inset 0 1px 0 rgba(255,255,255,0.16)`
                                : undefined,
                            }
                          : undefined
                      }
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div
                          className={`h-2 w-2 shrink-0 rounded-full ${
                            isActive ? "" : "bg-zinc-600"
                          }`}
                          style={
                            isActive
                              ? {
                                  backgroundColor: status.connected ? accent : "#e4e4e7",
                                  boxShadow:
                                    status.connected && glowEnabled
                                      ? `0 0 8px ${accent}`
                                      : undefined,
                                }
                              : undefined
                          }
                        />
                        {node.country && (
                          <span className="shrink-0 rounded-md bg-white/10 px-1.5 py-0.5 text-[10px] font-semibold text-zinc-200">
                            {node.country}
                          </span>
                        )}
                        <div className="min-w-0">
                          <div className="truncate text-[12.5px] font-medium text-zinc-100">
                            {node.name}
                          </div>
                          <div className="truncate font-mono text-[10.5px] text-zinc-400">
                            {node.address}:{node.port}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0 ml-3">
                        <span className="rounded-md border border-white/10 bg-black/25 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-zinc-300">
                          {node.protocol}
                        </span>
                        <div
                          className={`w-14 text-right font-mono text-[11.5px] tabular-nums ${latencyColor(
                            node.latency_ms
                          )}`}
                        >
                          {node.latency_ms != null ? `${node.latency_ms} ms` : "—"}
                        </div>

                        {/* Folder Pin Quick Popover */}
                        <div className="relative">
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              setFolderPickerNodeId(isPickerOpen ? null : node.id);
                            }}
                            title={t(lang, "assignFolder")}
                            className="rounded-lg p-1 text-zinc-400 hover:bg-white/10 hover:text-white cursor-pointer"
                          >
                            <FolderPlus className="h-3.5 w-3.5" />
                          </button>

                          {isPickerOpen && (
                            <div
                              onClick={(e) => e.stopPropagation()}
                              className="nyx-glass absolute right-0 top-8 z-40 w-44 rounded-xl border border-white/15 bg-[#0c1120]/95 p-1.5 shadow-2xl backdrop-blur-xl"
                            >
                              <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                                {t(lang, "assignFolder")}
                              </div>
                              {assignableFolders.map((f) => {
                                const pinned = f.node_ids.includes(node.id);
                                return (
                                  <button
                                    key={f.id}
                                    onClick={() => handleToggleNodeInFolder(f.id, node.id)}
                                    className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-[11.5px] text-zinc-200 hover:bg-white/10 cursor-pointer"
                                  >
                                    <span className="flex items-center gap-1.5 truncate">
                                      <FolderIcon icon={f.icon} className="h-3 w-3 text-zinc-400" />
                                      <span className="truncate">{f.name}</span>
                                    </span>
                                    {pinned && <Check className="h-3.5 w-3.5 shrink-0" style={{ color: accent }} />}
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>

                        <button
                          onClick={(e) => handleToggleFavorite(e, node.id)}
                          title={node.is_favorite ? t(lang, "removeFav") : t(lang, "addFav")}
                          className="rounded-lg p-1 text-zinc-400 hover:bg-white/10 hover:text-amber-400 cursor-pointer"
                        >
                          <Star
                            className={`h-3.5 w-3.5 ${
                              node.is_favorite ? "fill-amber-400 text-amber-400" : ""
                            }`}
                          />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </main>

      {/* Mobile Bottom Navigation Bar */}
      <nav
        className="relative z-20 grid grid-cols-4 border-t border-white/10 md:hidden pb-safe"
        style={{
          backgroundColor: hexToRgba(theme.surface_color || "#0d1222", 0.90),
          backdropFilter: blurPx > 0 ? `blur(${blurPx}px)` : undefined,
        }}
      >
        <button
          onClick={() => switchMobileTab("home")}
          className={`flex flex-col items-center justify-center gap-1 py-2.5 text-[10px] font-medium transition ${
            mobileTab === "home" ? "text-white" : "text-zinc-500"
          }`}
          style={mobileTab === "home" ? { color: accent } : undefined}
        >
          <Power className="h-4 w-4" />
          <span>{t(lang, "navHome")}</span>
        </button>
        <button
          onClick={() => switchMobileTab("servers")}
          className={`flex flex-col items-center justify-center gap-1 py-2.5 text-[10px] font-medium transition ${
            mobileTab === "servers" ? "text-white" : "text-zinc-500"
          }`}
          style={mobileTab === "servers" ? { color: accent } : undefined}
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
          nodes={nodes}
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
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-md p-4">
          <div className="nyx-glass w-full max-w-md rounded-2xl border border-white/12 bg-[#0c1120]/95 p-5 shadow-2xl">
            <div className="flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400 border border-amber-500/30">
                <ShieldAlert className="h-4 w-4" />
              </div>
              <div>
                <h2 className="text-[13px] font-semibold text-white">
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
                className="rounded-xl border border-white/15 bg-white/5 px-3.5 py-1.5 text-[12px] font-medium text-zinc-200 hover:bg-white/10 cursor-pointer"
              >
                {t(lang, "cancelProxy")}
              </button>
              <button
                onClick={handleRelaunchAdmin}
                className="rounded-xl px-3.5 py-1.5 text-[12px] font-semibold text-zinc-950 cursor-pointer"
                style={{ backgroundColor: accent }}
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
