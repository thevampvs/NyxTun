import type { ServerFolder, ServerNodeDto, ThemeConfig } from "./types";

export const DEFAULT_FOLDERS: ServerFolder[] = [
  { id: "all", name: "Все", icon: "globe", enabled: true, built_in: true, node_ids: [] },
  { id: "favorites", name: "Избранное", icon: "star", enabled: true, built_in: true, node_ids: [] },
  { id: "fast", name: "Быстрые", icon: "zap", enabled: true, built_in: true, node_ids: [] },
  { id: "torrent", name: "Торренты", icon: "download", enabled: true, built_in: true, node_ids: [] },
  { id: "lte", name: "LTE / Обход", icon: "signal", enabled: true, built_in: true, node_ids: [] },
  { id: "other", name: "Остальные", icon: "layers", enabled: true, built_in: true, node_ids: [] },
];

export const THEME_PRESETS: ThemeConfig[] = [
  {
    name: "Liquid Glass",
    accent: "#38bdf8",
    bg_color: "#060812",
    surface_color: "#0d1222",
    bg_image: "",
    bg_blur: 10,
    bg_dim: 62,
    panel_opacity: 72,
    style_preset: "liquid_glass",
    bg_effect: "aurora",
    effect_speed: 50,
    effect_intensity: 68,
    glass_blur: 20,
    border_glow: true,
    reduce_motion: false,
  },
  {
    name: "Aurora",
    accent: "#10b981",
    bg_color: "#050a0e",
    surface_color: "#0b141a",
    bg_image: "",
    bg_blur: 10,
    bg_dim: 62,
    panel_opacity: 74,
    style_preset: "liquid_glass",
    bg_effect: "waves",
    effect_speed: 48,
    effect_intensity: 65,
    glass_blur: 18,
    border_glow: true,
    reduce_motion: false,
  },
  {
    name: "Cyber Neon",
    accent: "#a855f7",
    bg_color: "#080512",
    surface_color: "#130c24",
    bg_image: "",
    bg_blur: 10,
    bg_dim: 64,
    panel_opacity: 76,
    style_preset: "cyber",
    bg_effect: "mesh",
    effect_speed: 60,
    effect_intensity: 75,
    glass_blur: 16,
    border_glow: true,
    reduce_motion: false,
  },
  {
    name: "Crimson Pulse",
    accent: "#f43f5e",
    bg_color: "#0d0609",
    surface_color: "#180c12",
    bg_image: "",
    bg_blur: 10,
    bg_dim: 64,
    panel_opacity: 75,
    style_preset: "liquid_glass",
    bg_effect: "orbs",
    effect_speed: 45,
    effect_intensity: 65,
    glass_blur: 18,
    border_glow: true,
    reduce_motion: false,
  },
  {
    name: "Solar Amber",
    accent: "#f59e0b",
    bg_color: "#0c0905",
    surface_color: "#17120a",
    bg_image: "",
    bg_blur: 10,
    bg_dim: 62,
    panel_opacity: 78,
    style_preset: "frosted",
    bg_effect: "waves",
    effect_speed: 40,
    effect_intensity: 60,
    glass_blur: 16,
    border_glow: true,
    reduce_motion: false,
  },
  {
    name: "Arctic Frost",
    accent: "#60a5fa",
    bg_color: "#070c16",
    surface_color: "#0f182a",
    bg_image: "",
    bg_blur: 12,
    bg_dim: 58,
    panel_opacity: 68,
    style_preset: "liquid_glass",
    bg_effect: "aurora",
    effect_speed: 42,
    effect_intensity: 72,
    glass_blur: 24,
    border_glow: true,
    reduce_motion: false,
  },
  {
    name: "Sakura Night",
    accent: "#ec4899",
    bg_color: "#0e0710",
    surface_color: "#1a0e1d",
    bg_image: "",
    bg_blur: 10,
    bg_dim: 64,
    panel_opacity: 74,
    style_preset: "frosted",
    bg_effect: "orbs",
    effect_speed: 46,
    effect_intensity: 68,
    glass_blur: 18,
    border_glow: true,
    reduce_motion: false,
  },
  {
    name: "Pure Obsidian",
    accent: "#10b981",
    bg_color: "#09090b",
    surface_color: "#101013",
    bg_image: "",
    bg_blur: 8,
    bg_dim: 65,
    panel_opacity: 94,
    style_preset: "minimal",
    bg_effect: "none",
    effect_speed: 30,
    effect_intensity: 0,
    glass_blur: 8,
    border_glow: false,
    reduce_motion: false,
  },
];

