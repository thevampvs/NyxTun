use crate::models::ServerNode;
use base64::{engine::general_purpose, Engine as _};
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use url::Url;

#[derive(Debug, Default)]
pub struct SubscriptionUserInfo {
    pub upload_bytes: Option<u64>,
    pub download_bytes: Option<u64>,
    pub total_bytes: Option<u64>,
    pub expire_timestamp: Option<u64>,
}

pub fn parse_userinfo_header(header_val: &str) -> SubscriptionUserInfo {
    let mut info = SubscriptionUserInfo::default();
    for part in header_val.split(';') {
        let mut kv = part.trim().splitn(2, '=');
        let k = kv.next().unwrap_or("").trim().to_ascii_lowercase();
        let v = kv.next().unwrap_or("").trim().parse::<u64>().ok();
        match k.as_str() {
            "upload" => info.upload_bytes = v,
            "download" => info.download_bytes = v,
            "total" => info.total_bytes = v,
            "expire" => info.expire_timestamp = v,
            _ => {}
        }
    }
    info
}

pub fn decode_base64_flexible(input: &str) -> Option<String> {
    let cleaned: String = input.chars().filter(|c| !c.is_whitespace()).collect();
    if cleaned.is_empty() {
        return None;
    }
    let bytes = general_purpose::STANDARD
        .decode(&cleaned)
        .or_else(|_| general_purpose::STANDARD_NO_PAD.decode(&cleaned))
        .or_else(|_| general_purpose::URL_SAFE.decode(&cleaned))
        .or_else(|_| general_purpose::URL_SAFE_NO_PAD.decode(&cleaned))
        .ok()?;
    String::from_utf8(bytes).ok()
}

pub fn decode_subscription_body(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.contains("://") {
        return trimmed.to_string();
    }
    if let Some(decoded) = decode_base64_flexible(trimmed) {
        if decoded.contains("://") {
            return decoded;
        }
    }
    trimmed.to_string()
}

pub fn parse_subscription_nodes(raw: &str, subscription_id: &str) -> Vec<ServerNode> {
    let text = decode_subscription_body(raw);
    let mut nodes = Vec::new();
    let mut seen_tags: HashMap<String, usize> = HashMap::new();

    for (idx, line) in text.lines().enumerate() {
        let uri = line.trim();
        if uri.is_empty() || !uri.contains("://") {
            continue;
        }
        if let Some(mut node) = parse_single_uri(uri, subscription_id, idx) {
            // Ensure unique tag for sing-box selector
            let count = seen_tags.entry(node.tag.clone()).or_insert(0);
            *count += 1;
            if *count > 1 {
                node.tag = format!("{} #{}", node.tag, *count);
                if let Some(obj) = node.outbound.as_object_mut() {
                    obj.insert("tag".to_string(), Value::String(node.tag.clone()));
                }
            }
            nodes.push(node);
        }
    }
    nodes
}

pub fn parse_single_uri(uri: &str, subscription_id: &str, idx: usize) -> Option<ServerNode> {
    let lower = uri.to_ascii_lowercase();
    if lower.starts_with("vless://") {
        parse_vless(uri, subscription_id, idx)
    } else if lower.starts_with("trojan://") {
        parse_trojan(uri, subscription_id, idx)
    } else if lower.starts_with("vmess://") {
        parse_vmess(uri, subscription_id, idx)
    } else if lower.starts_with("ss://") {
        parse_ss(uri, subscription_id, idx)
    } else if lower.starts_with("hy2://") || lower.starts_with("hysteria2://") {
        parse_hy2(uri, subscription_id, idx)
    } else {
        None
    }
}

fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(h), Some(l)) = (
                (bytes[i + 1] as char).to_digit(16),
                (bytes[i + 2] as char).to_digit(16),
            ) {
                out.push(((h << 4) | l) as u8);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn decode_fragment(url: &Url, fallback: &str) -> String {
    url.fragment()
        .map(|f| {
            let decoded = percent_decode(f).trim().to_string();
            if decoded.is_empty() {
                fallback.to_string()
            } else {
                decoded
            }
        })
        .unwrap_or_else(|| fallback.to_string())
}

fn clean_host(h: &str) -> String {
    h.trim_start_matches('[').trim_end_matches(']').to_string()
}

fn make_id(sub_id: &str, idx: usize, proto: &str, host: &str, port: u16) -> String {
    format!("{sub_id}_{idx}_{proto}_{host}_{port}")
}

fn make_tag(name: &str, idx: usize) -> String {
    let clean: String = name
        .chars()
        .filter(|c| !c.is_control())
        .take(48)
        .collect();
    if clean.trim().is_empty() {
        format!("node-{idx}")
    } else {
        clean.trim().to_string()
    }
}

fn detect_country(name: &str) -> Option<String> {
    // Extract regional indicator flag emoji if present
    let chars: Vec<char> = name.chars().collect();
    for w in chars.windows(2) {
        if ('\u{1F1E6}'..='\u{1F1FF}').contains(&w[0])
            && ('\u{1F1E6}'..='\u{1F1FF}').contains(&w[1])
        {
            let c1 = ((w[0] as u32 - 0x1F1E6) as u8 + b'A') as char;
            let c2 = ((w[1] as u32 - 0x1F1E6) as u8 + b'A') as char;
            return Some(format!("{c1}{c2}"));
        }
    }
    None
}

fn query_map(url: &Url) -> HashMap<String, String> {
    url.query_pairs()
        .map(|(k, v)| (k.into_owned(), v.into_owned()))
        .collect()
}

fn build_transport(params: &HashMap<String, String>) -> Option<Value> {
    let net = params
        .get("type")
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_else(|| "tcp".to_string());

    match net.as_str() {
        "ws" => {
            let mut obj = Map::new();
            obj.insert("type".into(), json!("ws"));
            if let Some(path) = params.get("path").filter(|s| !s.is_empty()) {
                obj.insert("path".into(), json!(path));
            }
            if let Some(host) = params.get("host").filter(|s| !s.is_empty()) {
                obj.insert("headers".into(), json!({ "Host": host }));
            }
            Some(Value::Object(obj))
        }
        "grpc" => {
            let mut obj = Map::new();
            obj.insert("type".into(), json!("grpc"));
            if let Some(sn) = params
                .get("serviceName")
                .or_else(|| params.get("service_name"))
                .filter(|s| !s.is_empty())
            {
                obj.insert("service_name".into(), json!(sn));
            }
            Some(Value::Object(obj))
        }
        "httpupgrade" => {
            let mut obj = Map::new();
            obj.insert("type".into(), json!("httpupgrade"));
            if let Some(path) = params.get("path").filter(|s| !s.is_empty()) {
                obj.insert("path".into(), json!(path));
            }
            if let Some(host) = params.get("host").filter(|s| !s.is_empty()) {
                obj.insert("host".into(), json!(host));
            }
            Some(Value::Object(obj))
        }
        _ => None,
    }
}

fn build_tls(params: &HashMap<String, String>, server: &str, default_tls: bool) -> Option<Value> {
    let security = params
        .get("security")
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_else(|| if default_tls { "tls".into() } else { "none".into() });

    if security == "none" || security.is_empty() {
        return None;
    }

    let mut tls = Map::new();
    tls.insert("enabled".into(), json!(true));

    let sni = params
        .get("sni")
        .or_else(|| params.get("serverName"))
        .filter(|s| !s.is_empty())
        .map(|s| s.as_str())
        .unwrap_or(server);
    tls.insert("server_name".into(), json!(sni));

    let insecure = params
        .get("allowInsecure")
        .or_else(|| params.get("insecure"))
        .map(|v| v == "1" || v.eq_ignore_ascii_case("true"))
        .unwrap_or(false);
    if insecure {
        tls.insert("insecure".into(), json!(true));
    }

    if let Some(alpn) = params.get("alpn").filter(|s| !s.is_empty()) {
        let list: Vec<&str> = alpn.split(',').map(|s| s.trim()).filter(|s| !s.is_empty()).collect();
        if !list.is_empty() {
            tls.insert("alpn".into(), json!(list));
        }
    }

    if security == "reality" {
        let fp = params
            .get("fp")
            .filter(|s| !s.is_empty())
            .map(|s| s.as_str())
            .unwrap_or("chrome");
        tls.insert(
            "utls".into(),
            json!({ "enabled": true, "fingerprint": fp }),
        );
        let mut reality = Map::new();
        reality.insert("enabled".into(), json!(true));
        if let Some(pbk) = params.get("pbk").filter(|s| !s.is_empty()) {
            reality.insert("public_key".into(), json!(pbk));
        }
        if let Some(sid) = params.get("sid") {
            reality.insert("short_id".into(), json!(sid));
        }
        tls.insert("reality".into(), Value::Object(reality));
    } else if let Some(fp) = params.get("fp").filter(|s| !s.is_empty()) {
        tls.insert(
            "utls".into(),
            json!({ "enabled": true, "fingerprint": fp }),
        );
    }

    Some(Value::Object(tls))
}

fn parse_vless(uri: &str, sub_id: &str, idx: usize) -> Option<ServerNode> {
    let url = Url::parse(uri).ok()?;
    let uuid = percent_decode(url.username());
    let host = clean_host(url.host_str()?);
    let port = url.port().unwrap_or(443);
    if uuid.is_empty() {
        return None;
    }

    let params = query_map(&url);
    let name = decode_fragment(&url, &format!("{host}:{port}"));
    let tag = make_tag(&name, idx);
    let country = detect_country(&name);

    let mut outbound = Map::new();
    outbound.insert("type".into(), json!("vless"));
    outbound.insert("tag".into(), json!(tag));
    outbound.insert("server".into(), json!(host));
    outbound.insert("server_port".into(), json!(port));
    outbound.insert("uuid".into(), json!(uuid));

    if let Some(flow) = params.get("flow").filter(|s| !s.is_empty()) {
        outbound.insert("flow".into(), json!(flow));
    }
    if let Some(tls) = build_tls(&params, &host, false) {
        outbound.insert("tls".into(), tls);
    }
    if let Some(transport) = build_transport(&params) {
        outbound.insert("transport".into(), transport);
    }

    Some(ServerNode {
        id: make_id(sub_id, idx, "vless", &host, port),
        tag,
        subscription_id: sub_id.to_string(),
        name,
        protocol: "vless".to_string(),
        address: host,
        port,
        country,
        latency_ms: None,
        outbound: Value::Object(outbound),
    })
}

fn parse_trojan(uri: &str, sub_id: &str, idx: usize) -> Option<ServerNode> {
    let url = Url::parse(uri).ok()?;
    let password = url.username();
    let host = clean_host(url.host_str()?);
    let port = url.port().unwrap_or(443);
    if password.is_empty() {
        return None;
    }

    let params = query_map(&url);
    let name = decode_fragment(&url, &format!("{host}:{port}"));
    let tag = make_tag(&name, idx);
    let country = detect_country(&name);

    let mut outbound = Map::new();
    outbound.insert("type".into(), json!("trojan"));
    outbound.insert("tag".into(), json!(tag));
    outbound.insert("server".into(), json!(host));
    outbound.insert("server_port".into(), json!(port));
    outbound.insert("password".into(), json!(percent_decode(password)));

    if let Some(tls) = build_tls(&params, &host, true) {
        outbound.insert("tls".into(), tls);
    }
    if let Some(transport) = build_transport(&params) {
        outbound.insert("transport".into(), transport);
    }

    Some(ServerNode {
        id: make_id(sub_id, idx, "trojan", &host, port),
        tag,
        subscription_id: sub_id.to_string(),
        name,
        protocol: "trojan".to_string(),
        address: host,
        port,
        country,
        latency_ms: None,
        outbound: Value::Object(outbound),
    })
}

fn parse_vmess(uri: &str, sub_id: &str, idx: usize) -> Option<ServerNode> {
    let b64 = uri.strip_prefix("vmess://").or_else(|| uri.strip_prefix("VMESS://"))?;
    let json_str = decode_base64_flexible(b64)?;
    let v: Value = serde_json::from_str(&json_str).ok()?;

    let host = clean_host(v.get("add")?.as_str()?);
    let port: u16 = match v.get("port")? {
        Value::Number(n) => n.as_u64()? as u16,
        Value::String(s) => s.parse().ok()?,
        _ => return None,
    };
    let uuid = v.get("id")?.as_str()?.to_string();
    let aid = v
        .get("aid")
        .and_then(|x| x.as_u64().or_else(|| x.as_str().and_then(|s| s.parse().ok())))
        .unwrap_or(0);
    let security = v
        .get("scy")
        .or_else(|| v.get("cipher"))
        .and_then(|s| s.as_str())
        .filter(|s| !s.is_empty())
        .unwrap_or("auto");

    let name = v
        .get("ps")
        .and_then(|s| s.as_str())
        .filter(|s| !s.is_empty())
        .unwrap_or(&host)
        .to_string();
    let tag = make_tag(&name, idx);
    let country = detect_country(&name);

    let mut outbound = Map::new();
    outbound.insert("type".into(), json!("vmess"));
    outbound.insert("tag".into(), json!(tag));
    outbound.insert("server".into(), json!(host));
    outbound.insert("server_port".into(), json!(port));
    outbound.insert("uuid".into(), json!(uuid));
    outbound.insert("security".into(), json!(security));
    outbound.insert("alter_id".into(), json!(aid));

    let tls_enabled = match v.get("tls") {
        Some(Value::String(s)) => s.eq_ignore_ascii_case("tls") || s == "1" || s.eq_ignore_ascii_case("true"),
        Some(Value::Bool(b)) => *b,
        _ => false,
    };
    if tls_enabled {
        let sni = v
            .get("sni")
            .and_then(|s| s.as_str())
            .filter(|s| !s.is_empty())
            .unwrap_or(&host);
        let mut tls_obj = Map::new();
        tls_obj.insert("enabled".into(), json!(true));
        tls_obj.insert("server_name".into(), json!(sni));
        let insecure = v
            .get("allowInsecure")
            .or_else(|| v.get("insecure"))
            .map(|x| x == &json!(1) || x == &json!(true) || x.as_str() == Some("1") || x.as_str() == Some("true"))
            .unwrap_or(false);
        if insecure {
            tls_obj.insert("insecure".into(), json!(true));
        }
        if let Some(fp) = v.get("fp").and_then(|s| s.as_str()).filter(|s| !s.is_empty()) {
            tls_obj.insert("utls".into(), json!({ "enabled": true, "fingerprint": fp }));
        }
        outbound.insert("tls".into(), Value::Object(tls_obj));
    }

    let net = v.get("net").and_then(|s| s.as_str()).unwrap_or("tcp");
    let path = v.get("path").and_then(|s| s.as_str()).unwrap_or("");
    let ws_host = v.get("host").and_then(|s| s.as_str()).unwrap_or("");
    match net {
        "ws" => {
            let mut tr = Map::new();
            tr.insert("type".into(), json!("ws"));
            if !path.is_empty() {
                tr.insert("path".into(), json!(path));
            }
            if !ws_host.is_empty() {
                tr.insert("headers".into(), json!({ "Host": ws_host }));
            }
            outbound.insert("transport".into(), Value::Object(tr));
        }
        "grpc" => {
            let mut tr = Map::new();
            tr.insert("type".into(), json!("grpc"));
            if !path.is_empty() {
                tr.insert("service_name".into(), json!(path));
            }
            outbound.insert("transport".into(), Value::Object(tr));
        }
        "httpupgrade" => {
            let mut tr = Map::new();
            tr.insert("type".into(), json!("httpupgrade"));
            if !path.is_empty() {
                tr.insert("path".into(), json!(path));
            }
            if !ws_host.is_empty() {
                tr.insert("host".into(), json!(ws_host));
            }
            outbound.insert("transport".into(), Value::Object(tr));
        }
        _ => {}
    }

    Some(ServerNode {
        id: make_id(sub_id, idx, "vmess", &host, port),
        tag,
        subscription_id: sub_id.to_string(),
        name,
        protocol: "vmess".to_string(),
        address: host,
        port,
        country,
        latency_ms: None,
        outbound: Value::Object(outbound),
    })
}

fn parse_ss(uri: &str, sub_id: &str, idx: usize) -> Option<ServerNode> {
    let raw = uri.strip_prefix("ss://").or_else(|| uri.strip_prefix("SS://"))?;
    let (main_part, fragment) = match raw.split_once('#') {
        Some((m, f)) => (m, Some(percent_decode(f).trim().to_string())),
        None => (raw, None),
    };

    let main_no_query = main_part.split('?').next().unwrap_or(main_part);

    let (method, password, host, port) = if let Some((userinfo, hostport)) = main_no_query.split_once('@') {
        let (m, p) = if let Some(decoded_ui) = decode_base64_flexible(userinfo) {
            let (m, p) = decoded_ui.split_once(':')?;
            (m.to_string(), p.to_string())
        } else {
            let (m, p) = userinfo.split_once(':')?;
            (percent_decode(m), percent_decode(p))
        };
        let parsed = Url::parse(&format!("http://{hostport}")).ok()?;
        let h = clean_host(parsed.host_str()?);
        let pt = parsed.port()?;
        (m, p, h, pt)
    } else {
        let decoded = decode_base64_flexible(main_no_query)?;
        let (userinfo, hostport) = decoded.split_once('@')?;
        let (m, p) = userinfo.split_once(':')?;
        let parsed = Url::parse(&format!("http://{hostport}")).ok()?;
        let h = clean_host(parsed.host_str()?);
        let pt = parsed.port()?;
        (m.to_string(), p.to_string(), h, pt)
    };

    let name = fragment
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| format!("{host}:{port}"));
    let tag = make_tag(&name, idx);
    let country = detect_country(&name);

    let outbound = json!({
        "type": "shadowsocks",
        "tag": tag,
        "server": host,
        "server_port": port,
        "method": method,
        "password": password
    });

    Some(ServerNode {
        id: make_id(sub_id, idx, "ss", &host, port),
        tag,
        subscription_id: sub_id.to_string(),
        name,
        protocol: "ss".to_string(),
        address: host,
        port,
        country,
        latency_ms: None,
        outbound,
    })
}

