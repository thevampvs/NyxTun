import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { save } from "@tauri-apps/plugin-dialog";
import { writeTextFile } from "@tauri-apps/plugin-fs";
import {
  AppWindow,
  Check,
  Copy,
  Download,
  Globe,
  HardDriveDownload,
  Image as ImageIcon,
  Languages,
  Loader2,
  Palette,
  Plus,
  RefreshCw,
  Settings,
  Shield,
  Sliders,
  Upload,
  X,
} from "lucide-react";
import { LANGUAGES, normalizeLang, t } from "./i18n";
import type { AppSettings, AppSplitMode, InitialStateDto, ProxyMode, ThemeConfig } from "./types";

const THEME_PRESETS: ThemeConfig[] = [
  {
    name: "Obsidian",
    accent: "#10b981",
    bg_color: "#09090b",
    surface_color: "#101013",
    bg_image: "",
    bg_blur: 8,
    bg_dim: 65,
    panel_opacity: 88,
  },
  {
    name: "Cyber Cyan",
    accent: "#22d3ee",
    bg_color: "#060a10",
    surface_color: "#0c121c",
    bg_image: "",
    bg_blur: 10,
    bg_dim: 65,
    panel_opacity: 85,
  },
  {
    name: "Violet Night",
    accent: "#a855f7",
    bg_color: "#0b0812",
    surface_color: "#130f1e",
    bg_image: "",
    bg_blur: 10,
    bg_dim: 65,
    panel_opacity: 85,
  },
  {
    name: "Crimson",
    accent: "#f43f5e",
    bg_color: "#0e080a",
    surface_color: "#170d11",
    bg_image: "",
    bg_blur: 8,
    bg_dim: 65,
    panel_opacity: 86,
  },
];

interface SettingsModalProps {
  settings: AppSettings;
  mode: ProxyMode;
  platform?: string;
  onClose: () => void;
  onSave: (next: AppSettings) => Promise<void>;
  onProfileImported: (data: InitialStateDto) => void;
}

type TabId = "apps" | "routing" | "network" | "theme" | "backup";

