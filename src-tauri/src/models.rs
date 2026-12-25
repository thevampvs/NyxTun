use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ProxyMode {
    SystemProxy,
    Tun,
}

impl Default for ProxyMode {
    fn default() -> Self {
        Self::SystemProxy
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum AppSplitMode {
    All,
    Include,
    Exclude,
}

impl Default for AppSplitMode {
    fn default() -> Self {
        Self::All
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(default)]
pub struct ServerFolder {
    pub id: String,
    pub name: String,
    /// "globe" | "star" | "zap" | "download" | "signal" | "layers" | "folder"
    pub icon: String,
    pub enabled: bool,
    pub built_in: bool,
    pub node_ids: Vec<String>,
}

impl Default for ServerFolder {
    fn default() -> Self {
        Self {
            id: String::new(),
            name: String::new(),
            icon: "folder".to_string(),
            enabled: true,
            built_in: false,
            node_ids: Vec::new(),
        }
    }
}

pub fn default_folders() -> Vec<ServerFolder> {
    vec![
        ServerFolder {
            id: "all".to_string(),
            name: "Все".to_string(),
            icon: "globe".to_string(),
            enabled: true,
            built_in: true,
            node_ids: Vec::new(),
        },
        ServerFolder {
            id: "favorites".to_string(),
            name: "Избранное".to_string(),
            icon: "star".to_string(),
            enabled: true,
            built_in: true,
            node_ids: Vec::new(),
        },
        ServerFolder {
            id: "fast".to_string(),
            name: "Быстрые".to_string(),
            icon: "zap".to_string(),
            enabled: true,
            built_in: true,
            node_ids: Vec::new(),
        },
        ServerFolder {
            id: "torrent".to_string(),
            name: "Торренты".to_string(),
            icon: "download".to_string(),
            enabled: true,
            built_in: true,
            node_ids: Vec::new(),
        },
        ServerFolder {
            id: "lte".to_string(),
            name: "LTE / Обход".to_string(),
            icon: "signal".to_string(),
            enabled: true,
            built_in: true,
            node_ids: Vec::new(),
        },
        ServerFolder {
            id: "other".to_string(),
            name: "Остальные".to_string(),
            icon: "layers".to_string(),
            enabled: true,
            built_in: true,
            node_ids: Vec::new(),
        },
    ]
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct ThemeConfig {
    pub name: String,
    pub accent: String,
    pub bg_color: String,
    pub surface_color: String,
    pub bg_image: String,
    pub bg_blur: u8,
    pub bg_dim: u8,
    pub panel_opacity: u8,
    /// "liquid_glass" | "frosted" | "cyber" | "minimal"
    pub style_preset: String,
    /// "aurora" | "waves" | "orbs" | "mesh" | "grid" | "none"
    pub bg_effect: String,
    pub effect_speed: u8,
    pub effect_intensity: u8,
    pub glass_blur: u8,
    pub border_glow: bool,
    pub reduce_motion: bool,
}

impl Default for ThemeConfig {
    fn default() -> Self {
        Self {
            name: "Liquid Glass".to_string(),
            accent: "#38bdf8".to_string(),
            bg_color: "#060812".to_string(),
            surface_color: "#0d1222".to_string(),
            bg_image: String::new(),
            bg_blur: 10,
            bg_dim: 62,
            panel_opacity: 72,
            style_preset: "liquid_glass".to_string(),
            bg_effect: "aurora".to_string(),
            effect_speed: 50,
            effect_intensity: 65,
            glass_blur: 18,
            border_glow: true,
            reduce_motion: false,
        }
    }
}

fn default_true() -> bool {
    true
}

fn default_failover_interval() -> u16 {
    25
}

fn default_auto_exclude_countries() -> Vec<String> {
    vec!["RU".to_string()]
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct AppSettings {
    pub language: String,
    pub mixed_port: u16,
    pub remote_dns: String,
    pub dns_strategy: String,
    pub tun_stack: String,
    pub strict_route: bool,
    pub bypass_lan: bool,
    pub bypass_ru: bool,
    pub adblock: bool,
    pub auto_connect: bool,
    pub autostart: bool,
    pub start_minimized: bool,
    pub show_notification: bool,
    #[serde(default = "default_true")]
    pub auto_failover: bool,
    #[serde(default = "default_failover_interval")]
    pub failover_interval_sec: u16,
    #[serde(default = "default_true")]
    pub anti_dpi: bool,
    #[serde(default = "default_auto_exclude_countries")]
    pub auto_exclude_countries: Vec<String>,
    #[serde(default = "default_folders")]
    pub folders: Vec<ServerFolder>,
    pub app_split_mode: AppSplitMode,
    pub split_apps: Vec<String>,
    pub direct_domains: Vec<String>,
    pub proxy_domains: Vec<String>,
    pub theme: ThemeConfig,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            language: "ru".to_string(),
            mixed_port: 10808,
            remote_dns: "1.1.1.1".to_string(),
            dns_strategy: "prefer_ipv4".to_string(),
            tun_stack: "system".to_string(),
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
            auto_exclude_countries: default_auto_exclude_countries(),
            folders: default_folders(),
            app_split_mode: AppSplitMode::All,
            split_apps: Vec::new(),
            direct_domains: Vec::new(),
            proxy_domains: Vec::new(),
            theme: ThemeConfig::default(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ServerNode {
    pub id: String,
    pub tag: String,
    pub subscription_id: String,
    pub name: String,
    pub protocol: String,
    pub address: String,
    pub port: u16,
    pub country: Option<String>,
    pub latency_ms: Option<u32>,
    /// Pre-built sing-box outbound JSON. Never logged.
    pub outbound: Value,
}

/// Lightweight node DTO sent to frontend (omits sensitive outbound credentials/keys).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ServerNodeDto {
    pub id: String,
    pub tag: String,
    pub subscription_id: String,
    pub name: String,
    pub protocol: String,
    pub address: String,
    pub port: u16,
    pub country: Option<String>,
    pub latency_ms: Option<u32>,
    pub is_favorite: bool,
}

impl From<&ServerNode> for ServerNodeDto {
    fn from(n: &ServerNode) -> Self {
        Self {
            id: n.id.clone(),
            tag: n.tag.clone(),
            subscription_id: n.subscription_id.clone(),
            name: n.name.clone(),
            protocol: n.protocol.clone(),
            address: n.address.clone(),
            port: n.port,
            country: n.country.clone(),
            latency_ms: n.latency_ms,
            is_favorite: false,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SubscriptionInfo {
    pub id: String,
    pub name: String,
    pub url: String,
    pub upload_bytes: Option<u64>,
    pub download_bytes: Option<u64>,
    pub total_bytes: Option<u64>,
    pub expire_timestamp: Option<u64>,
    pub updated_at: u64,
    pub node_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct PersistedStore {
    pub subscriptions: Vec<SubscriptionInfo>,
    pub nodes: Vec<ServerNode>,
    pub active_node_id: Option<String>,
    #[serde(default)]
    pub active_folder_id: Option<String>,
    pub recent_node_ids: Vec<String>,
    #[serde(default)]
    pub favorite_node_ids: Vec<String>,
    pub mode: ProxyMode,
    #[serde(default)]
    pub settings: AppSettings,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConnectionStatus {
    pub connected: bool,
    pub mode: ProxyMode,
    pub is_admin: bool,
    pub platform: String,
    pub active_node_id: Option<String>,
    pub active_node_name: Option<String>,
    pub active_folder_id: Option<String>,
    pub resolved_node_name: Option<String>,
    pub clash_port: Option<u16>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PingResult {
    pub node_id: String,
    pub tag: String,
    pub latency_ms: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DeepLinkPayload {
    pub kind: String, // "url" | "key"
    pub value: String,
    pub name: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TrafficStats {
    pub up_bps: u64,
    pub down_bps: u64,
    pub total_up: u64,
    pub total_down: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConnectionItem {
    pub id: String,
    pub process: String,
    pub host: String,
    pub network: String,
    pub rule: String,
    pub outbound: String,
    pub upload: u64,
    pub download: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConnectionsSnapshot {
    pub upload_total: u64,
    pub download_total: u64,
    pub connections: Vec<ConnectionItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct IpInfo {
    pub ip: String,
    pub country: Option<String>,
    pub country_code: Option<String>,
    pub city: Option<String>,
}
