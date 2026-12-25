use crate::models::{AppSettings, AppSplitMode, ProxyMode, ServerFolder, ServerNode};
use serde_json::{json, Value};

const FAST_KEYWORDS: &[&str] = &[
    "fast", "turbo", "gaming", "game", "low", "speed", "10g", "быстр", "игр",
];
const TORRENT_KEYWORDS: &[&str] = &[
    "p2p", "torrent", "торрент", "download", "seed", "bt",
];
const LTE_KEYWORDS: &[&str] = &[
    "lte", "4g", "5g", "mobile", "mob", "white", "белы", "мтс", "mts", "мегафон", "билайн",
    "tele2", "yota", "bypass", "обход", "cdn", "ws", "grpc", "reality",
];

fn matches_keywords(name_lower: &str, keywords: &[&str]) -> bool {
    keywords.iter().any(|kw| name_lower.contains(kw))
}

fn node_matches_special_folder(folder_id: &str, node: &ServerNode, all_folders: &[ServerFolder]) -> bool {
    if let Some(f) = all_folders.iter().find(|f| f.id == folder_id) {
        if f.node_ids.iter().any(|id| id == &node.id) {
            return true;
        }
    }
    let name_lower = node.name.to_ascii_lowercase();
    match folder_id {
        "fast" => {
            node.latency_ms.is_some_and(|ms| ms > 0 && ms < 180)
                || matches_keywords(&name_lower, FAST_KEYWORDS)
        }
        "torrent" => matches_keywords(&name_lower, TORRENT_KEYWORDS),
        "lte" => matches_keywords(&name_lower, LTE_KEYWORDS),
        _ => false,
    }
}

pub fn node_matches_folder(
    folder: &ServerFolder,
    node: &ServerNode,
    favorite_node_ids: &[String],
    all_folders: &[ServerFolder],
) -> bool {
    match folder.id.as_str() {
        "all" => true,
        "favorites" => favorite_node_ids.iter().any(|id| id == &node.id),
        "fast" | "torrent" | "lte" => node_matches_special_folder(&folder.id, node, all_folders),
        "other" => {
            if folder.node_ids.iter().any(|id| id == &node.id) {
                return true;
            }
            !node_matches_special_folder("fast", node, all_folders)
                && !node_matches_special_folder("torrent", node, all_folders)
                && !node_matches_special_folder("lte", node, all_folders)
        }
        _ => folder.node_ids.iter().any(|id| id == &node.id),
    }
}

pub fn infer_node_country(node: &ServerNode) -> Option<String> {
    if let Some(code) = node.country.as_deref() {
        let up = code.trim().to_ascii_uppercase();
        if up.len() == 2 && up.chars().all(|c| c.is_ascii_alphabetic()) {
            return Some(up);
        }
    }
    let name = node.name.to_lowercase();
    let table: &[(&[&str], &str)] = &[
        (&["russia", "россия", "moscow", "москва", "spb", "питер", "санкт", "новосиб", "екб", "казан", "ru-", "[ru]", "(ru)"], "RU"),
        (&["belarus", "беларус", "minsk", "минск"], "BY"),
        (&["kazakh", "казах", "almaty", "алмат", "astana"], "KZ"),
        (&["china", "китай", "beijing", "shanghai"], "CN"),
        (&["iran", "иран"], "IR"),
        (&["turkey", "турц", "istanbul"], "TR"),
        (&["germany", "герман", "frankfurt", "berlin"], "DE"),
        (&["netherlands", "нидерланд", "amsterdam"], "NL"),
        (&["finland", "финлянд", "helsinki"], "FI"),
        (&["sweden", "швец", "stockholm"], "SE"),
        (&["poland", "польш", "warsaw"], "PL"),
        (&["france", "франц", "paris"], "FR"),
        (&["united states", "usa", "new york", "dallas", "miami"], "US"),
        (&["united kingdom", "london", "великобрит"], "GB"),
        (&["singapore", "сингапур"], "SG"),
        (&["japan", "япон", "tokyo"], "JP"),
        (&["hong kong", "гонконг"], "HK"),
        (&["ukraine", "украин", "kyiv"], "UA"),
    ];
    for (kws, code) in table {
        if kws.iter().any(|k| name.contains(k)) {
            return Some((*code).to_string());
        }
    }
    None
}

pub fn folder_node_tags(
    folder: &ServerFolder,
    nodes: &[ServerNode],
    favorite_node_ids: &[String],
    all_folders: &[ServerFolder],
) -> Vec<String> {
    nodes
        .iter()
        .filter(|n| node_matches_folder(folder, n, favorite_node_ids, all_folders))
        .map(|n| n.tag.clone())
        .collect()
}

