use crate::models::{ConnectionItem, ConnectionsSnapshot, PingResult, TrafficStats};
use futures::stream::{self, StreamExt};
use reqwest::Client;
use serde::Deserialize;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tauri::{AppHandle, Emitter};

#[derive(Deserialize)]
struct DelayResponse {
    delay: Option<u32>,
}

fn build_local_client(timeout_ms: u64) -> Result<Client, String> {
    Client::builder()
        .no_proxy()
        .timeout(Duration::from_millis(timeout_ms))
        .build()
        .map_err(|e| format!("HTTP client error: {e}"))
}

pub async fn switch_proxy(port: u16, secret: &str, tag: &str) -> Result<(), String> {
    let client = build_local_client(3000)?;
    let url = format!("http://127.0.0.1:{port}/proxies/proxy");
    let resp = client
        .put(&url)
        .bearer_auth(secret)
        .json(&serde_json::json!({ "name": tag }))
        .send()
        .await
        .map_err(|e| format!("Clash API switch error: {e}"))?;

    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(format!("Clash API returned {status}: {body}"));
    }
    Ok(())
}

fn encode_path_segment(s: &str) -> String {
    let mut out = String::with_capacity(s.len() * 2);
    for b in s.as_bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(*b as char);
            }
            _ => {
                out.push_str(&format!("%{:02X}", b));
            }
        }
    }
    out
}

#[derive(Deserialize)]
struct ProxyInfoResponse {
    now: Option<String>,
}

pub async fn get_proxy_now(port: u16, secret: &str, group_tag: &str) -> Option<String> {
    let client = build_local_client(2000).ok()?;
    let encoded = encode_path_segment(group_tag);
    let url = format!("http://127.0.0.1:{port}/proxies/{encoded}");
    let resp = client.get(&url).bearer_auth(secret).send().await.ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let info: ProxyInfoResponse = resp.json().await.ok()?;
    info.now.map(|s| s.trim().to_string()).filter(|s| !s.is_empty())
}

pub async fn resolve_active_node_tag(port: u16, secret: &str, selected_tag: &str) -> Option<String> {
    let first = get_proxy_now(port, secret, selected_tag).await?;
    if selected_tag == "proxy" && first.starts_with("auto:") {
        get_proxy_now(port, secret, &first).await.or(Some(first))
    } else {
        Some(first)
    }
}

/// Probe a single proxy delay via Clash API, trying Cloudflare 204 first then Google 204.
pub async fn probe_proxy_delay(port: u16, secret: &str, tag: &str) -> Option<u32> {
    let client = build_local_client(4500).ok()?;
    let encoded_tag = encode_path_segment(tag);
    for probe_url in [
        "http://cp.cloudflare.com/generate_204",
        "http://www.gstatic.com/generate_204",
    ] {
        let url = format!(
            "http://127.0.0.1:{port}/proxies/{encoded_tag}/delay?timeout=3500&url={probe_url}"
        );
        if let Ok(resp) = client.get(&url).bearer_auth(secret).send().await {
            if resp.status().is_success() {
                if let Some(delay) = resp.json::<DelayResponse>().await.ok().and_then(|d| d.delay) {
                    if delay > 0 {
                        return Some(delay);
                    }
                }
            }
        }
    }
    None
}

/// Batch ping through Clash API with a concurrency pool of at most 10 parallel requests.
pub async fn ping_batch_clash(
    port: u16,
    secret: String,
    items: Vec<(String, String)>, // (node_id, tag)
) -> Result<Vec<PingResult>, String> {
    let client = build_local_client(4500)?;
    let results = stream::iter(items)
        .map(|(node_id, tag)| {
            let client = client.clone();
            let secret = secret.clone();
            async move {
                let encoded_tag = encode_path_segment(&tag);
                let mut latency_ms: Option<u32> = None;
                for probe_url in [
                    "http://cp.cloudflare.com/generate_204",
                    "http://www.gstatic.com/generate_204",
                ] {
                    let url = format!(
                        "http://127.0.0.1:{port}/proxies/{encoded_tag}/delay?timeout=3500&url={probe_url}"
                    );
                    if let Ok(resp) = client.get(&url).bearer_auth(&secret).send().await {
                        if resp.status().is_success() {
                            if let Some(d) = resp
                                .json::<DelayResponse>()
                                .await
                                .ok()
                                .and_then(|d| d.delay)
                            {
                                if d > 0 {
                                    latency_ms = Some(d);
                                    break;
                                }
                            }
                        }
                    }
                }
                PingResult {
                    node_id,
                    tag,
                    latency_ms,
                }
            }
        })
        .buffer_unordered(10)
        .collect::<Vec<_>>()
        .await;

    Ok(results)
}