export function SettingsModal({ settings, mode, platform, onClose, onSave, onProfileImported }: SettingsModalProps) {
  const isMobile = platform === "android" || platform === "ios";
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
  const [backupMsg, setBackupMsg] = useState<string | null>(null);
  const [themeMsg, setThemeMsg] = useState<string | null>(null);
  const [themePasteText, setThemePasteText] = useState("");
  const [batteryIgnored, setBatteryIgnored] = useState<boolean>(true);
  const lang = normalizeLang(draft.language);

  useEffect(() => {
    if (platform === "android") {
      invoke<boolean>("is_battery_optimization_ignored")
        .then(setBatteryIgnored)
        .catch(() => {});
    }
  }, [platform]);

  const updateTheme = (patch: Partial<ThemeConfig>) => {
    setDraft((prev) => ({ ...prev, theme: { ...prev.theme, ...patch } }));
  };

  const handlePickBgFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        updateTheme({ bg_image: reader.result });
        setThemeMsg("Изображение загружено (нажмите Сохранить)");
      }
    };
    reader.readAsDataURL(file);
    e.target.value = "";
  };

  const saveJsonWithPicker = async (defaultName: string, content: string): Promise<boolean> => {
    const filePath = await save({
      defaultPath: defaultName,
      filters: [{ name: "JSON", extensions: ["json"] }],
    });
    if (!filePath) return false;
    await writeTextFile(filePath, content);
    return true;
  };

  const handleExportTheme = async () => {
    try {
      const json = JSON.stringify(draft.theme, null, 2);
      const name = `nyxtun-theme-${(draft.theme.name || "custom").toLowerCase().replace(/\s+/g, "-")}.json`;
      if (await saveJsonWithPicker(name, json)) {
        setThemeMsg("Файл темы сохранён");
      }
    } catch (err) {
      setThemeMsg(String(err));
    }
  };

  const handleCopyTheme = async () => {
    await navigator.clipboard.writeText(JSON.stringify(draft.theme, null, 2));
    setThemeMsg("JSON темы скопирован в буфер обмена");
  };

  const applyThemeJson = (raw: string) => {
    try {
      const parsed = JSON.parse(raw) as Partial<ThemeConfig>;
      updateTheme({
        name: parsed.name ?? "Imported",
        accent: parsed.accent ?? "#10b981",
        bg_color: parsed.bg_color ?? "#09090b",
        surface_color: parsed.surface_color ?? "#101013",
        bg_image: parsed.bg_image ?? "",
        bg_blur: typeof parsed.bg_blur === "number" ? parsed.bg_blur : 8,
        bg_dim: typeof parsed.bg_dim === "number" ? parsed.bg_dim : 65,
        panel_opacity: typeof parsed.panel_opacity === "number" ? parsed.panel_opacity : 88,
      });
      setThemeMsg("Тема применена (нажмите Сохранить)");
      setThemePasteText("");
    } catch {
      setThemeMsg("Некорректный JSON темы");
    }
  };

  const handleImportThemeFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    applyThemeJson(await file.text());
    e.target.value = "";
  };

  const handleExportProfile = async () => {
    setBackupMsg(null);
    try {
      const json = await invoke<string>("export_profile");
      const name = `nyxtun-backup-${new Date().toISOString().slice(0, 10)}.json`;
      if (await saveJsonWithPicker(name, json)) {
        setBackupMsg("Резервная копия успешно сохранена");
      }
    } catch (err) {
      setBackupMsg(String(err));
    }
  };

  const handleImportProfile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBackupMsg(null);
    try {
      const text = await file.text();
      const updated = await invoke<InitialStateDto>("import_profile", { jsonStr: text });
      onProfileImported(updated);
      setDraft(updated.settings);
      setDirectText(updated.settings.direct_domains.join(", "));
      setProxyText(updated.settings.proxy_domains.join(", "));
      setBackupMsg("Профиль успешно восстановлен");
    } catch (err) {
      setBackupMsg(`Ошибка импорта: ${String(err)}`);
    } finally {
      e.target.value = "";
    }
  };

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
    const normalized = isMobile
      ? clean
      : clean.toLowerCase().endsWith(".exe")
      ? clean
      : `${clean}.exe`;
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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-2 sm:p-4 pt-safe pb-safe">
      <div className="flex h-[90vh] sm:h-[550px] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-zinc-800 bg-[#101014] shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-zinc-800 px-5 py-3.5">
          <div className="flex items-center gap-2 text-[13px] font-semibold text-zinc-100">
            <Settings className="h-4 w-4 text-zinc-400" />
            {t(lang, "settings")}
          </div>
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1.5 rounded-md border border-zinc-800 bg-zinc-950 px-2 py-1">
              <Languages className="h-3.5 w-3.5 text-zinc-400" />
              <select
                value={lang}
                onChange={(e) => setDraft((p) => ({ ...p, language: e.target.value }))}
                className="bg-transparent text-[11px] font-medium text-zinc-200 focus:outline-none cursor-pointer"
              >
                {LANGUAGES.map((l) => (
                  <option key={l.code} value={l.code} className="bg-zinc-900 text-zinc-100">
                    {l.label}
                  </option>
                ))}
              </select>
            </div>
            <button
              onClick={onClose}
              className="rounded-md p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Tabs */}
        <div className="flex flex-wrap gap-1 border-b border-zinc-800 bg-[#0b0b0e] px-5 py-2">
          <button
            onClick={() => setTab("apps")}
            className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[12px] font-medium transition cursor-pointer ${
              tab === "apps"
                ? "bg-zinc-800 text-zinc-100"
                : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            <AppWindow className="h-3.5 w-3.5" />
            {t(lang, "tabApps")}
          </button>
          <button
            onClick={() => setTab("routing")}
            className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[12px] font-medium transition cursor-pointer ${
              tab === "routing"
                ? "bg-zinc-800 text-zinc-100"
                : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            <Globe className="h-3.5 w-3.5" />
            {t(lang, "tabRouting")}
          </button>
          <button
            onClick={() => setTab("network")}
            className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[12px] font-medium transition cursor-pointer ${
              tab === "network"
                ? "bg-zinc-800 text-zinc-100"
                : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            <Sliders className="h-3.5 w-3.5" />
            {t(lang, "tabNetwork")}
          </button>
          <button
            onClick={() => setTab("theme")}
            className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[12px] font-medium transition cursor-pointer ${
              tab === "theme"
                ? "bg-zinc-800 text-zinc-100"
                : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            <Palette className="h-3.5 w-3.5" />
            {t(lang, "tabTheme")}
          </button>
          <button
            onClick={() => setTab("backup")}
            className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[12px] font-medium transition cursor-pointer ${
              tab === "backup"
                ? "bg-zinc-800 text-zinc-100"
                : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            <HardDriveDownload className="h-3.5 w-3.5" />
            {t(lang, "tabBackup")}
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4 text-[12px]">
          {tab === "apps" && (
            <>
              {!isMobile && mode !== "tun" && (
                <div className="rounded-lg border border-amber-500/25 bg-amber-500/10 px-3.5 py-2.5 text-[11px] text-amber-200">
                  {t(lang, "tunOnlyNotice")}
                </div>
              )}

              <div>
                <label className="mb-2 block text-[11px] font-medium text-zinc-400">
                  {t(lang, "appSplitModeLabel")}
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {(
                    [
                      { id: "all", label: t(lang, "splitAll"), desc: t(lang, "splitAllDesc") },
                      { id: "include", label: t(lang, "splitInclude"), desc: t(lang, "splitIncludeDesc") },
                      { id: "exclude", label: t(lang, "splitExclude"), desc: t(lang, "splitExcludeDesc") },
                    ] as { id: AppSplitMode; label: string; desc: string }[]
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      onClick={() => setDraft((p) => ({ ...p, app_split_mode: opt.id }))}
                      className={`rounded-lg border p-3 text-left transition cursor-pointer ${
                        draft.app_split_mode === opt.id
                          ? "border-zinc-400 bg-zinc-800/80 text-zinc-100"
                          : "border-zinc-800 bg-zinc-900/60 text-zinc-400 hover:border-zinc-700"
                      }`}
                    >
                      <div className="font-semibold">{opt.label}</div>
                      <div className="mt-0.5 text-[11px] text-zinc-500">{opt.desc}</div>
                    </button>
                  ))}
                </div>
              </div>

              {draft.app_split_mode !== "all" && (
                <>
                  <div>
                    <label className="mb-1.5 block text-[11px] font-medium text-zinc-400">
                      {t(lang, "selectedProcesses")} ({draft.split_apps.length})
                    </label>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={newAppInput}
                        onChange={(e) => setNewAppInput(e.target.value)}
                        onKeyDown={(e) => e.key === "Enter" && handleAddManualApp()}
                        placeholder={
                          isMobile ? t(lang, "packagePlaceholderAndroid") : t(lang, "processPlaceholder")
                        }
                        className="flex-1 rounded-md border border-zinc-800 bg-zinc-950 px-3 py-1.5 text-[12px] text-zinc-200 placeholder:text-zinc-600 focus:border-zinc-600 focus:outline-none"
                      />
                      <button
                        onClick={handleAddManualApp}
                        className="flex items-center gap-1 rounded-md bg-zinc-100 px-3 py-1.5 text-[12px] font-medium text-zinc-950 hover:bg-white cursor-pointer"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        {t(lang, "add")}
                      </button>
                    </div>

                    {draft.split_apps.length > 0 && (
                      <div className="mt-2.5 flex flex-wrap gap-1.5">
                        {draft.split_apps.map((app) => (
                          <span
                            key={app}
                            className="inline-flex items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-800 px-2.5 py-1 font-mono text-[11px] text-zinc-200"
                          >
                            {app}
                            <button
                              onClick={() => toggleApp(app)}
                              className="text-zinc-400 hover:text-white cursor-pointer"
                            >
                              <X className="h-3 w-3" />
                            </button>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="rounded-lg border border-zinc-800 bg-zinc-900/40 p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-zinc-300">
                        {isMobile ? t(lang, "installedAppsAndroid") : t(lang, "runningProcesses")}
                      </span>
                      <button
                        onClick={handleLoadRunningApps}
                        disabled={loadingApps}
                        className="flex items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-800 px-2.5 py-1 text-[11px] text-zinc-200 hover:bg-zinc-700 cursor-pointer"
                      >
                        <RefreshCw className={`h-3 w-3 ${loadingApps ? "animate-spin" : ""}`} />
                        {runningApps.length > 0 ? t(lang, "refresh") : t(lang, "showRunning")}
                      </button>
                    </div>

                    {runningApps.length > 0 && (
                      <>
                        <input
                          type="text"
                          value={appSearch}
                          onChange={(e) => setAppSearch(e.target.value)}
                          placeholder={t(lang, "processFilter")}
                          className="mt-2.5 w-full rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-[12px] text-zinc-200 placeholder:text-zinc-600 focus:border-zinc-600 focus:outline-none"
                        />
                        <div className="mt-2 grid max-h-44 grid-cols-1 sm:grid-cols-2 gap-1.5 overflow-y-auto pr-1">
                          {filteredRunning.map((exe) => {
                            const checked = draft.split_apps.some(
                              (a) => a.toLowerCase() === exe.toLowerCase()
                            );
                            return (
                              <button
                                key={exe}
                                onClick={() => toggleApp(exe)}
                                className={`flex items-center justify-between rounded-md border px-2.5 py-1.5 text-left font-mono text-[11px] transition cursor-pointer ${
                                  checked
                                    ? "border-zinc-500 bg-zinc-800 text-zinc-100"
                                    : "border-zinc-800/80 bg-zinc-900/70 text-zinc-400 hover:text-zinc-200"
                                }`}
                              >
                                <span className="truncate">{exe}</span>
                                {checked && <Check className="h-3 w-3 shrink-0 text-emerald-400" />}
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
            <div className="space-y-3">
              <label className="flex items-center justify-between rounded-lg border border-zinc-800 bg-zinc-900/50 p-3.5 cursor-pointer">
                <div>
                  <div className="font-medium text-zinc-200">{t(lang, "bypassLan")}</div>
                  <div className="text-[11px] text-zinc-500">
                    {t(lang, "bypassLanDesc")}
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={draft.bypass_lan}
                  onChange={(e) => setDraft((p) => ({ ...p, bypass_lan: e.target.checked }))}
                  className="h-4 w-4 accent-zinc-100"
                />
              </label>

              <label className="flex items-center justify-between rounded-lg border border-zinc-800 bg-zinc-900/50 p-3.5 cursor-pointer">
                <div>
                  <div className="font-medium text-zinc-200">{t(lang, "bypassRu")}</div>
                  <div className="text-[11px] text-zinc-500">
                    {t(lang, "bypassRuDesc")}
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={draft.bypass_ru}
                  onChange={(e) => setDraft((p) => ({ ...p, bypass_ru: e.target.checked }))}
                  className="h-4 w-4 accent-zinc-100"
                />
              </label>

              <label className="flex items-center justify-between rounded-lg border border-zinc-800 bg-zinc-900/50 p-3.5 cursor-pointer">
                <div>
                  <div className="font-medium text-zinc-200">{t(lang, "adblock")}</div>
                  <div className="text-[11px] text-zinc-500">
                    {t(lang, "adblockDesc")}
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={draft.adblock}
                  onChange={(e) => setDraft((p) => ({ ...p, adblock: e.target.checked }))}
                  className="h-4 w-4 accent-zinc-100"
                />
              </label>

              <div>
                <label className="mb-1.5 block text-[11px] font-medium text-zinc-400">
                  {t(lang, "directDomains")}
                </label>
                <textarea
                  rows={2}
                  value={directText}
                  onChange={(e) => setDirectText(e.target.value)}
                  placeholder="vk.com, yandex.ru, store.steampowered.com"
                  className="w-full rounded-lg border border-zinc-800 bg-zinc-950 p-2.5 font-mono text-[11px] text-zinc-200 placeholder:text-zinc-600 focus:border-zinc-600 focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-[11px] font-medium text-zinc-400">
                  {t(lang, "proxyDomains")}
                </label>
                <textarea
                  rows={2}
                  value={proxyText}
                  onChange={(e) => setProxyText(e.target.value)}
                  placeholder="discord.com, youtube.com, openai.com"
                  className="w-full rounded-lg border border-zinc-800 bg-zinc-950 p-2.5 font-mono text-[11px] text-zinc-200 placeholder:text-zinc-600 focus:border-zinc-600 focus:outline-none"
                />
              </div>
            </div>
          )}

          {tab === "network" && (
            <div className="space-y-3.5">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1.5 block text-[11px] font-medium text-zinc-400">
                    {t(lang, "remoteDns")}
                  </label>
                  <select
                    value={["1.1.1.1", "8.8.8.8", "9.9.9.9"].includes(draft.remote_dns) ? draft.remote_dns : "custom"}
                    onChange={(e) => {
                      if (e.target.value !== "custom") {
                        setDraft((p) => ({ ...p, remote_dns: e.target.value }));
                      }
                    }}
                    className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 text-[12px] text-zinc-200 focus:border-zinc-600 focus:outline-none"
                  >
                    <option value="1.1.1.1">Cloudflare (1.1.1.1)</option>
                    <option value="8.8.8.8">Google (8.8.8.8)</option>
                    <option value="9.9.9.9">Quad9 (9.9.9.9)</option>
                  </select>
                </div>

                <div>
                  <label className="mb-1.5 block text-[11px] font-medium text-zinc-400">
                    {t(lang, "dnsStrategy")}
                  </label>
                  <select
                    value={draft.dns_strategy}
                    onChange={(e) => setDraft((p) => ({ ...p, dns_strategy: e.target.value }))}
                    className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 text-[12px] text-zinc-200 focus:border-zinc-600 focus:outline-none"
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
                  <label className="mb-1.5 block text-[11px] font-medium text-zinc-400">
                    {t(lang, "tunStack")}
                  </label>
                  <select
                    value={draft.tun_stack}
                    onChange={(e) => setDraft((p) => ({ ...p, tun_stack: e.target.value }))}
                    className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 text-[12px] text-zinc-200 focus:border-zinc-600 focus:outline-none"
                  >
                    <option value="system">System</option>
                    <option value="gvisor">gVisor</option>
                    <option value="mixed">Mixed</option>
                  </select>
                </div>

                <div>
                  <label className="mb-1.5 block text-[11px] font-medium text-zinc-400">
                    {t(lang, "mixedPort")}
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
                    className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 font-mono text-[12px] text-zinc-200 focus:border-zinc-600 focus:outline-none"
                  />
                </div>
              </div>

              <label className="flex items-center justify-between rounded-lg border border-zinc-800 bg-zinc-900/50 p-3.5 cursor-pointer">
                <div className="flex items-center gap-2.5">
                  <Shield className="h-4 w-4 text-zinc-400" />
                  <div>
                    <div className="font-medium text-zinc-200">{t(lang, "strictRoute")}</div>
                    <div className="text-[11px] text-zinc-500">
                      {t(lang, "strictRouteDesc")}
                    </div>
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={draft.strict_route}
                  onChange={(e) => setDraft((p) => ({ ...p, strict_route: e.target.checked }))}
                  className="h-4 w-4 accent-zinc-100"
                />
              </label>

              <label className="flex items-center justify-between rounded-lg border border-zinc-800 bg-zinc-900/50 p-3.5 cursor-pointer">
                <div>
                  <div className="font-medium text-zinc-200">{t(lang, "autoConnect")}</div>
                  <div className="text-[11px] text-zinc-500">
                    {t(lang, "autoConnectDesc")}
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={draft.auto_connect}
                  onChange={(e) => setDraft((p) => ({ ...p, auto_connect: e.target.checked }))}
                  className="h-4 w-4 accent-zinc-100"
                />
              </label>

              {isMobile && (
                <div className="space-y-3 pt-1">
                  <div className="rounded-lg border border-zinc-800 bg-zinc-900/50 p-3.5 space-y-2.5">
                    <label className="flex items-center justify-between cursor-pointer">
                      <div className="pr-3">
                        <div className="font-medium text-zinc-200">{t(lang, "showNotification")}</div>
                        <div className="text-[11px] text-zinc-500">
                          {t(lang, "showNotificationDesc")}
                        </div>
                      </div>
                      <input
                        type="checkbox"
                        checked={draft.show_notification}
                        onChange={(e) =>
                          setDraft((p) => ({ ...p, show_notification: e.target.checked }))
                        }
                        className="h-4 w-4 shrink-0 accent-zinc-100"
                      />
                    </label>
                    {platform === "android" && (
                      <button
                        onClick={() => invoke("open_notification_settings").catch(() => {})}
                        className="rounded-md border border-zinc-700 bg-zinc-800 px-2.5 py-1 text-[11px] text-zinc-200 hover:bg-zinc-700 cursor-pointer"
                      >
                        {t(lang, "sysNotifSettings")}
                      </button>
                    )}
                  </div>

                  {platform === "android" && (
                    <div className="flex items-center justify-between gap-3 rounded-lg border border-zinc-800 bg-zinc-900/50 p-3.5">
                      <div className="min-w-0">
                        <div className="font-medium text-zinc-200">{t(lang, "batteryOptTitle")}</div>
                        <div
                          className={`text-[11px] ${
                            batteryIgnored ? "text-emerald-400" : "text-amber-300"
                          }`}
                        >
                          {batteryIgnored ? t(lang, "batteryOptOk") : t(lang, "batteryOptWarn")}
                        </div>
                      </div>
                      {!batteryIgnored && (
                        <button
                          onClick={async () => {
                            await invoke("request_battery_optimization").catch(() => {});
                            setTimeout(() => {
                              invoke<boolean>("is_battery_optimization_ignored")
                                .then(setBatteryIgnored)
                                .catch(() => {});
                            }, 1500);
                          }}
                          className="shrink-0 rounded-md bg-zinc-100 px-3 py-1.5 text-[11px] font-semibold text-zinc-950 hover:bg-white cursor-pointer"
                        >
                          {t(lang, "disableBatteryOpt")}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}

              {!isMobile && (
                <>
                  <label className="flex items-center justify-between rounded-lg border border-zinc-800 bg-zinc-900/50 p-3.5 cursor-pointer">
                    <div>
                      <div className="font-medium text-zinc-200">{t(lang, "autostart")}</div>
                      <div className="text-[11px] text-zinc-500">
                        {t(lang, "autostartDesc")}
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={draft.autostart}
                      onChange={(e) => setDraft((p) => ({ ...p, autostart: e.target.checked }))}
                      className="h-4 w-4 accent-zinc-100"
                    />
                  </label>

                  <label className="flex items-center justify-between rounded-lg border border-zinc-800 bg-zinc-900/50 p-3.5 cursor-pointer">
                    <div>
                      <div className="font-medium text-zinc-200">{t(lang, "startMinimized")}</div>
                      <div className="text-[11px] text-zinc-500">
                        {t(lang, "startMinimizedDesc")}
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={draft.start_minimized}
                      onChange={(e) => setDraft((p) => ({ ...p, start_minimized: e.target.checked }))}
                      className="h-4 w-4 accent-zinc-100"
                    />
                  </label>
                </>
              )}
            </div>
          )}

          {tab === "theme" && (
            <div className="space-y-4">
              {/* Presets */}
              <div>
                <label className="mb-2 block text-[11px] font-medium text-zinc-400">
                  {t(lang, "presets")}
                </label>
                <div className="grid grid-cols-4 gap-2">
                  {THEME_PRESETS.map((p) => (
                    <button
                      key={p.name}
                      onClick={() => updateTheme({ ...p, bg_image: draft.theme.bg_image })}
                      className={`flex items-center gap-2 rounded-lg border px-2.5 py-2 text-left text-[11px] font-medium transition cursor-pointer ${
                        draft.theme.name === p.name
                          ? "border-zinc-400 bg-zinc-800 text-zinc-100"
                          : "border-zinc-800 bg-zinc-900/60 text-zinc-400 hover:border-zinc-700"
                      }`}
                    >
                      <span
                        className="h-3 w-3 shrink-0 rounded-full border border-white/20"
                        style={{ backgroundColor: p.accent }}
                      />
                      <span className="truncate">{p.name}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Colors */}
              <div className="grid grid-cols-3 gap-3">
                <label className="flex items-center justify-between rounded-lg border border-zinc-800 bg-zinc-900/50 px-3 py-2 cursor-pointer">
                  <span className="text-[11px] text-zinc-300">{t(lang, "accentColor")}</span>
                  <input
                    type="color"
                    value={draft.theme.accent}
                    onChange={(e) => updateTheme({ accent: e.target.value, name: "Custom" })}
                    className="h-6 w-8 cursor-pointer bg-transparent border-0"
                  />
                </label>
                <label className="flex items-center justify-between rounded-lg border border-zinc-800 bg-zinc-900/50 px-3 py-2 cursor-pointer">
                  <span className="text-[11px] text-zinc-300">{t(lang, "bgColor")}</span>
                  <input
                    type="color"
                    value={draft.theme.bg_color}
                    onChange={(e) => updateTheme({ bg_color: e.target.value, name: "Custom" })}
                    className="h-6 w-8 cursor-pointer bg-transparent border-0"
                  />
                </label>
                <label className="flex items-center justify-between rounded-lg border border-zinc-800 bg-zinc-900/50 px-3 py-2 cursor-pointer">
                  <span className="text-[11px] text-zinc-300">{t(lang, "panelColor")}</span>
                  <input
                    type="color"
                    value={draft.theme.surface_color}
                    onChange={(e) => updateTheme({ surface_color: e.target.value, name: "Custom" })}
                    className="h-6 w-8 cursor-pointer bg-transparent border-0"
                  />
                </label>
              </div>

              {/* Background Image (URL or PC) */}
              <div className="rounded-lg border border-zinc-800 bg-zinc-900/40 p-3.5 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 font-medium text-zinc-200">
                    <ImageIcon className="h-3.5 w-3.5 text-zinc-400" />
                    {t(lang, "bgImageLabel")}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <label className="rounded-md border border-zinc-700 bg-zinc-800 px-2.5 py-1 text-[11px] text-zinc-200 hover:bg-zinc-700 cursor-pointer">
                      {t(lang, "pickFromPc")}
                      <input
                        type="file"
                        accept="image/*"
                        onChange={handlePickBgFile}
                        className="hidden"
                      />
                    </label>
                    {draft.theme.bg_image && (
                      <button
                        onClick={() => updateTheme({ bg_image: "" })}
                        className="rounded-md border border-zinc-700 bg-zinc-900 px-2 py-1 text-[11px] text-rose-300 hover:bg-zinc-800 cursor-pointer"
                      >
                        {t(lang, "removeBg")}
                      </button>
                    )}
                  </div>
                </div>

                <input
                  type="text"
                  value={draft.theme.bg_image.startsWith("data:") ? "[Local image]" : draft.theme.bg_image}
                  onChange={(e) => updateTheme({ bg_image: e.target.value })}
                  placeholder={t(lang, "bgUrlPlaceholder")}
                  className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 font-mono text-[11px] text-zinc-200 placeholder:text-zinc-600 focus:border-zinc-600 focus:outline-none"
                />

                <div className="grid grid-cols-3 gap-3 pt-1">
                  <div>
                    <div className="mb-1 flex justify-between text-[10px] text-zinc-400">
                      <span>{t(lang, "blur")}</span>
                      <span>{draft.theme.bg_blur}px</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={20}
                      value={draft.theme.bg_blur}
                      onChange={(e) => updateTheme({ bg_blur: Number(e.target.value) })}
                      className="w-full accent-zinc-200"
                    />
                  </div>
                  <div>
                    <div className="mb-1 flex justify-between text-[10px] text-zinc-400">
                      <span>{t(lang, "dim")}</span>
                      <span>{draft.theme.bg_dim}%</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={90}
                      value={draft.theme.bg_dim}
                      onChange={(e) => updateTheme({ bg_dim: Number(e.target.value) })}
                      className="w-full accent-zinc-200"
                    />
                  </div>
                  <div>
                    <div className="mb-1 flex justify-between text-[10px] text-zinc-400">
                      <span>{t(lang, "panelOpacity")}</span>
                      <span>{draft.theme.panel_opacity}%</span>
                    </div>
                    <input
                      type="range"
                      min={35}
                      max={100}
                      value={draft.theme.panel_opacity}
                      onChange={(e) => updateTheme({ panel_opacity: Number(e.target.value) })}
                      className="w-full accent-zinc-200"
                    />
                  </div>
                </div>
              </div>

              {/* Share Theme Config */}
              <div className="rounded-lg border border-zinc-800 bg-zinc-900/40 p-3.5 space-y-2.5">
                <div className="font-medium text-zinc-200">{t(lang, "shareTheme")}</div>
                <div className="flex flex-wrap gap-2">
                  <button
                    onClick={handleExportTheme}
                    className="flex items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-800 px-2.5 py-1.5 text-[11px] text-zinc-200 hover:bg-zinc-700 cursor-pointer"
                  >
                    <Download className="h-3.5 w-3.5" />
                    {t(lang, "exportTheme")}
                  </button>
                  <button
                    onClick={handleCopyTheme}
                    className="flex items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-800 px-2.5 py-1.5 text-[11px] text-zinc-200 hover:bg-zinc-700 cursor-pointer"
                  >
                    <Copy className="h-3.5 w-3.5" />
                    {t(lang, "copyJson")}
                  </button>
                  <label className="flex items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-[11px] text-zinc-200 hover:bg-zinc-800 cursor-pointer">
                    <Upload className="h-3.5 w-3.5" />
                    {t(lang, "importFile")}
                    <input
                      type="file"
                      accept=".json,application/json"
                      onChange={handleImportThemeFile}
                      className="hidden"
                    />
                  </label>
                </div>

                <div className="flex gap-2">
                  <input
                    type="text"
                    value={themePasteText}
                    onChange={(e) => setThemePasteText(e.target.value)}
                    placeholder={t(lang, "pasteThemePlaceholder")}
                    className="flex-1 rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 font-mono text-[11px] text-zinc-200 placeholder:text-zinc-600 focus:border-zinc-600 focus:outline-none"
                  />
                  <button
                    onClick={() => applyThemeJson(themePasteText)}
                    disabled={!themePasteText.trim()}
                    className="rounded-md bg-zinc-100 px-3 py-1.5 text-[11px] font-semibold text-zinc-950 hover:bg-white disabled:opacity-40 cursor-pointer"
                  >
                    {t(lang, "apply")}
                  </button>
                </div>

                {themeMsg && <div className="text-[11px] text-emerald-400">{themeMsg}</div>}
              </div>
            </div>
          )}

          {tab === "backup" && (
            <div className="space-y-4">
              <div className="rounded-lg border border-zinc-800 bg-zinc-900/50 p-4">
                <div className="font-medium text-zinc-200">{t(lang, "backupTitle")}</div>
                <p className="mt-1 text-[11px] text-zinc-400">
                  {t(lang, "backupDesc")}
                </p>
                <div className="mt-4 flex flex-wrap gap-2.5">
                  <button
                    onClick={handleExportProfile}
                    className="flex items-center gap-1.5 rounded-md bg-zinc-100 px-3.5 py-2 text-[12px] font-semibold text-zinc-950 hover:bg-white cursor-pointer"
                  >
                    <Download className="h-3.5 w-3.5" />
                    {t(lang, "exportProfile")}
                  </button>

                  <label className="flex items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-900 px-3.5 py-2 text-[12px] font-medium text-zinc-200 hover:bg-zinc-800 cursor-pointer">
                    <Upload className="h-3.5 w-3.5" />
                    {t(lang, "importProfile")}
                    <input
                      type="file"
                      accept=".json,application/json"
                      onChange={handleImportProfile}
                      className="hidden"
                    />
                  </label>
                </div>

                {backupMsg && (
                  <div className="mt-3 text-[11px] text-emerald-400">{backupMsg}</div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 border-t border-zinc-800 bg-[#0b0b0e] px-5 py-3">
          <button
            onClick={onClose}
            className="rounded-md border border-zinc-700 bg-zinc-900 px-3.5 py-1.5 text-[12px] font-medium text-zinc-300 hover:bg-zinc-800 cursor-pointer"
          >
            {t(lang, "cancel")}
          </button>
          <button
            onClick={handleSave}
            disabled={saving}
            className="flex items-center gap-1.5 rounded-md bg-zinc-100 px-4 py-1.5 text-[12px] font-semibold text-zinc-950 hover:bg-white disabled:opacity-50 cursor-pointer"
          >
            {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {t(lang, "save")}
          </button>
        </div>
      </div>
    </div>
  );
}