pub fn folder_node_tags_for_auto(
    folder: &ServerFolder,
    nodes: &[ServerNode],
    favorite_node_ids: &[String],
    all_folders: &[ServerFolder],
    exclude_countries: &[String],
) -> Vec<String> {
    let members: Vec<&ServerNode> = nodes
        .iter()
        .filter(|n| node_matches_folder(folder, n, favorite_node_ids, all_folders))
        .collect();
    if exclude_countries.is_empty() {
        return members.into_iter().map(|n| n.tag.clone()).collect();
    }
    let excluded: Vec<String> = exclude_countries
        .iter()
        .map(|c| c.trim().to_ascii_uppercase())
        .filter(|c| !c.is_empty())
        .collect();
    let filtered: Vec<String> = members
        .iter()
        .filter(|n| {
            let country = infer_node_country(n);
            !country.is_some_and(|c| excluded.iter().any(|ex| ex == &c))
        })
        .map(|n| n.tag.clone())
        .collect();
    if !filtered.is_empty() {
        filtered
    } else {
        members.into_iter().map(|n| n.tag.clone()).collect()
    }
}

pub fn generate_singbox_config(
    nodes: &[ServerNode],
    favorite_node_ids: &[String],
    active_tag: Option<&str>,
    mode: ProxyMode,
    mixed_port: u16,
    clash_port: u16,
    clash_secret: &str,
    settings: &AppSettings,
) -> Value {
    let is_mobile = cfg!(any(target_os = "android", target_os = "ios"));

    // Build per-folder urltest auto-failover groups
    let mut urltest_outbounds: Vec<Value> = Vec::new();
    let mut auto_tags: Vec<String> = Vec::new();
    for folder in &settings.folders {
        if !folder.enabled {
            continue;
        }
        let members = folder_node_tags_for_auto(
            folder,
            nodes,
            favorite_node_ids,
            &settings.folders,
            &settings.auto_exclude_countries,
        );
        if members.is_empty() {
            continue;
        }
        let auto_tag = format!("auto:{}", folder.id);
        auto_tags.push(auto_tag.clone());
        urltest_outbounds.push(json!({
            "type": "urltest",
            "tag": auto_tag,
            "outbounds": members,
            "url": "http://cp.cloudflare.com/generate_204",
            "interval": "2m",
            "tolerance": 50,
            "interrupt_exist_connections": false
        }));
    }

    let mut selector_tags: Vec<String> = Vec::with_capacity(auto_tags.len() + nodes.len() + 1);
    selector_tags.extend(auto_tags.iter().cloned());
    selector_tags.extend(nodes.iter().map(|n| n.tag.clone()));
    if selector_tags.is_empty() {
        selector_tags.push("direct".to_string());
    }

    let mut selector = json!({
        "type": "selector",
        "tag": "proxy",
        "outbounds": selector_tags,
    });
    if let Some(def) = active_tag {
        if selector_tags.iter().any(|t| t == def) {
            selector
                .as_object_mut()
                .unwrap()
                .insert("default".to_string(), json!(def));
        }
    }

    let mut outbounds: Vec<Value> =
        Vec::with_capacity(1 + urltest_outbounds.len() + nodes.len() + 1);
    outbounds.push(selector);
    outbounds.extend(urltest_outbounds);

    for node in nodes {
        let mut outbound = node.outbound.clone();
        if settings.anti_dpi {
            if let Some(obj) = outbound.as_object_mut() {
                let proto = obj
                    .get("type")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_ascii_lowercase();
                if proto != "shadowsocks" && proto != "hysteria2" {
                    obj.insert("tcp_fast_open".to_string(), json!(false));
                    obj.insert("tcp_multi_path".to_string(), json!(false));
                }
                if proto != "shadowsocks" {
                    if let Some(tls_obj) = obj.get_mut("tls").and_then(|v| v.as_object_mut()) {
                        let tls_enabled = tls_obj
                            .get("enabled")
                            .and_then(|v| v.as_bool())
                            .unwrap_or(false);
                        if tls_enabled && !tls_obj.contains_key("utls") {
                            tls_obj.insert(
                                "utls".to_string(),
                                json!({
                                    "enabled": true,
                                    "fingerprint": "chrome"
                                }),
                            );
                        }
                    }
                }
            }
        }
        outbounds.push(outbound);
    }

    outbounds.push(json!({
        "type": "direct",
        "tag": "direct"
    }));

    let mut inbounds = vec![json!({
        "type": "mixed",
        "tag": "mixed-in",
        "listen": "127.0.0.1",
        "listen_port": mixed_port
    })];

    if !is_mobile && mode == ProxyMode::Tun {
        let stack = match settings.tun_stack.as_str() {
            "gvisor" | "mixed" | "system" => settings.tun_stack.as_str(),
            _ => "system",
        };
        inbounds.push(json!({
            "type": "tun",
            "tag": "tun-in",
            "interface_name": "singbox_tun",
            "address": ["172.19.0.1/30"],
            "auto_route": true,
            "strict_route": settings.strict_route,
            "stack": stack
        }));
    }

    let dns_trimmed = settings
        .remote_dns
        .trim()
        .trim_start_matches("https://")
        .trim_start_matches("http://")
        .trim_end_matches("/dns-query")
        .trim_end_matches('/');
    let dns_server = if dns_trimmed.is_empty() {
        "1.1.1.1"
    } else {
        dns_trimmed
    };

    let dns_strategy = match settings.dns_strategy.as_str() {
        "prefer_ipv4" | "ipv4_only" | "prefer_ipv6" | "ipv6_only" => settings.dns_strategy.as_str(),
        _ => "prefer_ipv4",
    };

    let dns_direct = if is_mobile {
        // Android/iOS lack /etc/resolv.conf; use direct UDP bootstrap DNS
        json!({
            "type": "udp",
            "tag": "dns-direct",
            "server": "1.1.1.1",
            "server_port": 53
        })
    } else {
        json!({
            "type": "local",
            "tag": "dns-direct"
        })
    };

    let mut dns_servers = vec![json!({
        "type": "https",
        "tag": "dns-remote",
        "server": dns_server,
        "server_port": 443,
        "path": "/dns-query",
        "domain_resolver": "dns-direct",
        "detour": "proxy"
    })];

    if settings.anti_dpi {
        let fallback_ip = if dns_server == "8.8.8.8" {
            "1.1.1.1"
        } else {
            "8.8.8.8"
        };
        dns_servers.push(json!({
            "type": "https",
            "tag": "dns-fallback",
            "server": fallback_ip,
            "server_port": 443,
            "path": "/dns-query",
            "domain_resolver": "dns-direct",
            "detour": "proxy"
        }));
    }

    dns_servers.push(dns_direct);

    let mut route_rules: Vec<Value> = vec![
        json!({ "action": "sniff" }),
        json!({ "protocol": "dns", "action": "hijack-dns" }),
    ];

    if settings.adblock {
        route_rules.push(json!({
            "domain_suffix": [
                "doubleclick.net",
                "googlesyndication.com",
                "googleadservices.com",
                "adservice.google.com",
                "ads.yahoo.com",
                "adnxs.com",
                "criteo.com",
                "taboola.com",
                "outbrain.com",
                "app-measurement.com",
                "adjust.com",
                "appsflyer.com",
                "mc.yandex.ru",
                "an.yandex.ru",
                "ads.vk.com",
                "adfox.ru"
            ],
            "action": "reject"
        }));
    }

    if settings.bypass_lan {
        route_rules.push(json!({ "ip_is_private": true, "outbound": "direct" }));
    }

    if settings.bypass_ru {
        route_rules.push(json!({
            "domain_suffix": [".ru", ".su", ".xn--p1ai"],
            "outbound": "direct"
        }));
    }

    if !settings.direct_domains.is_empty() {
        route_rules.push(json!({
            "domain_suffix": settings.direct_domains,
            "outbound": "direct"
        }));
    }

    if !settings.proxy_domains.is_empty() {
        route_rules.push(json!({
            "domain_suffix": settings.proxy_domains,
            "outbound": "proxy"
        }));
    }

    let mut final_outbound = "proxy";
    // On desktop, process_name split tunneling only applies in TUN mode (System Proxy has no process info on mixed-in).
    if !is_mobile && mode == ProxyMode::Tun && !settings.split_apps.is_empty() {
        match settings.app_split_mode {
            AppSplitMode::Include => {
                // Always route explicit local proxy inbound (used by Check IP / system proxy) through VPN
                route_rules.push(json!({
                    "inbound": ["mixed-in"],
                    "outbound": "proxy"
                }));
                route_rules.push(json!({
                    "process_name": settings.split_apps,
                    "outbound": "proxy"
                }));
                final_outbound = "direct";
            }
            AppSplitMode::Exclude => {
                route_rules.push(json!({
                    "process_name": settings.split_apps,
                    "outbound": "direct"
                }));
                final_outbound = "proxy";
            }
            AppSplitMode::All => {}
        }
    }

    json!({
        "log": {
            "level": "warn",
            "timestamp": true
        },
        "experimental": {
            "clash_api": {
                "external_controller": format!("127.0.0.1:{clash_port}"),
                "secret": clash_secret
            }
        },
        "dns": {
            "servers": dns_servers,
            "final": "dns-remote",
            "strategy": dns_strategy,
            "independent_cache": true
        },
        "inbounds": inbounds,
        "outbounds": outbounds,
        "route": {
            "rules": route_rules,
            "final": final_outbound,
            "auto_detect_interface": !is_mobile,
            "default_domain_resolver": "dns-direct"
        }
    })
}
