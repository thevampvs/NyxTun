export type ProxyMode = "system_proxy" | "tun";
export type AppSplitMode = "all" | "include" | "exclude";
export type ThemeStylePreset = "liquid_glass" | "frosted" | "cyber" | "minimal";
export type BgEffectType = "aurora" | "waves" | "orbs" | "mesh" | "grid" | "none";
export type FolderIconType = "globe" | "star" | "zap" | "download" | "signal" | "layers" | "folder";

export interface ServerFolder {
  id: string;
  name: string;
  icon: FolderIconType | string;
  enabled: boolean;
  built_in: boolean;
  node_ids: string[];
}

export interface ThemeConfig {
  name: string;
  accent: string;
  bg_color: string;
  surface_color: string;
  bg_image: string;
  bg_blur: number;
  bg_dim: number;
  panel_opacity: number;
  style_preset: ThemeStylePreset | string;
  bg_effect: BgEffectType | string;
  effect_speed: number;
  effect_intensity: number;
  glass_blur: number;
  border_glow: boolean;
  reduce_motion: boolean;
}

export interface AppSettings {
  language: string;
  mixed_port: number;
  remote_dns: string;
  dns_strategy: string;
  tun_stack: string;
  strict_route: boolean;
  bypass_lan: boolean;
  bypass_ru: boolean;
  adblock: boolean;
  auto_connect: boolean;
  autostart: boolean;
  start_minimized: boolean;
  show_notification: boolean;
  auto_failover: boolean;
  failover_interval_sec: number;
  anti_dpi: boolean;
  auto_exclude_countries: string[];
  folders: ServerFolder[];
  app_split_mode: AppSplitMode;
  split_apps: string[];
  direct_domains: string[];
  proxy_domains: string[];
  theme: ThemeConfig;
}

export interface ServerNodeDto {
  id: string;
  tag: string;
  subscription_id: string;
  name: string;
  protocol: string;
  address: string;
  port: number;
  country: string | null;
  latency_ms: number | null;
  is_favorite: boolean;
}

export interface SubscriptionInfo {
  id: string;
  name: string;
  url: string;
  upload_bytes: number | null;
  download_bytes: number | null;
  total_bytes: number | null;
  expire_timestamp: number | null;
  updated_at: number;
  node_count: number;
}

export interface ConnectionStatus {
  connected: boolean;
  mode: ProxyMode;
  is_admin: boolean;
  platform?: string;
  active_node_id: string | null;
  active_node_name: string | null;
  active_folder_id?: string | null;
  resolved_node_name?: string | null;
  clash_port: number | null;
  error: string | null;
}

export interface InitialStateDto {
  subscriptions: SubscriptionInfo[];
  nodes: ServerNodeDto[];
  status: ConnectionStatus;
  settings: AppSettings;
}

export interface PingResult {
  node_id: string;
  tag: string;
  latency_ms: number | null;
}

export interface DeepLinkPayload {
  kind: "url" | "key";
  value: string;
  name: string | null;
}

export interface UpdateInfo {
  current_version: string;
  latest_version: string;
  release_url: string;
  download_url: string;
}

export interface TrafficStats {
  up_bps: number;
  down_bps: number;
  total_up: number;
  total_down: number;
}

export interface ConnectionItem {
  id: string;
  process: string;
  host: string;
  network: string;
  rule: string;
  outbound: string;
  upload: number;
  download: number;
}

export interface ConnectionsSnapshot {
  upload_total: number;
  download_total: number;
  connections: ConnectionItem[];
}

export interface IpInfo {
  ip: string;
  country: string | null;
  country_code: string | null;
  city: string | null;
}
