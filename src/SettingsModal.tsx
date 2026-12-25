import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  AppWindow,
  Check,
  Copy,
  Download,
  Folder,
  FolderKanban,
  Globe,
  HardDriveDownload,
  Image as ImageIcon,
  Languages,
  Layers,
  Loader2,
  Palette,
  Plus,
  RefreshCw,
  Settings,
  Shield,
  Signal,
  Sliders,
  Sparkles,
  Star,
  Trash2,
  Upload,
  X,
  Zap,
} from "lucide-react";
import { LANGUAGES, normalizeLang, t } from "./i18n";
import { DEFAULT_FOLDERS, hexToRgba, THEME_PRESETS } from "./themePresets";
import type {
  AppSettings,
  AppSplitMode,
  BgEffectType,
  FolderIconType,
  InitialStateDto,
  ProxyMode,
  ServerFolder,
  ServerNodeDto,
  ThemeConfig,
  ThemeStylePreset,
} from "./types";

const COMMON_COUNTRIES = [
  "RU", "BY", "KZ", "CN", "IR", "TR", "DE", "NL",
  "US", "GB", "FR", "FI", "SE", "PL", "SG", "JP",
  "HK", "UA", "CH", "CA", "AT", "CZ", "ES", "IT",
];

function countryFlag(code: string): string {
  const up = code.trim().toUpperCase();
  if (up.length !== 2 || !/^[A-Z]{2}$/.test(up)) return "🌐";
  return String.fromCodePoint(0x1f1e6 + up.charCodeAt(0) - 65, 0x1f1e6 + up.charCodeAt(1) - 65);
}

const STYLE_OPTIONS: { id: ThemeStylePreset; label: string }[] = [
  { id: "liquid_glass", label: "Liquid Glass" },
  { id: "frosted", label: "Frosted" },
  { id: "cyber", label: "Cyber Neon" },
  { id: "minimal", label: "Minimal" },
];

const BG_EFFECT_OPTIONS: { id: BgEffectType; label: string }[] = [
  { id: "aurora", label: "Аврора" },
  { id: "waves", label: "Волны" },
  { id: "orbs", label: "Сферы" },
  { id: "mesh", label: "Меш" },
  { id: "grid", label: "Сетка" },
  { id: "none", label: "Нет" },
];

const FOLDER_ICON_OPTIONS: FolderIconType[] = [
  "folder",
  "zap",
  "signal",
  "download",
  "star",
  "globe",
  "layers",
];