export function hexToRgba(hex: string, alpha: number): string {
  const clean = (hex || "").replace("#", "").trim();
  if (clean.length !== 6) return `rgba(13, 18, 34, ${alpha})`;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) {
    return `rgba(13, 18, 34, ${alpha})`;
  }
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function shiftHueHex(hex: string, deg: number): string {
  const clean = (hex || "").replace("#", "").trim();
  if (clean.length !== 6) return "#818cf8";
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  let h = 0;
  const d = max - min;
  const l = (max + min) / 2;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  if (d !== 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  const nh = (h + deg + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((nh / 60) % 2) - 1));
  const m = l - c / 2;
  let nr = 0;
  let ng = 0;
  let nb = 0;
  if (nh < 60) [nr, ng, nb] = [c, x, 0];
  else if (nh < 120) [nr, ng, nb] = [x, c, 0];
  else if (nh < 180) [nr, ng, nb] = [0, c, x];
  else if (nh < 240) [nr, ng, nb] = [0, x, c];
  else if (nh < 300) [nr, ng, nb] = [x, 0, c];
  else [nr, ng, nb] = [c, 0, x];
  const toHex = (v: number) =>
    Math.round((v + m) * 255)
      .toString(16)
      .padStart(2, "0");
  return `#${toHex(nr)}${toHex(ng)}${toHex(nb)}`;
}

const FAST_KEYWORDS = ["fast", "turbo", "gaming", "game", "low", "speed", "10g", "быстр", "игр"];
const TORRENT_KEYWORDS = ["p2p", "torrent", "торрент", "download", "seed", "bt"];
const LTE_KEYWORDS = [
  "lte", "4g", "5g", "mobile", "mob", "white", "белы", "мтс", "mts",
  "мегафон", "билайн", "tele2", "yota", "bypass", "обход", "cdn", "ws", "grpc", "reality",
];

function nodeMatchesSpecial(folderId: string, node: ServerNodeDto, allFolders: ServerFolder[]): boolean {
  const f = allFolders.find((item) => item.id === folderId);
  if (f && f.node_ids.includes(node.id)) return true;
  const lower = node.name.toLowerCase();
  if (folderId === "fast") {
    return (node.latency_ms != null && node.latency_ms > 0 && node.latency_ms < 180) ||
      FAST_KEYWORDS.some((kw) => lower.includes(kw));
  }
  if (folderId === "torrent") {
    return TORRENT_KEYWORDS.some((kw) => lower.includes(kw));
  }
  if (folderId === "lte") {
    return LTE_KEYWORDS.some((kw) => lower.includes(kw));
  }
  return false;
}

export function folderMatchesNode(
  folder: ServerFolder,
  node: ServerNodeDto,
  allFolders: ServerFolder[]
): boolean {
  switch (folder.id) {
    case "all":
      return true;
    case "favorites":
      return node.is_favorite;
    case "fast":
    case "torrent":
    case "lte":
      return nodeMatchesSpecial(folder.id, node, allFolders);
    case "other":
      if (folder.node_ids.includes(node.id)) return true;
      return (
        !nodeMatchesSpecial("fast", node, allFolders) &&
        !nodeMatchesSpecial("torrent", node, allFolders) &&
        !nodeMatchesSpecial("lte", node, allFolders)
      );
    default:
      return folder.node_ids.includes(node.id);
  }
}