/// Fast TCP connect fallback when sing-box is not running (pool of 10).
pub async fn ping_batch_tcp(
    items: Vec<(String, String, String, u16)>, // (node_id, tag, address, port)
) -> Vec<PingResult> {
    stream::iter(items)
        .map(|(node_id, tag, address, port)| async move {
            let start = std::time::Instant::now();
            let clean_addr = address.trim_start_matches('[').trim_end_matches(']');
            let res = tokio::time::timeout(
                Duration::from_millis(2000),
                tokio::net::TcpStream::connect((clean_addr, port)),
            )
            .await;
            let latency_ms = match res {
                Ok(Ok(_)) => Some(start.elapsed().as_millis().max(1) as u32),
                _ => None,
            };
            PingResult {
                node_id,
                tag,
                latency_ms,
            }
        })
        .buffer_unordered(10)
        .collect::<Vec<_>>()
        .await
}

#[derive(Deserialize)]
struct TrafficChunk {
    up: u64,
    down: u64,
}

pub async fn stream_traffic_loop(
    port: u16,
    secret: String,
    app: AppHandle,
    traffic_gen: Arc<AtomicU64>,
    expected_gen: u64,
) {
    if traffic_gen.load(Ordering::Relaxed) != expected_gen {
        return;
    }
    let Ok(client) = Client::builder().no_proxy().build() else {
        return;
    };
    let url = format!("http://127.0.0.1:{port}/traffic");
    let Ok(mut resp) = client.get(&url).bearer_auth(&secret).send().await else {
        return;
    };
    if !resp.status().is_success() {
        return;
    }

    let mut total_up: u64 = 0;
    let mut total_down: u64 = 0;
    let mut buf = String::new();

    while let Ok(Some(chunk)) = resp.chunk().await {
        if traffic_gen.load(Ordering::Relaxed) != expected_gen {
            break;
        }
        buf.push_str(&String::from_utf8_lossy(&chunk));
        while let Some(pos) = buf.find('\n') {
            if traffic_gen.load(Ordering::Relaxed) != expected_gen {
                return;
            }
            let line = buf[..pos].trim().to_string();
            buf.drain(..=pos);
            if line.is_empty() {
                continue;
            }
            if let Ok(t) = serde_json::from_str::<TrafficChunk>(&line) {
                total_up = total_up.saturating_add(t.up);
                total_down = total_down.saturating_add(t.down);
                let _ = app.emit(
                    "traffic-stats",
                    TrafficStats {
                        up_bps: t.up,
                        down_bps: t.down,
                        total_up,
                        total_down,
                    },
                );
            }
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawConnectionsResp {
    #[serde(default)]
    upload_total: u64,
    #[serde(default)]
    download_total: u64,
    #[serde(default)]
    connections: Vec<RawConnection>,
}

#[derive(Deserialize)]
struct RawConnection {
    id: String,
    #[serde(default)]
    upload: u64,
    #[serde(default)]
    download: u64,
    #[serde(default)]
    rule: String,
    #[serde(default)]
    chains: Vec<String>,
    metadata: RawConnMetadata,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawConnMetadata {
    #[serde(default)]
    network: String,
    #[serde(default)]
    host: String,
    #[serde(default, rename = "destinationIP")]
    destination_ip: String,
    #[serde(default)]
    destination_port: String,
    #[serde(default)]
    process: String,
    #[serde(default)]
    process_path: String,
}

pub async fn fetch_connections(port: u16, secret: &str) -> Result<ConnectionsSnapshot, String> {
    let client = build_local_client(3000)?;
    let url = format!("http://127.0.0.1:{port}/connections");
    let resp = client
        .get(&url)
        .bearer_auth(secret)
        .send()
        .await
        .map_err(|e| format!("Clash API connections error: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!("Clash API returned {}", resp.status()));
    }

    let raw: RawConnectionsResp = resp
        .json()
        .await
        .map_err(|e| format!("Invalid connections JSON: {e}"))?;

    let connections = raw
        .connections
        .into_iter()
        .take(150)
        .map(|c| {
            let proc_name = if !c.metadata.process.is_empty() {
                c.metadata.process
            } else if !c.metadata.process_path.is_empty() {
                c.metadata
                    .process_path
                    .rsplit(['\\', '/'])
                    .next()
                    .unwrap_or("unknown")
                    .to_string()
            } else {
                "system".to_string()
            };

            let host = if !c.metadata.host.is_empty() {
                format!("{}:{}", c.metadata.host, c.metadata.destination_port)
            } else {
                format!("{}:{}", c.metadata.destination_ip, c.metadata.destination_port)
            };

            let outbound = c
                .chains
                .first()
                .cloned()
                .unwrap_or_else(|| "direct".to_string());

            ConnectionItem {
                id: c.id,
                process: proc_name,
                host,
                network: c.metadata.network,
                rule: c.rule,
                outbound,
                upload: c.upload,
                download: c.download,
            }
        })
        .collect();

    Ok(ConnectionsSnapshot {
        upload_total: raw.upload_total,
        download_total: raw.download_total,
        connections,
    })
}

pub async fn close_all_connections(port: u16, secret: &str) -> Result<(), String> {
    let client = build_local_client(3000)?;
    let url = format!("http://127.0.0.1:{port}/connections");
    client
        .delete(&url)
        .bearer_auth(secret)
        .send()
        .await
        .map_err(|e| format!("Failed to close connections: {e}"))?;
    Ok(())
}
