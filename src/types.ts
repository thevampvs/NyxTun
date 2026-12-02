export type ProxyMode = "system_proxy" | "tun";
export type AppSplitMode = "all" | "include" | "exclude";

export interface AppSettings {
  mixed_port: number;
  remote_dns: string;
  dns_strategy: string;
  tun_stack: string;
  strict_route: boolean;
  bypass_lan: boolean;
  bypass_ru: boolean;
  auto_connect: boolean;
  app_split_mode: AppSplitMode;
  split_apps: string[];
  direct_domains: string[];
  proxy_domains: string[];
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
  active_node_id: string | null;
  active_node_name: string | null;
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
