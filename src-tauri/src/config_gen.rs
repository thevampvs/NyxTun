use crate::models::{AppSettings, AppSplitMode, ProxyMode, ServerNode};
use serde_json::{json, Value};

pub fn generate_singbox_config(
    nodes: &[ServerNode],
    active_tag: Option<&str>,
    mode: ProxyMode,
    mixed_port: u16,
    clash_port: u16,
    clash_secret: &str,
    settings: &AppSettings,
) -> Value {
    let is_mobile = cfg!(any(target_os = "android", target_os = "ios"));

    let mut tags: Vec<String> = nodes.iter().map(|n| n.tag.clone()).collect();
    if tags.is_empty() {
        tags.push("direct".to_string());
    }

    let mut selector = json!({
        "type": "selector",
        "tag": "proxy",
        "outbounds": tags,
    });
    if let Some(def) = active_tag {
        if tags.iter().any(|t| t == def) {
            selector
                .as_object_mut()
                .unwrap()
                .insert("default".to_string(), json!(def));
        }
    }

    let mut outbounds: Vec<Value> = Vec::with_capacity(nodes.len() + 2);
    outbounds.push(selector);
    for node in nodes {
        outbounds.push(node.outbound.clone());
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
    // On mobile, per-app split tunneling is enforced by Android VpnService.Builder
    if !is_mobile && !settings.split_apps.is_empty() {
        match settings.app_split_mode {
            AppSplitMode::Include => {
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
            "servers": [
                {
                    "type": "https",
                    "tag": "dns-remote",
                    "server": dns_server,
                    "server_port": 443,
                    "path": "/dns-query",
                    "domain_resolver": "dns-direct",
                    "detour": "proxy"
                },
                dns_direct
            ],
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