fn parse_hy2(uri: &str, sub_id: &str, idx: usize) -> Option<ServerNode> {
    let normalized = if uri.to_ascii_lowercase().starts_with("hy2://") {
        format!("https://{}", &uri[6..])
    } else {
        format!("https://{}", &uri[12..])
    };
    let url = Url::parse(&normalized).ok()?;
    let password = percent_decode(url.username());
    let host = clean_host(url.host_str()?);
    let port = url.port().unwrap_or(443);
    if password.is_empty() {
        return None;
    }

    let params = query_map(&url);
    let name = decode_fragment(&url, &format!("{host}:{port}"));
    let tag = make_tag(&name, idx);
    let country = detect_country(&name);

    let mut outbound = Map::new();
    outbound.insert("type".into(), json!("hysteria2"));
    outbound.insert("tag".into(), json!(tag));
    outbound.insert("server".into(), json!(host));
    outbound.insert("server_port".into(), json!(port));
    outbound.insert("password".into(), json!(password));

    if let Some(tls) = build_tls(&params, &host, true) {
        outbound.insert("tls".into(), tls);
    }

    if let Some(obfs) = params.get("obfs").filter(|s| !s.is_empty() && *s != "none") {
        let mut obfs_obj = Map::new();
        obfs_obj.insert("type".into(), json!(obfs));
        if let Some(pw) = params.get("obfs-password").filter(|s| !s.is_empty()) {
            obfs_obj.insert("password".into(), json!(pw));
        }
        outbound.insert("obfs".into(), Value::Object(obfs_obj));
    }

    if let Some(up) = params.get("upmbps").and_then(|s| s.parse::<u64>().ok()) {
        outbound.insert("up_mbps".into(), json!(up));
    }
    if let Some(down) = params.get("downmbps").and_then(|s| s.parse::<u64>().ok()) {
        outbound.insert("down_mbps".into(), json!(down));
    }

    Some(ServerNode {
        id: make_id(sub_id, idx, "hy2", &host, port),
        tag,
        subscription_id: sub_id.to_string(),
        name,
        protocol: "hy2".to_string(),
        address: host,
        port,
        country,
        latency_ms: None,
        outbound: Value::Object(outbound),
    })
}
