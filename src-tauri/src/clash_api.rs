use crate::models::PingResult;
use futures::stream::{self, StreamExt};
use reqwest::Client;
use serde::Deserialize;
use std::time::Duration;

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

/// Batch ping through Clash API with a concurrency pool of at most 10 parallel requests.
pub async fn ping_batch_clash(
    port: u16,
    secret: String,
    items: Vec<(String, String)>, // (node_id, tag)
) -> Result<Vec<PingResult>, String> {
    let client = build_local_client(2800)?;
    let results = stream::iter(items)
        .map(|(node_id, tag)| {
            let client = client.clone();
            let secret = secret.clone();
            async move {
                let encoded_tag: String =
                    url::form_urlencoded::byte_serialize(tag.as_bytes()).collect();
                let url = format!(
                    "http://127.0.0.1:{port}/proxies/{encoded_tag}/delay?timeout=2000&url=https://gstatic.com"
                );
                let latency_ms = match client.get(&url).bearer_auth(&secret).send().await {
                    Ok(resp) if resp.status().is_success() => {
                        resp.json::<DelayResponse>().await.ok().and_then(|d| d.delay)
                    }
                    _ => None,
                };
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
            let addr = format!("{address}:{port}");
            let res = tokio::time::timeout(
                Duration::from_millis(2000),
                tokio::net::TcpStream::connect(&addr),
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