function FolderGlyph({ icon, className }: { icon: string; className?: string }) {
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

interface SettingsModalProps {
  settings: AppSettings;
  mode: ProxyMode;
  platform?: string;
  nodes?: ServerNodeDto[];
  onClose: () => void;
  onSave: (next: AppSettings) => Promise<void>;
  onProfileImported: (data: InitialStateDto) => void;
}

type TabId = "apps" | "routing" | "network" | "folders" | "theme" | "backup";

export function SettingsModal({ settings, mode, platform, nodes = [], onClose, onSave, onProfileImported }: SettingsModalProps) {
  const isMobile = platform === "android" || platform === "ios";
  const [draft, setDraft] = useState<AppSettings>(() => ({
    ...settings,
    auto_exclude_countries: [...(settings.auto_exclude_countries ?? ["RU"])],
    folders: settings.folders?.length
      ? settings.folders.map((f) => ({ ...f, node_ids: [...f.node_ids] }))
      : DEFAULT_FOLDERS.map((f) => ({ ...f, node_ids: [] })),
    split_apps: [...settings.split_apps],
    direct_domains: [...settings.direct_domains],
    proxy_domains: [...settings.proxy_domains],
    theme: { ...THEME_PRESETS[0], ...settings.theme },
  }));
  const [tab, setTab] = useState<TabId>("theme");
  const [saving, setSaving] = useState(false);

  const [newAppInput, setNewAppInput] = useState("");
  const [runningApps, setRunningApps] = useState<string[]>([]);
  const [loadingApps, setLoadingApps] = useState(false);
  const [appSearch, setAppSearch] = useState("");

  const [newFolderName, setNewFolderName] = useState("");
  const [newFolderIcon, setNewFolderIcon] = useState<FolderIconType>("folder");
  const [newCountryCode, setNewCountryCode] = useState("");

  const availableCountries = Array.from(
    new Set([
      ...nodes.map((n) => n.country?.trim().toUpperCase()).filter((c): c is string => Boolean(c && c.length === 2)),
      ...draft.auto_exclude_countries.map((c) => c.trim().toUpperCase()).filter((c) => c.length === 2),
      ...COMMON_COUNTRIES,
    ])
  );

  const toggleExcludedCountry = (code: string) => {
    const up = code.trim().toUpperCase();
    if (up.length !== 2 || !/^[A-Z]{2}$/.test(up)) return;
    setDraft((p) => {
      const list = p.auto_exclude_countries ?? [];
      const exists = list.some((c) => c.toUpperCase() === up);
      return {
        ...p,
        auto_exclude_countries: exists
          ? list.filter((c) => c.toUpperCase() !== up)
          : [...list, up],
      };
    });
  };

  const handleAddCountryCode = () => {
    const up = newCountryCode.trim().toUpperCase();
    if (up.length !== 2 || !/^[A-Z]{2}$/.test(up)) return;
    if (!draft.auto_exclude_countries.some((c) => c.toUpperCase() === up)) {
      setDraft((p) => ({
        ...p,
        auto_exclude_countries: [...(p.auto_exclude_countries ?? []), up],
      }));
    }
    setNewCountryCode("");
  };

  const [directText, setDirectText] = useState(settings.direct_domains.join(", "));
  const [proxyText, setProxyText] = useState(settings.proxy_domains.join(", "));
  const [backupMsg, setBackupMsg] = useState<string | null>(null);
  const [themeMsg, setThemeMsg] = useState<string | null>(null);
  const [themePasteText, setThemePasteText] = useState("");
  const [batteryIgnored, setBatteryIgnored] = useState<boolean>(true);
  const lang = normalizeLang(draft.language);
  const accent = draft.theme.accent || "#38bdf8";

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

  const handleCreateFolder = () => {
    const clean = newFolderName.trim();
    if (!clean) return;
    const id = `custom_${Date.now()}`;
    const folder: ServerFolder = {
      id,
      name: clean,
      icon: newFolderIcon,
      enabled: true,
      built_in: false,
      node_ids: [],
    };
    setDraft((p) => ({ ...p, folders: [...p.folders, folder] }));
    setNewFolderName("");
  };

  const handleToggleFolderEnabled = (folderId: string) => {
    if (folderId === "all") return;
    setDraft((p) => ({
      ...p,
      folders: p.folders.map((f) =>
        f.id === folderId ? { ...f, enabled: !f.enabled } : f
      ),
    }));
  };

  const handleDeleteFolder = (folderId: string) => {
    setDraft((p) => ({
      ...p,
      folders: p.folders.filter((f) => f.id !== folderId),
    }));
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
    return await invoke<boolean>("save_export_file", { defaultName, content });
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
        ...THEME_PRESETS[0],
        ...parsed,
        name: parsed.name ?? "Imported",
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
      setDraft({
        ...updated.settings,
        folders: updated.settings.folders?.length ? updated.settings.folders : DEFAULT_FOLDERS,
        theme: { ...THEME_PRESETS[0], ...updated.settings.theme },
      });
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

  const navTabs: { id: TabId; label: string; icon: React.ReactNode }[] = [
    { id: "theme", label: t(lang, "tabTheme"), icon: <Palette className="h-3.5 w-3.5" /> },
    { id: "folders", label: t(lang, "tabFolders"), icon: <FolderKanban className="h-3.5 w-3.5" /> },
    { id: "network", label: t(lang, "tabNetwork"), icon: <Sliders className="h-3.5 w-3.5" /> },
    { id: "routing", label: t(lang, "tabRouting"), icon: <Globe className="h-3.5 w-3.5" /> },
    { id: "apps", label: t(lang, "tabApps"), icon: <AppWindow className="h-3.5 w-3.5" /> },
    { id: "backup", label: t(lang, "tabBackup"), icon: <HardDriveDownload className="h-3.5 w-3.5" /> },
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-md p-2 sm:p-4 pt-safe pb-safe">
      <div
        className="nyx-glass flex h-[92vh] sm:h-[600px] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-white/12 shadow-2xl"
        style={{
          backgroundColor: hexToRgba(draft.theme.surface_color || "#0d1222", 0.90),
          backdropFilter: "blur(24px) saturate(145%)",
        }}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-3.5">
          <div className="flex items-center gap-2 text-[13.5px] font-semibold text-white">
            <Settings className="h-4 w-4" style={{ color: accent }} />
            {t(lang, "settings")}
          </div>
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-black/30 px-2 py-1">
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
              className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Tabs */}
        <div className="flex flex-wrap gap-1 border-b border-white/10 bg-black/25 px-5 py-2">
          {navTabs.map((item) => {
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setTab(item.id)}
                className={`flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-[12px] font-medium transition cursor-pointer ${
                  active ? "text-white" : "text-zinc-400 hover:text-zinc-100 hover:bg-white/5"
                }`}
                style={
                  active
                    ? {
                        backgroundColor: hexToRgba(accent, 0.18),
                        boxShadow: `inset 0 0 0 1px ${hexToRgba(accent, 0.45)}`,
                      }
                    : undefined
                }
              >
                {item.icon}
                {item.label}
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4 text-[12px]">
          {/* TAB: THEME & LIQUID GLASS */}
          {tab === "theme" && (
            <div className="space-y-4">
              {/* 8 Curated Presets */}
              <div>
                <label className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-zinc-400">
                  <Sparkles className="h-3.5 w-3.5" style={{ color: accent }} />
                  {t(lang, "presets")}
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {THEME_PRESETS.map((p) => {
                    const selected = draft.theme.name === p.name;
                    return (
                      <button
                        key={p.name}
                        onClick={() => updateTheme({ ...p, bg_image: draft.theme.bg_image })}
                        className={`nyx-glass-card flex flex-col gap-1.5 rounded-xl border p-2.5 text-left cursor-pointer ${
                          selected ? "bg-white/10" : "border-white/10 bg-white/[0.03] hover:bg-white/[0.06]"
                        }`}
                        style={selected ? { borderColor: hexToRgba(p.accent, 0.65) } : undefined}
                      >
                        <div className="flex items-center justify-between">
                          <span
                            className="h-3.5 w-3.5 rounded-full ring-2 ring-white/20"
                            style={{ backgroundColor: p.accent, boxShadow: `0 0 10px ${p.accent}` }}
                          />
                          <span className="rounded bg-black/35 px-1.5 py-0.5 text-[9px] font-medium uppercase text-zinc-300">
                            {p.bg_effect}
                          </span>
                        </div>
                        <div className="truncate text-[11.5px] font-semibold text-zinc-100">{p.name}</div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Style & Background Effect Selectors */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3">
                  <div className="mb-2 text-[11px] font-medium text-zinc-400">{t(lang, "uiStyleLabel")}</div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {STYLE_OPTIONS.map((opt) => {
                      const active = (draft.theme.style_preset || "liquid_glass") === opt.id;
                      return (
                        <button
                          key={opt.id}
                          onClick={() => updateTheme({ style_preset: opt.id })}
                          className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition cursor-pointer ${
                            active ? "text-zinc-950 font-semibold" : "border-white/10 bg-black/25 text-zinc-300 hover:bg-white/8"
                          }`}
                          style={active ? { backgroundColor: accent, borderColor: accent } : undefined}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3">
                  <div className="mb-2 text-[11px] font-medium text-zinc-400">{t(lang, "bgEffectLabel")}</div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {BG_EFFECT_OPTIONS.map((opt) => {
                      const active = (draft.theme.bg_effect || "aurora") === opt.id;
                      return (
                        <button
                          key={opt.id}
                          onClick={() => updateTheme({ bg_effect: opt.id })}
                          className={`rounded-lg border px-2 py-1.5 text-[11px] font-medium transition cursor-pointer ${
                            active ? "text-zinc-950 font-semibold" : "border-white/10 bg-black/25 text-zinc-300 hover:bg-white/8"
                          }`}
                          style={active ? { backgroundColor: accent, borderColor: accent } : undefined}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Effect & Glass Sliders */}
              <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3.5 space-y-3">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div>
                    <div className="mb-1 flex justify-between text-[10px] text-zinc-400">
                      <span>{t(lang, "effectSpeed")}</span>
                      <span>{draft.theme.effect_speed ?? 50}%</span>
                    </div>
                    <input
                      type="range"
                      min={10}
                      max={100}
                      value={draft.theme.effect_speed ?? 50}
                      onChange={(e) => updateTheme({ effect_speed: Number(e.target.value) })}
                      className="w-full"
                      style={{ accentColor: accent }}
                    />
                  </div>
                  <div>
                    <div className="mb-1 flex justify-between text-[10px] text-zinc-400">
                      <span>{t(lang, "effectIntensity")}</span>
                      <span>{draft.theme.effect_intensity ?? 65}%</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={draft.theme.effect_intensity ?? 65}
                      onChange={(e) => updateTheme({ effect_intensity: Number(e.target.value) })}
                      className="w-full"
                      style={{ accentColor: accent }}
                    />
                  </div>
                  <div>
                    <div className="mb-1 flex justify-between text-[10px] text-zinc-400">
                      <span>{t(lang, "glassBlur")}</span>
                      <span>{draft.theme.glass_blur ?? 18}px</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={30}
                      value={draft.theme.glass_blur ?? 18}
                      onChange={(e) => updateTheme({ glass_blur: Number(e.target.value) })}
                      className="w-full"
                      style={{ accentColor: accent }}
                    />
                  </div>
                  <div>
                    <div className="mb-1 flex justify-between text-[10px] text-zinc-400">
                      <span>{t(lang, "panelOpacity")}</span>
                      <span>{draft.theme.panel_opacity}%</span>
                    </div>
                    <input
                      type="range"
                      min={40}
                      max={100}
                      value={draft.theme.panel_opacity}
                      onChange={(e) => updateTheme({ panel_opacity: Number(e.target.value) })}
                      className="w-full"
                      style={{ accentColor: accent }}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                  <label className="flex items-center justify-between rounded-lg border border-white/8 bg-black/25 px-3 py-2 cursor-pointer">
                    <div className="pr-2">
                      <div className="text-[11.5px] font-medium text-zinc-100">{t(lang, "borderGlow")}</div>
                      <div className="text-[10px] text-zinc-400">{t(lang, "borderGlowDesc")}</div>
                    </div>
                    <input
                      type="checkbox"
                      checked={Boolean(draft.theme.border_glow)}
                      onChange={(e) => updateTheme({ border_glow: e.target.checked })}
                      className="h-4 w-4 shrink-0"
                      style={{ accentColor: accent }}
                    />
                  </label>
                  <label className="flex items-center justify-between rounded-lg border border-white/8 bg-black/25 px-3 py-2 cursor-pointer">
                    <div className="pr-2">
                      <div className="text-[11.5px] font-medium text-zinc-100">{t(lang, "reduceMotion")}</div>
                      <div className="text-[10px] text-zinc-400">{t(lang, "reduceMotionDesc")}</div>
                    </div>
                    <input
                      type="checkbox"
                      checked={Boolean(draft.theme.reduce_motion)}
                      onChange={(e) => updateTheme({ reduce_motion: e.target.checked })}
                      className="h-4 w-4 shrink-0"
                      style={{ accentColor: accent }}
                    />
                  </label>
                </div>
              </div>

              {/* Colors */}
              <div className="grid grid-cols-3 gap-2.5">
                <label className="flex items-center justify-between rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 cursor-pointer">
                  <span className="text-[11px] text-zinc-300">{t(lang, "accentColor")}</span>
                  <input
                    type="color"
                    value={draft.theme.accent}
                    onChange={(e) => updateTheme({ accent: e.target.value, name: "Custom" })}
                    className="h-6 w-8 cursor-pointer bg-transparent border-0"
                  />
                </label>
                <label className="flex items-center justify-between rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 cursor-pointer">
                  <span className="text-[11px] text-zinc-300">{t(lang, "bgColor")}</span>
                  <input
                    type="color"
                    value={draft.theme.bg_color}
                    onChange={(e) => updateTheme({ bg_color: e.target.value, name: "Custom" })}
                    className="h-6 w-8 cursor-pointer bg-transparent border-0"
                  />
                </label>
                <label className="flex items-center justify-between rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 cursor-pointer">
                  <span className="text-[11px] text-zinc-300">{t(lang, "panelColor")}</span>
                  <input
                    type="color"
                    value={draft.theme.surface_color}
                    onChange={(e) => updateTheme({ surface_color: e.target.value, name: "Custom" })}
                    className="h-6 w-8 cursor-pointer bg-transparent border-0"
                  />
                </label>
              </div>

              {/* Background Image (URL or File) */}
              <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3.5 space-y-2.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 font-medium text-zinc-200">
                    <ImageIcon className="h-3.5 w-3.5 text-zinc-400" />
                    {t(lang, "bgImageLabel")}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <label className="rounded-lg border border-white/15 bg-white/8 px-2.5 py-1 text-[11px] text-zinc-100 hover:bg-white/15 cursor-pointer">
                      {t(lang, "pickFromPc")}
                      <input type="file" accept="image/*" onChange={handlePickBgFile} className="hidden" />
                    </label>
                    {draft.theme.bg_image && (
                      <button
                        onClick={() => updateTheme({ bg_image: "" })}
                        className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-2 py-1 text-[11px] text-rose-300 hover:bg-rose-500/20 cursor-pointer"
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
                  className="w-full rounded-lg border border-white/10 bg-black/30 px-2.5 py-1.5 font-mono text-[11px] text-zinc-200 placeholder:text-zinc-500 focus:border-white/25 focus:outline-none"
                />
                <div className="grid grid-cols-2 gap-3">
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
                      className="w-full"
                      style={{ accentColor: accent }}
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
                      className="w-full"
                      style={{ accentColor: accent }}
                    />
                  </div>
                </div>
              </div>

              {/* Share Theme Config */}
              <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3.5 space-y-2.5">
                <div className="font-medium text-zinc-200">{t(lang, "shareTheme")}</div>
                <div className="flex flex-wrap gap-2">
                  <button
                    onClick={handleExportTheme}
                    className="flex items-center gap-1.5 rounded-lg border border-white/12 bg-white/8 px-2.5 py-1.5 text-[11px] text-zinc-100 hover:bg-white/14 cursor-pointer"
                  >
                    <Download className="h-3.5 w-3.5" />
                    {t(lang, "exportTheme")}
                  </button>
                  <button
                    onClick={handleCopyTheme}
                    className="flex items-center gap-1.5 rounded-lg border border-white/12 bg-white/8 px-2.5 py-1.5 text-[11px] text-zinc-100 hover:bg-white/14 cursor-pointer"
                  >
                    <Copy className="h-3.5 w-3.5" />
                    {t(lang, "copyJson")}
                  </button>
                  <label className="flex items-center gap-1.5 rounded-lg border border-white/12 bg-black/25 px-2.5 py-1.5 text-[11px] text-zinc-200 hover:bg-white/8 cursor-pointer">
                    <Upload className="h-3.5 w-3.5" />
                    {t(lang, "importFile")}
                    <input type="file" accept=".json,application/json" onChange={handleImportThemeFile} className="hidden" />
                  </label>
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={themePasteText}
                    onChange={(e) => setThemePasteText(e.target.value)}
                    placeholder={t(lang, "pasteThemePlaceholder")}
                    className="flex-1 rounded-lg border border-white/10 bg-black/30 px-2.5 py-1.5 font-mono text-[11px] text-zinc-200 placeholder:text-zinc-500 focus:border-white/25 focus:outline-none"
                  />
                  <button
                    onClick={() => applyThemeJson(themePasteText)}
                    disabled={!themePasteText.trim()}
                    className="rounded-lg px-3 py-1.5 text-[11px] font-semibold text-zinc-950 disabled:opacity-40 cursor-pointer"
                    style={{ backgroundColor: accent }}
                  >
                    {t(lang, "apply")}
                  </button>
                </div>
                {themeMsg && <div className="text-[11px]" style={{ color: accent }}>{themeMsg}</div>}
              </div>
            </div>
          )}

          {/* TAB: FOLDERS */}
          {tab === "folders" && (
            <div className="space-y-4">
              <div className="rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-2.5 text-[11.5px] text-zinc-300">
                {t(lang, "foldersSettingsDesc")}
              </div>

              {/* Exclude Countries from Auto / Best Server */}
              <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3.5 space-y-2.5">
                <div>
                  <div className="font-semibold text-white">{t(lang, "autoExcludeCountriesTitle")}</div>
                  <div className="text-[11px] text-zinc-400">{t(lang, "autoExcludeCountriesDesc")}</div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {availableCountries.map((code) => {
                    const excluded = draft.auto_exclude_countries.some((c) => c.toUpperCase() === code);
                    return (
                      <button
                        key={code}
                        onClick={() => toggleExcludedCountry(code)}
                        className={`flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition cursor-pointer ${
                          excluded
                            ? "border-rose-500/50 bg-rose-500/18 text-rose-200"
                            : "border-white/10 bg-black/25 text-zinc-300 hover:bg-white/10"
                        }`}
                      >
                        <span>{countryFlag(code)}</span>
                        <span>{code}</span>
                        {excluded && <X className="h-3 w-3 text-rose-300" />}
                      </button>
                    );
                  })}
                </div>
                <div className="flex gap-2 pt-1">
                  <input
                    type="text"
                    maxLength={2}
                    value={newCountryCode}
                    onChange={(e) => setNewCountryCode(e.target.value.toUpperCase())}
                    onKeyDown={(e) => e.key === "Enter" && handleAddCountryCode()}
                    placeholder={t(lang, "addCountryPlaceholder")}
                    className="flex-1 rounded-lg border border-white/10 bg-black/30 px-3 py-1.5 font-mono text-[11.5px] text-zinc-100 placeholder:text-zinc-500 focus:border-white/25 focus:outline-none"
                  />
                  <button
                    onClick={handleAddCountryCode}
                    disabled={newCountryCode.trim().length !== 2}
                    className="flex items-center gap-1 rounded-lg px-3 py-1.5 text-[11.5px] font-semibold text-zinc-950 disabled:opacity-40 cursor-pointer"
                    style={{ backgroundColor: accent }}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    {t(lang, "add")}
                  </button>
                </div>
              </div>

              {/* Create Custom Folder */}
              <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3.5 space-y-2.5">
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={newFolderName}
                    onChange={(e) => setNewFolderName(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && handleCreateFolder()}
                    placeholder={t(lang, "newFolderPlaceholder")}
                    className="flex-1 rounded-lg border border-white/10 bg-black/30 px-3 py-1.5 text-[12px] text-zinc-100 placeholder:text-zinc-500 focus:border-white/25 focus:outline-none"
                  />
                  <button
                    onClick={handleCreateFolder}
                    disabled={!newFolderName.trim()}
                    className="flex items-center gap-1 rounded-lg px-3 py-1.5 text-[12px] font-semibold text-zinc-950 disabled:opacity-40 cursor-pointer"
                    style={{ backgroundColor: accent }}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    {t(lang, "createFolder")}
                  </button>
                </div>
                <div className="flex items-center gap-1.5 flex-wrap">
                  {FOLDER_ICON_OPTIONS.map((ic) => (
                    <button
                      key={ic}
                      onClick={() => setNewFolderIcon(ic)}
                      className={`rounded-lg border p-2 transition cursor-pointer ${
                        newFolderIcon === ic ? "text-white" : "border-white/10 bg-black/25 text-zinc-400 hover:text-zinc-200"
                      }`}
                      style={
                        newFolderIcon === ic
                          ? { backgroundColor: hexToRgba(accent, 0.2), borderColor: hexToRgba(accent, 0.6) }
                          : undefined
                      }
                    >
                      <FolderGlyph icon={ic} className="h-3.5 w-3.5" />
                    </button>
                  ))}
                </div>
              </div>

              {/* Folders List */}
              <div className="space-y-2">
                {draft.folders.map((folder) => (
                  <div
                    key={folder.id}
                    className="flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-2.5"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-black/25"
                        style={{ color: folder.enabled ? accent : "#71717a" }}
                      >
                        <FolderGlyph icon={folder.icon} className="h-4 w-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 text-[12.5px] font-medium text-zinc-100">
                          <span className="truncate">{folder.name}</span>
                          <span className="rounded bg-white/8 px-1.5 py-0.5 text-[9.5px] font-medium text-zinc-400">
                            {folder.built_in ? t(lang, "folderBuiltIn") : t(lang, "folderCustom")}
                          </span>
                        </div>
                        <div className="text-[10.5px] text-zinc-500">
                          {folder.node_ids.length > 0 ? `+${folder.node_ids.length} закреплено вручную` : "Автоподбор / ручное закрепление"}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {!folder.built_in && (
                        <button
                          onClick={() => handleDeleteFolder(folder.id)}
                          className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-rose-400 cursor-pointer"
                          title={t(lang, "delete")}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                      <input
                        type="checkbox"
                        disabled={folder.id === "all"}
                        checked={folder.enabled}
                        onChange={() => handleToggleFolderEnabled(folder.id)}
                        className="h-4 w-4 cursor-pointer disabled:opacity-40"
                        style={{ accentColor: accent }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* TAB: NETWORK, FAILOVER & ANTI-DPI */}
          {tab === "network" && (
            <div className="space-y-3.5">
              {/* Auto-Failover Card */}
              <div
                className="rounded-xl border p-3.5 space-y-2.5"
                style={{
                  borderColor: hexToRgba(accent, draft.auto_failover ? 0.45 : 0.12),
                  backgroundColor: hexToRgba(accent, draft.auto_failover ? 0.08 : 0.02),
                }}
              >
                <label className="flex items-center justify-between cursor-pointer">
                  <div className="flex items-center gap-2.5 pr-3">
                    <Zap className="h-4 w-4 shrink-0" style={{ color: accent }} />
                    <div>
                      <div className="font-semibold text-white">{t(lang, "autoFailoverTitle")}</div>
                      <div className="text-[11px] text-zinc-400">{t(lang, "autoFailoverDesc")}</div>
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={Boolean(draft.auto_failover)}
                    onChange={(e) => setDraft((p) => ({ ...p, auto_failover: e.target.checked }))}
                    className="h-4 w-4 shrink-0"
                    style={{ accentColor: accent }}
                  />
                </label>
                {draft.auto_failover && (
                  <div className="flex items-center gap-2 pt-1">
                    <span className="text-[11px] text-zinc-400">{t(lang, "failoverInterval")}:</span>
                    {[15, 25, 45, 60].map((sec) => (
                      <button
                        key={sec}
                        onClick={() => setDraft((p) => ({ ...p, failover_interval_sec: sec }))}
                        className={`rounded-lg border px-2 py-0.5 text-[11px] font-medium cursor-pointer ${
                          draft.failover_interval_sec === sec
                            ? "text-zinc-950 font-semibold"
                            : "border-white/10 bg-black/25 text-zinc-300"
                        }`}
                        style={
                          draft.failover_interval_sec === sec
                            ? { backgroundColor: accent, borderColor: accent }
                            : undefined
                        }
                      >
                        {sec}s
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Anti-DPI / LTE Bypass Card */}
              <label className="flex items-center justify-between rounded-xl border border-white/10 bg-white/[0.03] p-3.5 cursor-pointer">
                <div className="flex items-center gap-2.5 pr-3">
                  <Signal className="h-4 w-4 shrink-0" style={{ color: accent }} />
                  <div>
                    <div className="font-semibold text-white">{t(lang, "antiDpiTitle")}</div>
                    <div className="text-[11px] text-zinc-400">{t(lang, "antiDpiDesc")}</div>
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={Boolean(draft.anti_dpi)}
                  onChange={(e) => setDraft((p) => ({ ...p, anti_dpi: e.target.checked }))}
                  className="h-4 w-4 shrink-0"
                  style={{ accentColor: accent }}
                />
              </label>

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
                    className="w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-[12px] text-zinc-200 focus:border-white/25 focus:outline-none"
                  >
                    <option value="1.1.1.1" className="bg-zinc-900">Cloudflare (1.1.1.1)</option>
                    <option value="8.8.8.8" className="bg-zinc-900">Google (8.8.8.8)</option>
                    <option value="9.9.9.9" className="bg-zinc-900">Quad9 (9.9.9.9)</option>
                  </select>
                </div>

                <div>
                  <label className="mb-1.5 block text-[11px] font-medium text-zinc-400">
                    {t(lang, "dnsStrategy")}
                  </label>
                  <select
                    value={draft.dns_strategy}
                    onChange={(e) => setDraft((p) => ({ ...p, dns_strategy: e.target.value }))}
                    className="w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-[12px] text-zinc-200 focus:border-white/25 focus:outline-none"
                  >
                    <option value="prefer_ipv4" className="bg-zinc-900">Prefer IPv4</option>
                    <option value="ipv4_only" className="bg-zinc-900">IPv4 Only</option>
                    <option value="prefer_ipv6" className="bg-zinc-900">Prefer IPv6</option>
                    <option value="ipv6_only" className="bg-zinc-900">IPv6 Only</option>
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
                    className="w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-[12px] text-zinc-200 focus:border-white/25 focus:outline-none"
                  >
                    <option value="system" className="bg-zinc-900">System</option>
                    <option value="gvisor" className="bg-zinc-900">gVisor</option>
                    <option value="mixed" className="bg-zinc-900">Mixed</option>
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
                    className="w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 font-mono text-[12px] text-zinc-200 focus:border-white/25 focus:outline-none"
                  />
                </div>
              </div>

              <label className="flex items-center justify-between rounded-xl border border-white/10 bg-white/[0.03] p-3.5 cursor-pointer">
                <div className="flex items-center gap-2.5">
                  <Shield className="h-4 w-4 text-zinc-400" />
                  <div>
                    <div className="font-medium text-zinc-200">{t(lang, "strictRoute")}</div>
                    <div className="text-[11px] text-zinc-400">{t(lang, "strictRouteDesc")}</div>
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={draft.strict_route}
                  onChange={(e) => setDraft((p) => ({ ...p, strict_route: e.target.checked }))}
                  className="h-4 w-4"
                  style={{ accentColor: accent }}
                />
              </label>

              <label className="flex items-center justify-between rounded-xl border border-white/10 bg-white/[0.03] p-3.5 cursor-pointer">
                <div>
                  <div className="font-medium text-zinc-200">{t(lang, "autoConnect")}</div>
                  <div className="text-[11px] text-zinc-400">{t(lang, "autoConnectDesc")}</div>
                </div>
                <input
                  type="checkbox"
                  checked={draft.auto_connect}
                  onChange={(e) => setDraft((p) => ({ ...p, auto_connect: e.target.checked }))}
                  className="h-4 w-4"
                  style={{ accentColor: accent }}
                />
              </label>

              {isMobile && (
                <div className="space-y-3 pt-1">
                  <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3.5 space-y-2.5">
                    <label className="flex items-center justify-between cursor-pointer">
                      <div className="pr-3">
                        <div className="font-medium text-zinc-200">{t(lang, "showNotification")}</div>
                        <div className="text-[11px] text-zinc-400">{t(lang, "showNotificationDesc")}</div>
                      </div>
                      <input
                        type="checkbox"
                        checked={draft.show_notification}
                        onChange={(e) =>
                          setDraft((p) => ({ ...p, show_notification: e.target.checked }))
                        }
                        className="h-4 w-4 shrink-0"
                        style={{ accentColor: accent }}
                      />
                    </label>
                    {platform === "android" && (
                      <button
                        onClick={() => invoke("open_notification_settings").catch(() => {})}
                        className="rounded-lg border border-white/15 bg-white/8 px-2.5 py-1 text-[11px] text-zinc-200 hover:bg-white/14 cursor-pointer"
                      >
                        {t(lang, "sysNotifSettings")}
                      </button>
                    )}
                  </div>

                  {platform === "android" && (
                    <div className="flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-3.5">
                      <div className="min-w-0">
                        <div className="font-medium text-zinc-200">{t(lang, "batteryOptTitle")}</div>
                        <div className={`text-[11px] ${batteryIgnored ? "text-emerald-400" : "text-amber-300"}`}>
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
                          className="shrink-0 rounded-lg px-3 py-1.5 text-[11px] font-semibold text-zinc-950 cursor-pointer"
                          style={{ backgroundColor: accent }}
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
                  <label className="flex items-center justify-between rounded-xl border border-white/10 bg-white/[0.03] p-3.5 cursor-pointer">
                    <div>
                      <div className="font-medium text-zinc-200">{t(lang, "autostart")}</div>
                      <div className="text-[11px] text-zinc-400">{t(lang, "autostartDesc")}</div>
                    </div>
                    <input
                      type="checkbox"
                      checked={draft.autostart}
                      onChange={(e) => setDraft((p) => ({ ...p, autostart: e.target.checked }))}
                      className="h-4 w-4"
                      style={{ accentColor: accent }}
                    />
                  </label>

                  <label className="flex items-center justify-between rounded-xl border border-white/10 bg-white/[0.03] p-3.5 cursor-pointer">
                    <div>
                      <div className="font-medium text-zinc-200">{t(lang, "startMinimized")}</div>
                      <div className="text-[11px] text-zinc-400">{t(lang, "startMinimizedDesc")}</div>
                    </div>
                    <input
                      type="checkbox"
                      checked={draft.start_minimized}
                      onChange={(e) => setDraft((p) => ({ ...p, start_minimized: e.target.checked }))}
                      className="h-4 w-4"
                      style={{ accentColor: accent }}
                    />
                  </label>
                </>
              )}
            </div>
          )}

          {/* TAB: ROUTING */}
          {tab === "routing" && (
            <div className="space-y-3">
              <label className="flex items-center justify-between rounded-xl border border-white/10 bg-white/[0.03] p-3.5 cursor-pointer">
                <div>
                  <div className="font-medium text-zinc-200">{t(lang, "bypassLan")}</div>
                  <div className="text-[11px] text-zinc-400">{t(lang, "bypassLanDesc")}</div>
                </div>
                <input
                  type="checkbox"
                  checked={draft.bypass_lan}
                  onChange={(e) => setDraft((p) => ({ ...p, bypass_lan: e.target.checked }))}
                  className="h-4 w-4"
                  style={{ accentColor: accent }}
                />
              </label>

              <label className="flex items-center justify-between rounded-xl border border-white/10 bg-white/[0.03] p-3.5 cursor-pointer">
                <div>
                  <div className="font-medium text-zinc-200">{t(lang, "bypassRu")}</div>
                  <div className="text-[11px] text-zinc-400">{t(lang, "bypassRuDesc")}</div>
                </div>
                <input
                  type="checkbox"
                  checked={draft.bypass_ru}
                  onChange={(e) => setDraft((p) => ({ ...p, bypass_ru: e.target.checked }))}
                  className="h-4 w-4"
                  style={{ accentColor: accent }}
                />
              </label>

              <label className="flex items-center justify-between rounded-xl border border-white/10 bg-white/[0.03] p-3.5 cursor-pointer">
                <div>
                  <div className="font-medium text-zinc-200">{t(lang, "adblock")}</div>
                  <div className="text-[11px] text-zinc-400">{t(lang, "adblockDesc")}</div>
                </div>
                <input
                  type="checkbox"
                  checked={draft.adblock}
                  onChange={(e) => setDraft((p) => ({ ...p, adblock: e.target.checked }))}
                  className="h-4 w-4"
                  style={{ accentColor: accent }}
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
                  className="w-full rounded-xl border border-white/10 bg-black/30 p-2.5 font-mono text-[11px] text-zinc-200 placeholder:text-zinc-500 focus:border-white/25 focus:outline-none"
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
                  className="w-full rounded-xl border border-white/10 bg-black/30 p-2.5 font-mono text-[11px] text-zinc-200 placeholder:text-zinc-500 focus:border-white/25 focus:outline-none"
                />
              </div>
            </div>
          )}

          {/* TAB: APPS */}
          {tab === "apps" && (
            <>
              {!isMobile && mode !== "tun" && (
                <div className="rounded-xl border border-amber-500/25 bg-amber-500/10 px-3.5 py-2.5 text-[11px] text-amber-200">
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
                      className={`rounded-xl border p-3 text-left transition cursor-pointer ${
                        draft.app_split_mode === opt.id
                          ? "bg-white/10 text-white"
                          : "border-white/10 bg-white/[0.03] text-zinc-400 hover:bg-white/[0.06]"
                      }`}
                      style={
                        draft.app_split_mode === opt.id
                          ? { borderColor: hexToRgba(accent, 0.6) }
                          : undefined
                      }
                    >
                      <div className="font-semibold">{opt.label}</div>
                      <div className="mt-0.5 text-[11px] text-zinc-400">{opt.desc}</div>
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
                        placeholder={isMobile ? t(lang, "packagePlaceholderAndroid") : t(lang, "processPlaceholder")}
                        className="flex-1 rounded-lg border border-white/10 bg-black/30 px-3 py-1.5 text-[12px] text-zinc-200 placeholder:text-zinc-500 focus:border-white/25 focus:outline-none"
                      />
                      <button
                        onClick={handleAddManualApp}
                        className="flex items-center gap-1 rounded-lg px-3 py-1.5 text-[12px] font-semibold text-zinc-950 cursor-pointer"
                        style={{ backgroundColor: accent }}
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
                            className="inline-flex items-center gap-1.5 rounded-lg border border-white/12 bg-white/8 px-2.5 py-1 font-mono text-[11px] text-zinc-200"
                          >
                            {app}
                            <button onClick={() => toggleApp(app)} className="text-zinc-400 hover:text-white cursor-pointer">
                              <X className="h-3 w-3" />
                            </button>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-zinc-200">
                        {isMobile ? t(lang, "installedAppsAndroid") : t(lang, "runningProcesses")}
                      </span>
                      <button
                        onClick={handleLoadRunningApps}
                        disabled={loadingApps}
                        className="flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/8 px-2.5 py-1 text-[11px] text-zinc-100 hover:bg-white/14 cursor-pointer"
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
                          className="mt-2.5 w-full rounded-lg border border-white/10 bg-black/30 px-2.5 py-1.5 text-[12px] text-zinc-200 placeholder:text-zinc-500 focus:border-white/25 focus:outline-none"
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
                                className={`flex items-center justify-between rounded-lg border px-2.5 py-1.5 text-left font-mono text-[11px] transition cursor-pointer ${
                                  checked
                                    ? "bg-white/12 text-white"
                                    : "border-white/8 bg-black/25 text-zinc-400 hover:text-zinc-200"
                                }`}
                                style={checked ? { borderColor: hexToRgba(accent, 0.5) } : undefined}
                              >
                                <span className="truncate">{exe}</span>
                                {checked && <Check className="h-3 w-3 shrink-0" style={{ color: accent }} />}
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

          {/* TAB: BACKUP */}
          {tab === "backup" && (
            <div className="space-y-4">
              <div className="rounded-xl border border-white/10 bg-white/[0.03] p-4">
                <div className="font-semibold text-white">{t(lang, "backupTitle")}</div>
                <p className="mt-1 text-[11px] text-zinc-400">{t(lang, "backupDesc")}</p>
                <div className="mt-4 flex flex-wrap gap-2.5">
                  <button
                    onClick={handleExportProfile}
                    className="flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-[12px] font-semibold text-zinc-950 cursor-pointer"
                    style={{ backgroundColor: accent }}
                  >
                    <Download className="h-3.5 w-3.5" />
                    {t(lang, "exportProfile")}
                  </button>

                  <label className="flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/8 px-3.5 py-2 text-[12px] font-medium text-zinc-100 hover:bg-white/14 cursor-pointer">
                    <Upload className="h-3.5 w-3.5" />
                    {t(lang, "importProfile")}
                    <input type="file" accept=".json,application/json" onChange={handleImportProfile} className="hidden" />
                  </label>
                </div>
                {backupMsg && <div className="mt-3 text-[11px]" style={{ color: accent }}>{backupMsg}</div>}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 border-t border-white/10 bg-black/25 px-5 py-3">
          <button
            onClick={onClose}
            className="rounded-xl border border-white/15 bg-white/5 px-3.5 py-1.5 text-[12px] font-medium text-zinc-200 hover:bg-white/10 cursor-pointer"
          >
            {t(lang, "cancel")}
          </button>
          <button
            onClick={handleSave}
            disabled={saving}
            className="flex items-center gap-1.5 rounded-xl px-4 py-1.5 text-[12px] font-semibold text-zinc-950 disabled:opacity-50 cursor-pointer"
            style={{ backgroundColor: accent }}
          >
            {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {t(lang, "save")}
          </button>
        </div>
      </div>
    </div>
  );
}
