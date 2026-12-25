mod clash_api;
mod config_gen;
mod models;
mod parser;
mod sysproxy;

use crate::models::{
    AppSettings, ConnectionStatus, ConnectionsSnapshot, DeepLinkPayload, IpInfo, PersistedStore,
    PingResult, ProxyMode, ServerNodeDto, SubscriptionInfo,
};
use rand::distributions::Alphanumeric;
use rand::Rng;
use std::net::TcpListener;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};
#[cfg(not(any(target_os = "android", target_os = "ios")))]
use tauri::menu::{Menu, MenuBuilder, MenuItem, SubmenuBuilder};
#[cfg(not(any(target_os = "android", target_os = "ios")))]
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
#[cfg(not(any(target_os = "android", target_os = "ios")))]
use tauri::{Manager, RunEvent, WindowEvent};
#[cfg(any(target_os = "android", target_os = "ios"))]
use tauri::Manager;
use tauri::{AppHandle, Emitter, State};
use tauri_plugin_deep_link::DeepLinkExt;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
use tauri_plugin_dialog::DialogExt;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
use tauri_plugin_shell::process::{CommandChild, CommandEvent};
#[cfg(not(any(target_os = "android", target_os = "ios")))]
use tauri_plugin_shell::ShellExt;
#[cfg(any(target_os = "android", target_os = "ios"))]
use tauri_plugin_vpn::{StartVpnArgs, VpnPluginExt};

struct RunningCore {
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    child: CommandChild,
    mixed_port: u16,
    clash_port: u16,
    clash_secret: String,
    #[allow(dead_code)]
    mode: ProxyMode,
}

struct AppState {
    store: Mutex<PersistedStore>,
    core: Mutex<Option<RunningCore>>,
    data_dir: PathBuf,
    traffic_gen: Arc<AtomicU64>,
}

impl AppState {
    fn store_path(&self) -> PathBuf {
        self.data_dir.join("nyxtun_store.json")
    }

    fn config_path(&self) -> PathBuf {
        self.data_dir.join("config.json")
    }

    fn save_store(&self, store: &PersistedStore) -> Result<(), String> {
        std::fs::create_dir_all(&self.data_dir)
            .map_err(|e| format!("Failed to create app data dir: {e}"))?;
        let data = serde_json::to_string(store)
            .map_err(|e| format!("Failed to serialize store: {e}"))?;
        std::fs::write(self.store_path(), data)
            .map_err(|e| format!("Failed to write store: {e}"))
    }
}

fn now_unix() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

#[cfg(target_os = "windows")]
#[link(name = "shell32")]
extern "system" {
    fn IsUserAnAdmin() -> i32;
    fn ShellExecuteW(
        hwnd: *mut std::ffi::c_void,
        lpOperation: *const u16,
        lpFile: *const u16,
        lpParameters: *const u16,
        lpDirectory: *const u16,
        nShowCmd: i32,
    ) -> isize;
}

fn is_admin() -> bool {
    #[cfg(target_os = "windows")]
    unsafe {
        IsUserAnAdmin() != 0
    }
    #[cfg(not(target_os = "windows"))]
    {
        true
    }
}

#[allow(dead_code)]
fn strip_ansi(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut chars = s.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\x1b' {
            if chars.peek() == Some(&'[') {
                chars.next();
                for nc in chars.by_ref() {
                    if nc.is_ascii_alphabetic() {
                        break;
                    }
                }
            }
        } else {
            out.push(c);
        }
    }
    out
}

fn nodes_to_dtos(store: &PersistedStore) -> Vec<ServerNodeDto> {
    store
        .nodes
        .iter()
        .map(|n| {
            let mut dto = ServerNodeDto::from(n);
            dto.is_favorite = store.favorite_node_ids.iter().any(|id| id == &n.id);
            dto
        })
        .collect()
}

fn find_free_port() -> Result<u16, String> {
    let listener = TcpListener::bind("127.0.0.1:0")
        .map_err(|e| format!("Failed to bind local port: {e}"))?;
    let port = listener
        .local_addr()
        .map_err(|e| format!("Failed to read local addr: {e}"))?
        .port();
    Ok(port)
}

fn find_preferred_or_free_port(preferred: u16) -> Result<u16, String> {
    if TcpListener::bind(("127.0.0.1", preferred)).is_ok() {
        Ok(preferred)
    } else {
        find_free_port()
    }
}

fn generate_secret() -> String {
    rand::thread_rng()
        .sample_iter(&Alphanumeric)
        .take(32)
        .map(char::from)
        .collect()
}

fn push_recent_node(store: &mut PersistedStore, node_id: &str) {
    store.recent_node_ids.retain(|id| id != node_id);
    store.recent_node_ids.insert(0, node_id.to_string());
    store.recent_node_ids.truncate(5);
}

fn deduplicate_all_node_tags(nodes: &mut [crate::models::ServerNode]) {
    let mut seen: std::collections::HashMap<String, usize> = std::collections::HashMap::new();
    for node in nodes.iter_mut() {
        let base = if node.name.trim().is_empty() {
            node.tag.clone()
        } else {
            let clean: String = node
                .name
                .chars()
                .filter(|c| !c.is_control())
                .take(48)
                .collect();
            let t = clean.trim().to_string();
            if t.is_empty() {
                node.tag.clone()
            } else {
                t
            }
        };
        let count = seen.entry(base.clone()).or_insert(0);
        *count += 1;
        let unique_tag = if *count == 1 {
            base
        } else {
            format!("{base} #{}", *count)
        };
        if node.tag != unique_tag {
            node.tag = unique_tag.clone();
        }
        if let Some(obj) = node.outbound.as_object_mut() {
            obj.insert("tag".to_string(), serde_json::Value::String(unique_tag));
        }
    }
}

fn cleanup_orphaned_singbox() -> bool {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let mut killed_any = false;
        for img in [
            "sing-box.exe",
            "sing-box-x86_64-pc-windows-msvc.exe",
            "sing-box-x86_64-pc-windows-gnullvm.exe",
        ] {
            if let Ok(out) = std::process::Command::new("taskkill")
                .args(["/F", "/IM", img, "/T"])
                .creation_flags(CREATE_NO_WINDOW)
                .output()
            {
                if out.status.success() {
                    killed_any = true;
                }
            }
        }
        killed_any
    }
    #[cfg(not(target_os = "windows"))]
    {
        false
    }
}

fn stop_core_sync(app: Option<&AppHandle>, state: &AppState) {
    state.traffic_gen.fetch_add(1, Ordering::SeqCst);
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let _ = app;
        let was_system_proxy = {
            let mut core_guard = state.core.lock().unwrap();
            if let Some(running) = core_guard.take() {
                let mode = running.mode;
                let _ = running.child.kill();
                mode == ProxyMode::SystemProxy
            } else {
                false
            }
        };
        cleanup_orphaned_singbox();
        if was_system_proxy {
            let _ = sysproxy::set_system_proxy(false, "127.0.0.1", 10808);
        }
    }
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let mut core_guard = state.core.lock().unwrap();
        let _ = core_guard.take();
        if let Some(a) = app {
            let _ = a.vpn().stop_vpn();
        }
    }
}

fn sync_mobile_vpn_state(app: &AppHandle, state: &Arc<AppState>) {
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        if let Ok(vpn_state) = app.vpn().get_vpn_state() {
            if vpn_state.running {
                let clash_port = vpn_state.clash_port.unwrap_or(0);
                let clash_secret = vpn_state.clash_secret.unwrap_or_default();
                let mixed_port = vpn_state.mixed_port.unwrap_or(10808);

                let should_spawn_traffic = {
                    let store = state.store.lock().unwrap();
                    let mut core_guard = state.core.lock().unwrap();
                    let need_set = match core_guard.as_ref() {
                        Some(existing) => existing.clash_port != clash_port && clash_port > 0,
                        None => true,
                    };
                    if need_set {
                        *core_guard = Some(RunningCore {
                            mixed_port,
                            clash_port,
                            clash_secret: clash_secret.clone(),
                            mode: store.mode,
                        });
                        clash_port > 0
                    } else {
                        false
                    }
                };

                if should_spawn_traffic {
                    let gen_val = state.traffic_gen.fetch_add(1, Ordering::SeqCst) + 1;
                    let app_t = app.clone();
                    let t_gen = state.traffic_gen.clone();
                    tauri::async_runtime::spawn(async move {
                        clash_api::stream_traffic_loop(clash_port, clash_secret, app_t, t_gen, gen_val)
                            .await;
                    });
                }
            } else {
                let had_core = {
                    let mut core_guard = state.core.lock().unwrap();
                    core_guard.take().is_some()
                };
                if had_core {
                    state.traffic_gen.fetch_add(1, Ordering::SeqCst);
                }
            }
        }
    }
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let _ = (app, state);
    }
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn build_tray_menu(app: &AppHandle, state: &AppState) -> tauri::Result<Menu<tauri::Wry>> {
    let (connected, recent_items) = {
        let core_guard = state.core.lock().unwrap();
        let store_guard = state.store.lock().unwrap();
        let is_conn = core_guard.is_some();
        let recents: Vec<(String, String)> = store_guard
            .recent_node_ids
            .iter()
            .filter_map(|rid| {
                store_guard
                    .nodes
                    .iter()
                    .find(|n| &n.id == rid)
                    .map(|n| (n.id.clone(), n.name.clone()))
            })
            .collect();
        (is_conn, recents)
    };

    let status_text = if connected {
        "Status: Connected"
    } else {
        "Status: Disconnected"
    };
    let toggle_text = if connected { "Disconnect" } else { "Connect" };

    let status_item = MenuItem::with_id(app, "tray_status", status_text, false, None::<&str>)?;
    let toggle_item = MenuItem::with_id(app, "tray_toggle", toggle_text, true, None::<&str>)?;
    let show_item = MenuItem::with_id(app, "tray_show", "Open NyxTun", true, None::<&str>)?;
    let quit_item = MenuItem::with_id(app, "tray_quit", "Quit", true, None::<&str>)?;

    let mut builder = MenuBuilder::new(app)
        .item(&status_item)
        .item(&toggle_item)
        .separator();

    if !recent_items.is_empty() {
        let mut sub = SubmenuBuilder::new(app, "Recent Servers");
        for (id, name) in recent_items {
            let item = MenuItem::with_id(app, format!("recent:{id}"), name, true, None::<&str>)?;
            sub = sub.item(&item);
        }
        let submenu = sub.build()?;
        builder = builder.item(&submenu).separator();
    }

    builder.item(&show_item).item(&quit_item).build()
}

fn refresh_tray(app: &AppHandle) {
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    if let Some(tray) = app.tray_by_id("main-tray") {
        let state = app.state::<Arc<AppState>>();
        if let Ok(menu) = build_tray_menu(app, &state) {
            let _ = tray.set_menu(Some(menu));
        }
    }
    #[cfg(any(target_os = "android", target_os = "ios"))]
    let _ = app;
}

fn show_main_window(app: &AppHandle) {
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
    }
    #[cfg(any(target_os = "android", target_os = "ios"))]
    let _ = app;
}

fn parse_deep_link_url(raw: &str) -> Option<DeepLinkPayload> {
    let parsed = url::Url::parse(raw).ok()?;
    if !parsed.scheme().eq_ignore_ascii_case("nyxtun") {
        return None;
    }
    let mut url_param: Option<String> = None;
    let mut key_param: Option<String> = None;
    let mut name_param: Option<String> = None;

    for (k, v) in parsed.query_pairs() {
        match k.as_ref() {
            "url" => url_param = Some(v.into_owned()),
            "key" => key_param = Some(v.into_owned()),
            "name" => name_param = Some(v.into_owned()),
            _ => {}
        }
    }

    if let Some(u) = url_param {
        let decoded = if u.starts_with("http://") || u.starts_with("https://") {
            u
        } else {
            parser::decode_base64_flexible(&u).unwrap_or(u)
        };
        return Some(DeepLinkPayload {
            kind: "url".to_string(),
            value: decoded,
            name: name_param,
        });
    }

    if let Some(k) = key_param {
        let decoded = if k.contains("://") {
            k
        } else {
            parser::decode_base64_flexible(&k).unwrap_or(k)
        };
        return Some(DeepLinkPayload {
            kind: "key".to_string(),
            value: decoded,
            name: name_param,
        });
    }

    None
}

fn handle_deep_links(app: &AppHandle, urls: Vec<String>) {
    for raw in urls {
        if let Some(payload) = parse_deep_link_url(&raw) {
            show_main_window(app);
            let _ = app.emit("deep-link-import", payload);
        }
    }
}

#[derive(serde::Serialize)]
struct InitialStateDto {
    subscriptions: Vec<SubscriptionInfo>,
    nodes: Vec<ServerNodeDto>,
    status: ConnectionStatus,
    settings: AppSettings,
}

fn current_status_locked(store: &PersistedStore, core: &Option<RunningCore>, err: Option<String>) -> ConnectionStatus {
    let active_node_name = store.active_node_id.as_ref().and_then(|id| {
        if let Some(folder_id) = id.strip_prefix("auto:") {
            let fname = store
                .settings
                .folders
                .iter()
                .find(|f| f.id == folder_id)
                .map(|f| f.name.clone())
                .unwrap_or_else(|| folder_id.to_string());
            Some(format!("⚡ Авто · {fname}"))
        } else {
            store.nodes.iter().find(|n| &n.id == id).map(|n| n.name.clone())
        }
    });

    ConnectionStatus {
        connected: core.is_some(),
        mode: store.mode,
        is_admin: is_admin(),
        platform: std::env::consts::OS.to_string(),
        active_node_id: store.active_node_id.clone(),
        active_node_name,
        active_folder_id: store.active_folder_id.clone(),
        resolved_node_name: None,
        clash_port: core.as_ref().map(|c| c.clash_port),
        error: err,
    }
}

async fn resolve_status_with_now(state: &Arc<AppState>, err: Option<String>) -> ConnectionStatus {
    let (mut status, probe_info) = {
        let store = state.store.lock().unwrap();
        let core = state.core.lock().unwrap();
        let st = current_status_locked(&store, &core, err);
        let probe = match (core.as_ref(), store.active_node_id.as_deref()) {
            (Some(c), Some(id)) if id.starts_with("auto:") && c.clash_port > 0 => {
                Some((c.clash_port, c.clash_secret.clone(), id.to_string()))
            }
            _ => None,
        };
        (st, probe)
    };

    if let Some((port, secret, auto_tag)) = probe_info {
        if let Some(leaf_tag) = clash_api::resolve_active_node_tag(port, &secret, &auto_tag).await {
            let display_name = {
                let store = state.store.lock().unwrap();
                store
                    .nodes
                    .iter()
                    .find(|n| n.tag == leaf_tag)
                    .map(|n| n.name.clone())
                    .unwrap_or(leaf_tag)
            };
            status.resolved_node_name = Some(display_name);
        }
    }

    status
}

#[tauri::command]
async fn get_initial_state(app: AppHandle, state: State<'_, Arc<AppState>>) -> Result<InitialStateDto, String> {
    let app_sync = app.clone();
    let state_sync = state.inner().clone();
    let _ = tokio::task::spawn_blocking(move || {
        sync_mobile_vpn_state(&app_sync, &state_sync);
    })
    .await;

    let status = resolve_status_with_now(state.inner(), None).await;
    let store = state.store.lock().unwrap();
    Ok(InitialStateDto {
        subscriptions: store.subscriptions.clone(),
        nodes: nodes_to_dtos(&store),
        status,
        settings: store.settings.clone(),
    })
}

#[tauri::command]
async fn sync_vpn_status(app: AppHandle, state: State<'_, Arc<AppState>>) -> Result<ConnectionStatus, String> {
    let app_sync = app.clone();
    let state_sync = state.inner().clone();
    let _ = tokio::task::spawn_blocking(move || {
        sync_mobile_vpn_state(&app_sync, &state_sync);
    })
    .await;

    Ok(resolve_status_with_now(state.inner(), None).await)
}

#[tauri::command]
async fn save_export_file(default_name: String, content: String, app: AppHandle) -> Result<bool, String> {
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        tokio::task::spawn_blocking(move || app.vpn().save_export_document(default_name, content))
            .await
            .map_err(|e| format!("Export task failed: {e}"))?
    }
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let picked = tokio::task::spawn_blocking(move || {
            app.dialog()
                .file()
                .set_file_name(&default_name)
                .add_filter("JSON", &["json"])
                .blocking_save_file()
        })
        .await
        .map_err(|e| format!("Dialog task failed: {e}"))?;

        let Some(file_path) = picked else {
            return Ok(false);
        };
        let path = file_path
            .into_path()
            .map_err(|e| format!("Invalid file path: {e}"))?;
        std::fs::write(&path, content.as_bytes())
            .map_err(|e| format!("Failed to write file: {e}"))?;
        Ok(true)
    }
}

#[tauri::command]
async fn add_or_update_subscription(
    url: String,
    name: Option<String>,
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
) -> Result<InitialStateDto, String> {
    let clean_url = url.trim().to_string();
    if !clean_url.starts_with("http://") && !clean_url.starts_with("https://") {
        return Err("Subscription URL must start with http:// or https://".to_string());
    }

    let client = reqwest::Client::builder()
        .no_proxy()
        .timeout(std::time::Duration::from_secs(20))
        .user_agent("NyxTun/0.1 (sing-box)")
        .build()
        .map_err(|e| format!("HTTP client error: {e}"))?;

    let resp = client
        .get(&clean_url)
        .send()
        .await
        .map_err(|e| format!("Failed to fetch subscription: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!("Subscription server returned HTTP {}", resp.status()));
    }

    let userinfo_hdr = resp
        .headers()
        .get("subscription-userinfo")
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_string());

    let body = resp
        .text()
        .await
        .map_err(|e| format!("Failed to read subscription body: {e}"))?;

    let userinfo = userinfo_hdr
        .as_deref()
        .map(parser::parse_userinfo_header)
        .unwrap_or_default();

    let sub_id = {
        let store = state.store.lock().unwrap();
        store
            .subscriptions
            .iter()
            .find(|s| s.url == clean_url)
            .map(|s| s.id.clone())
            .unwrap_or_else(|| format!("sub_{}", now_unix()))
    };

    let parsed_nodes = tokio::task::spawn_blocking({
        let sub_id = sub_id.clone();
        move || parser::parse_subscription_nodes(&body, &sub_id)
    })
    .await
    .map_err(|e| format!("Parser task failed: {e}"))?;

    if parsed_nodes.is_empty() {
        return Err("No valid nodes found in subscription".to_string());
    }

    let derived_name = name
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| {
            url::Url::parse(&clean_url)
                .ok()
                .and_then(|u| u.host_str().map(|h| h.to_string()))
                .unwrap_or_else(|| "Subscription".to_string())
        });

    let sub_info = SubscriptionInfo {
        id: sub_id.clone(),
        name: derived_name,
        url: clean_url,
        upload_bytes: userinfo.upload_bytes,
        download_bytes: userinfo.download_bytes,
        total_bytes: userinfo.total_bytes,
        expire_timestamp: userinfo.expire_timestamp,
        updated_at: now_unix(),
        node_count: parsed_nodes.len(),
    };

    let was_connected = {
        let mut store = state.store.lock().unwrap();
        let prev_active_meta = store.active_node_id.as_ref().and_then(|aid| {
            store
                .nodes
                .iter()
                .find(|n| &n.id == aid && n.subscription_id == sub_id)
                .map(|n| (n.name.clone(), n.address.clone(), n.port))
        });

        store.subscriptions.retain(|s| s.id != sub_id);
        store.subscriptions.insert(0, sub_info);
        store.nodes.retain(|n| n.subscription_id != sub_id);
        store.nodes.extend(parsed_nodes);
        deduplicate_all_node_tags(&mut store.nodes);

        if let Some((old_name, old_addr, old_port)) = prev_active_meta {
            let matched = store
                .nodes
                .iter()
                .find(|n| {
                    n.subscription_id == sub_id
                        && n.name == old_name
                        && n.address == old_addr
                        && n.port == old_port
                })
                .or_else(|| {
                    store
                        .nodes
                        .iter()
                        .find(|n| n.subscription_id == sub_id && n.name == old_name)
                })
                .or_else(|| store.nodes.first())
                .map(|n| n.id.clone());
            store.active_node_id = matched;
        } else if store.active_node_id.is_none() {
            if let Some(first) = store.nodes.first() {
                store.active_node_id = Some(first.id.clone());
            }
        }
        state.save_store(&store)?;
        state.core.lock().unwrap().is_some()
    };

    if was_connected {
        let _ = connect_internal(&app, &state).await;
    }

    let dto = {
        let store = state.store.lock().unwrap();
        let core = state.core.lock().unwrap();
        InitialStateDto {
            subscriptions: store.subscriptions.clone(),
            nodes: nodes_to_dtos(&store),
            status: current_status_locked(&store, &core, None),
            settings: store.settings.clone(),
        }
    };

    Ok(dto)
}

#[tauri::command]
async fn import_raw_key(
    raw_key: String,
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
) -> Result<InitialStateDto, String> {
    let sub_id = "manual_imports".to_string();
    let mut new_nodes = parser::parse_subscription_nodes(&raw_key, &sub_id);
    if new_nodes.is_empty() {
        return Err("Could not parse any valid server URI".to_string());
    }

    let was_connected = {
        let mut store = state.store.lock().unwrap();
        let offset = store.nodes.len();
        for (i, n) in new_nodes.iter_mut().enumerate() {
            n.id = format!("manual_{}_{}", now_unix(), offset + i);
        }

        if !store.subscriptions.iter().any(|s| s.id == sub_id) {
            store.subscriptions.push(SubscriptionInfo {
                id: sub_id.clone(),
                name: "Imported Keys".to_string(),
                url: "local://manual".to_string(),
                upload_bytes: None,
                download_bytes: None,
                total_bytes: None,
                expire_timestamp: None,
                updated_at: now_unix(),
                node_count: 0,
            });
        }

        if let Some(first) = new_nodes.first() {
            store.active_node_id = Some(first.id.clone());
        }
        store.nodes.extend(new_nodes);
        deduplicate_all_node_tags(&mut store.nodes);

        let manual_count = store.nodes.iter().filter(|n| n.subscription_id == sub_id).count();
        if let Some(sub) = store.subscriptions.iter_mut().find(|s| s.id == sub_id) {
            sub.node_count = manual_count;
            sub.updated_at = now_unix();
        }

        state.save_store(&store)?;
        state.core.lock().unwrap().is_some()
    };

    if was_connected {
        let _ = connect_internal(&app, &state).await;
    }

    let store = state.store.lock().unwrap();
    let core = state.core.lock().unwrap();
    Ok(InitialStateDto {
        subscriptions: store.subscriptions.clone(),
        nodes: nodes_to_dtos(&store),
        status: current_status_locked(&store, &core, None),
        settings: store.settings.clone(),
    })
}

#[tauri::command]
async fn delete_subscription(
    sub_id: String,
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
) -> Result<InitialStateDto, String> {
    let (was_connected, is_empty) = {
        let mut store = state.store.lock().unwrap();
        store.subscriptions.retain(|s| s.id != sub_id);
        store.nodes.retain(|n| n.subscription_id != sub_id);
        if let Some(active) = &store.active_node_id {
            if !store.nodes.iter().any(|n| &n.id == active) {
                store.active_node_id = store.nodes.first().map(|n| n.id.clone());
            }
        }
        state.save_store(&store)?;
        (state.core.lock().unwrap().is_some(), store.nodes.is_empty())
    };

    if was_connected {
        if is_empty {
            let _ = disconnect_internal(&app, &state);
        } else {
            let _ = connect_internal(&app, &state).await;
        }
    }

    let store = state.store.lock().unwrap();
    let core = state.core.lock().unwrap();
    Ok(InitialStateDto {
        subscriptions: store.subscriptions.clone(),
        nodes: nodes_to_dtos(&store),
        status: current_status_locked(&store, &core, None),
        settings: store.settings.clone(),
    })
}

#[tauri::command]
async fn update_settings(
    settings: AppSettings,
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
) -> Result<InitialStateDto, String> {
    let _ = set_windows_autostart(settings.autostart);
    let (need_restart, notif_update) = {
        let mut store = state.store.lock().unwrap();
        let old = &store.settings;
        let core_changed = old.mixed_port != settings.mixed_port
            || old.remote_dns != settings.remote_dns
            || old.dns_strategy != settings.dns_strategy
            || old.tun_stack != settings.tun_stack
            || old.strict_route != settings.strict_route
            || old.bypass_lan != settings.bypass_lan
            || old.bypass_ru != settings.bypass_ru
            || old.adblock != settings.adblock
            || old.anti_dpi != settings.anti_dpi
            || old.auto_failover != settings.auto_failover
            || old.failover_interval_sec != settings.failover_interval_sec
            || old.auto_exclude_countries != settings.auto_exclude_countries
            || old.folders != settings.folders
            || old.app_split_mode != settings.app_split_mode
            || old.split_apps != settings.split_apps
            || old.direct_domains != settings.direct_domains
            || old.proxy_domains != settings.proxy_domains;
        let notif_changed = old.show_notification != settings.show_notification;
        let silent_notif = !settings.show_notification;
        let active_name = store
            .active_node_id
            .as_ref()
            .and_then(|id| store.nodes.iter().find(|n| &n.id == id))
            .map(|n| n.name.clone())
            .unwrap_or_default();

        store.settings = settings;
        state.save_store(&store)?;
        let is_conn = state.core.lock().unwrap().is_some();
        (
            core_changed && is_conn,
            if !core_changed && notif_changed && is_conn {
                Some((active_name, silent_notif))
            } else {
                None
            },
        )
    };

    if need_restart {
        disconnect_internal(&app, &state)?;
        connect_internal(&app, &state).await?;
    } else if let Some((active_name, silent_notif)) = notif_update {
        #[cfg(target_os = "android")]
        {
            let _ = app.vpn().update_notification(active_name, silent_notif);
        }
        #[cfg(not(target_os = "android"))]
        let _ = (active_name, silent_notif);
    }

    let store = state.store.lock().unwrap();
    let core = state.core.lock().unwrap();
    Ok(InitialStateDto {
        subscriptions: store.subscriptions.clone(),
        nodes: nodes_to_dtos(&store),
        status: current_status_locked(&store, &core, None),
        settings: store.settings.clone(),
    })
}

fn set_windows_autostart(enable: bool) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use winreg::enums::*;
        use winreg::RegKey;
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        let (key, _) = hkcu
            .create_subkey("Software\\Microsoft\\Windows\\CurrentVersion\\Run")
            .map_err(|e| format!("Registry error: {e}"))?;
        if enable {
            let exe = std::env::current_exe().map_err(|e| e.to_string())?;
            let val = format!("\"{}\" --minimized", exe.to_string_lossy());
            key.set_value("NyxTun", &val)
                .map_err(|e| format!("Failed to set autostart: {e}"))?;
        } else {
            let _ = key.delete_value("NyxTun");
        }
        Ok(())
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = enable;
        Ok(())
    }
}

#[tauri::command]
async fn get_connections(state: State<'_, Arc<AppState>>) -> Result<ConnectionsSnapshot, String> {
    let info = {
        let core = state.core.lock().unwrap();
        core.as_ref().map(|c| (c.clash_port, c.clash_secret.clone()))
    };
    let Some((port, secret)) = info else {
        return Ok(ConnectionsSnapshot {
            upload_total: 0,
            download_total: 0,
            connections: Vec::new(),
        });
    };
    clash_api::fetch_connections(port, &secret).await
}

#[tauri::command]
async fn close_connections(state: State<'_, Arc<AppState>>) -> Result<(), String> {
    let info = {
        let core = state.core.lock().unwrap();
        core.as_ref().map(|c| (c.clash_port, c.clash_secret.clone()))
    };
    if let Some((port, secret)) = info {
        clash_api::close_all_connections(port, &secret).await?;
    }
    Ok(())
}

#[tauri::command]
async fn check_external_ip(state: State<'_, Arc<AppState>>) -> Result<IpInfo, String> {
    let mixed_port = {
        let core = state.core.lock().unwrap();
        core.as_ref().map(|c| c.mixed_port)
    };

    let mut builder = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(9))
        .user_agent("NyxTun-IPCheck/0.3");

    if let Some(port) = mixed_port {
        let proxy = reqwest::Proxy::all(format!("http://127.0.0.1:{port}"))
            .map_err(|e| format!("Proxy config error: {e}"))?;
        builder = builder.proxy(proxy);
    } else {
        builder = builder.no_proxy();
    }

    let client = builder.build().map_err(|e| format!("HTTP client error: {e}"))?;

    // 1. Primary HTTPS check (ipwho.is) — cannot be tampered/cached by plaintext ISP proxies
    #[derive(serde::Deserialize)]
    struct IpWhoResp {
        ip: Option<String>,
        country: Option<String>,
        country_code: Option<String>,
        city: Option<String>,
        success: Option<bool>,
    }

    if let Ok(resp) = client
        .get("https://ipwho.is/")
        .header("Cache-Control", "no-cache")
        .send()
        .await
    {
        if resp.status().is_success() {
            if let Ok(data) = resp.json::<IpWhoResp>().await {
                if data.success.unwrap_or(true) {
                    if let Some(ip) = data.ip.filter(|s| !s.is_empty()) {
                        return Ok(IpInfo {
                            ip,
                            country: data.country,
                            country_code: data.country_code,
                            city: data.city,
                        });
                    }
                }
            }
        }
    }

    // 2. Fallback check (ip-api.com)
    let resp = client
        .get("http://ip-api.com/json/?fields=status,country,countryCode,city,query")
        .header("Cache-Control", "no-cache")
        .send()
        .await
        .map_err(|e| format!("IP check failed: {e}"))?;

    #[derive(serde::Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct IpApiResp {
        query: String,
        country: Option<String>,
        country_code: Option<String>,
        city: Option<String>,
    }

    let data: IpApiResp = resp
        .json()
        .await
        .map_err(|e| format!("Invalid IP response: {e}"))?;

    Ok(IpInfo {
        ip: data.query,
        country: data.country,
        country_code: data.country_code,
        city: data.city,
    })
}

#[tauri::command]
fn export_profile(state: State<'_, Arc<AppState>>) -> Result<String, String> {
    let store = state.store.lock().unwrap();
    serde_json::to_string_pretty(&*store).map_err(|e| format!("Export failed: {e}"))
}

#[tauri::command]
async fn import_profile(
    json_str: String,
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
) -> Result<InitialStateDto, String> {
    let mut parsed: PersistedStore =
        serde_json::from_str(&json_str).map_err(|e| format!("Invalid backup JSON: {e}"))?;
    if parsed.settings.folders.is_empty() {
        parsed.settings.folders = crate::models::default_folders();
    }
    deduplicate_all_node_tags(&mut parsed.nodes);
    let _ = set_windows_autostart(parsed.settings.autostart);
    let was_connected = {
        let mut store = state.store.lock().unwrap();
        *store = parsed;
        state.save_store(&store)?;
        state.core.lock().unwrap().is_some()
    };

    if was_connected {
        disconnect_internal(&app, &state)?;
        connect_internal(&app, &state).await?;
    }

    let store = state.store.lock().unwrap();
    let core = state.core.lock().unwrap();
    Ok(InitialStateDto {
        subscriptions: store.subscriptions.clone(),
        nodes: nodes_to_dtos(&store),
        status: current_status_locked(&store, &core, None),
        settings: store.settings.clone(),
    })
}

#[tauri::command]
fn is_battery_optimization_ignored(app: AppHandle) -> bool {
    #[cfg(target_os = "android")]
    {
        app.vpn().is_battery_optimization_ignored().unwrap_or(true)
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        true
    }
}

#[tauri::command]
fn request_battery_optimization(app: AppHandle) -> Result<(), String> {
    #[cfg(target_os = "android")]
    {
        app.vpn().request_battery_optimization()
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Ok(())
    }
}

#[tauri::command]
fn open_notification_settings(app: AppHandle) -> Result<(), String> {
    #[cfg(target_os = "android")]
    {
        app.vpn().open_notification_settings()
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Ok(())
    }
}

#[tauri::command]
fn list_running_apps(app: AppHandle) -> Vec<String> {
    #[cfg(target_os = "windows")]
    {
        let _ = app;
        use std::collections::BTreeSet;
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;

        let output = std::process::Command::new("tasklist")
            .args(["/FO", "CSV", "/NH"])
            .creation_flags(CREATE_NO_WINDOW)
            .output();

        let Ok(out) = output else {
            return Vec::new();
        };
        let text = String::from_utf8_lossy(&out.stdout);
        let ignored = [
            "svchost.exe",
            "csrss.exe",
            "wininit.exe",
            "services.exe",
            "lsass.exe",
            "smss.exe",
            "dwm.exe",
            "conhost.exe",
            "fontdrvhost.exe",
            "tasklist.exe",
            "system",
            "system idle process",
            "registry",
            "memory compression",
            "sing-box.exe",
            "nyxtun.exe",
        ];

        let mut set = BTreeSet::new();
        for line in text.lines() {
            let trimmed = line.trim();
            if let Some(rest) = trimmed.strip_prefix('"') {
                if let Some((name, _)) = rest.split_once('"') {
                    let lower = name.to_ascii_lowercase();
                    if lower.ends_with(".exe") && !ignored.contains(&lower.as_str()) {
                        set.insert(name.to_string());
                    }
                }
            }
        }
        set.into_iter().collect()
    }
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        app.vpn().list_installed_apps().unwrap_or_default()
    }
    #[cfg(not(any(target_os = "windows", target_os = "android", target_os = "ios")))]
    {
        let _ = app;
        Vec::new()
    }
}

#[tauri::command]
fn toggle_favorite(node_id: String, state: State<'_, Arc<AppState>>) -> Result<Vec<String>, String> {
    let mut store = state.store.lock().unwrap();
    if let Some(pos) = store.favorite_node_ids.iter().position(|id| id == &node_id) {
        store.favorite_node_ids.remove(pos);
    } else {
        store.favorite_node_ids.push(node_id);
    }
    state.save_store(&store)?;
    Ok(store.favorite_node_ids.clone())
}

#[tauri::command]
fn relaunch_as_admin(app: AppHandle, state: State<'_, Arc<AppState>>) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::ffi::OsStrExt;
        // Persist TUN mode before relaunching so the elevated instance starts in TUN mode
        {
            let mut store = state.store.lock().unwrap();
            store.mode = ProxyMode::Tun;
            let _ = state.save_store(&store);
        }
        stop_core_sync(Some(&app), &state);

        let exe = std::env::current_exe()
            .map_err(|e| format!("Failed to locate executable: {e}"))?;
        let exe_str = exe.to_string_lossy();

        // Delay ~1s via elevated cmd before starting the new instance so the current
        // instance exits and releases tauri-plugin-single-instance's lock first.
        let cmd_args = format!("/C ping -n 2 127.0.0.1 >nul & start \"\" \"{exe_str}\"");
        let verb: Vec<u16> = std::ffi::OsStr::new("runas")
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();
        let file: Vec<u16> = std::ffi::OsStr::new("cmd.exe")
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();
        let params: Vec<u16> = std::ffi::OsStr::new(&cmd_args)
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();

        let res = unsafe {
            ShellExecuteW(
                std::ptr::null_mut(),
                verb.as_ptr(),
                file.as_ptr(),
                params.as_ptr(),
                std::ptr::null(),
                0, // SW_HIDE
            )
        };
        if res <= 32 {
            // User cancelled UAC or launch failed -> revert mode back to SystemProxy
            let mut store = state.store.lock().unwrap();
            store.mode = ProxyMode::SystemProxy;
            let _ = state.save_store(&store);
            return Err("Перезапуск от имени администратора отменён".to_string());
        }
        app.exit(0);
        Ok(())
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (app, state);
        Ok(())
    }
}

#[derive(serde::Serialize)]
struct UpdateInfo {
    current_version: String,
    latest_version: String,
    release_url: String,
    download_url: String,
}

fn parse_semver_tuple(v: &str) -> (u64, u64, u64) {
    let clean = v.trim().trim_start_matches('v');
    let mut parts = clean.split('.').map(|p| p.parse::<u64>().unwrap_or(0));
    (
        parts.next().unwrap_or(0),
        parts.next().unwrap_or(0),
        parts.next().unwrap_or(0),
    )
}

#[tauri::command]
async fn check_for_updates() -> Result<Option<UpdateInfo>, String> {
    let current = env!("CARGO_PKG_VERSION").to_string();
    let client = reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(std::time::Duration::from_secs(6))
        .user_agent("NyxTun-Updater")
        .build()
        .map_err(|e| e.to_string())?;

    let resp = client
        .get("https://github.com/thevampvs/NyxTun/releases/latest")
        .send()
        .await
        .map_err(|e| e.to_string())?;

    let location = resp
        .headers()
        .get("location")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");

    let tag = location.rsplit('/').next().unwrap_or("").trim();
    if tag.is_empty() || !tag.starts_with('v') {
        return Ok(None);
    }

    let latest_clean = tag.trim_start_matches('v').to_string();
    if parse_semver_tuple(&latest_clean) > parse_semver_tuple(&current) {
        let asset_name = if cfg!(target_os = "android") {
            format!("NyxTun_{latest_clean}_android_arm64.apk")
        } else {
            format!("NyxTun_{latest_clean}_x64-setup.exe")
        };
        let download_url = format!(
            "https://github.com/thevampvs/NyxTun/releases/download/{tag}/{asset_name}"
        );
        Ok(Some(UpdateInfo {
            current_version: current,
            latest_version: latest_clean,
            release_url: format!("https://github.com/thevampvs/NyxTun/releases/tag/{tag}"),
            download_url,
        }))
    } else {
        Ok(None)
    }
}

#[tauri::command]
async fn set_mode(
    mode: ProxyMode,
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
) -> Result<ConnectionStatus, String> {
    let was_connected = {
        let mut store = state.store.lock().unwrap();
        store.mode = mode;
        state.save_store(&store)?;
        state.core.lock().unwrap().is_some()
    };

    if was_connected {
        disconnect_internal(&app, &state)?;
        connect_internal(&app, &state).await
    } else {
        let store = state.store.lock().unwrap();
        let core = state.core.lock().unwrap();
        Ok(current_status_locked(&store, &core, None))
    }
}

fn spawn_failover_watchdog(
    app: AppHandle,
    state: Arc<AppState>,
    clash_port: u16,
    clash_secret: String,
    traffic_gen: Arc<AtomicU64>,
    expected_gen: u64,
    interval_sec: u16,
) {
    let wait_dur = std::time::Duration::from_secs(interval_sec.clamp(15, 120) as u64);
    tauri::async_runtime::spawn(async move {
        let mut fail_count: u32 = 0;
        loop {
            tokio::time::sleep(wait_dur).await;
            if traffic_gen.load(Ordering::Relaxed) != expected_gen {
                break;
            }
            let active_tag_opt = {
                let store = state.store.lock().unwrap();
                let core = state.core.lock().unwrap();
                if core.is_none() {
                    break;
                }
                match store.active_node_id.as_deref() {
                    Some(id) if id.starts_with("auto:") => Some(id.to_string()),
                    Some(id) => store
                        .nodes
                        .iter()
                        .find(|n| n.id == id)
                        .map(|n| n.tag.clone()),
                    None => store.nodes.first().map(|n| n.tag.clone()),
                }
            };
            let Some(active_tag) = active_tag_opt else {
                continue;
            };

            if clash_api::probe_proxy_delay(clash_port, &clash_secret, &active_tag)
                .await
                .is_some()
            {
                fail_count = 0;
                if active_tag.starts_with("auto:") {
                    let st = resolve_status_with_now(&state, None).await;
                    let _ = app.emit("connection-status", &st);
                }
                continue;
            }

            fail_count += 1;
            if fail_count < 2 {
                continue;
            }
            fail_count = 0;

            let candidates: Vec<(String, String)> = {
                let store = state.store.lock().unwrap();
                let excluded: Vec<String> = store
                    .settings
                    .auto_exclude_countries
                    .iter()
                    .map(|c| c.trim().to_ascii_uppercase())
                    .filter(|c| !c.is_empty())
                    .collect();

                let raw_nodes: Vec<&crate::models::ServerNode> =
                    if let Some(folder_id) = store.active_folder_id.as_deref() {
                        if let Some(folder) =
                            store.settings.folders.iter().find(|f| f.id == folder_id)
                        {
                            let list: Vec<&crate::models::ServerNode> = store
                                .nodes
                                .iter()
                                .filter(|n| {
                                    config_gen::node_matches_folder(
                                        folder,
                                        n,
                                        &store.favorite_node_ids,
                                        &store.settings.folders,
                                    )
                                })
                                .collect();
                            if !list.is_empty() {
                                list
                            } else {
                                store.nodes.iter().collect()
                            }
                        } else {
                            store.nodes.iter().collect()
                        }
                    } else {
                        store.nodes.iter().collect()
                    };

                let filtered: Vec<(String, String)> = raw_nodes
                    .iter()
                    .filter(|n| {
                        let c = config_gen::infer_node_country(n);
                        !c.is_some_and(|code| excluded.iter().any(|ex| ex == &code))
                    })
                    .map(|n| (n.id.clone(), n.tag.clone()))
                    .collect();

                if !filtered.is_empty() {
                    filtered
                } else {
                    raw_nodes
                        .into_iter()
                        .map(|n| (n.id.clone(), n.tag.clone()))
                        .collect()
                }
            };

            if candidates.is_empty() {
                continue;
            }

            if let Ok(results) =
                clash_api::ping_batch_clash(clash_port, clash_secret.clone(), candidates).await
            {
                if traffic_gen.load(Ordering::Relaxed) != expected_gen {
                    break;
                }
                if let Some(best) = results
                    .into_iter()
                    .filter(|r| r.latency_ms.is_some())
                    .min_by_key(|r| r.latency_ms.unwrap_or(u32::MAX))
                {
                    if clash_api::switch_proxy(clash_port, &clash_secret, &best.tag)
                        .await
                        .is_ok()
                    {
                        let notif_info = {
                            let mut store = state.store.lock().unwrap();
                            if !store
                                .active_node_id
                                .as_deref()
                                .is_some_and(|id| id.starts_with("auto:"))
                            {
                                store.active_node_id = Some(best.node_id.clone());
                                let _ = state.save_store(&store);
                            }
                            let name = store
                                .nodes
                                .iter()
                                .find(|n| n.id == best.node_id)
                                .map(|n| n.name.clone())
                                .unwrap_or_else(|| best.tag.clone());
                            (name, !store.settings.show_notification)
                        };
                        #[cfg(target_os = "android")]
                        {
                            let _ = app.vpn().update_notification(notif_info.0, notif_info.1);
                        }
                        #[cfg(not(target_os = "android"))]
                        let _ = notif_info;
                        refresh_tray(&app);
                        let store = state.store.lock().unwrap();
                        let core = state.core.lock().unwrap();
                        let status = current_status_locked(&store, &core, None);
                        let _ = app.emit("connection-status", &status);
                    }
                }
            }
        }
    });
}

async fn connect_internal(app: &AppHandle, state: &Arc<AppState>) -> Result<ConnectionStatus, String> {
    // Stop any previous or orphaned sing-box instance cleanly
    stop_core_sync(Some(app), state);
    tokio::time::sleep(std::time::Duration::from_millis(150)).await;

    let (nodes, favorite_node_ids, active_tag, active_label, active_id, mode, settings) = {
        let mut store = state.store.lock().unwrap();
        if store.nodes.is_empty() {
            return Err("Add a subscription or server key before connecting".to_string());
        }
        let active_id = store
            .active_node_id
            .clone()
            .unwrap_or_else(|| store.nodes[0].id.clone());

        let (active_tag, active_label) = if let Some(folder_id) = active_id.strip_prefix("auto:") {
            let folder_opt = store
                .settings
                .folders
                .iter()
                .find(|f| f.id == folder_id && f.enabled);
            if let Some(folder) = folder_opt {
                let members = config_gen::folder_node_tags(
                    folder,
                    &store.nodes,
                    &store.favorite_node_ids,
                    &store.settings.folders,
                );
                if !members.is_empty() {
                    (active_id.clone(), format!("Авто · {}", folder.name))
                } else {
                    let tag = store.nodes[0].tag.clone();
                    let name = store.nodes[0].name.clone();
                    store.active_folder_id = None;
                    (tag, name)
                }
            } else {
                let tag = store.nodes[0].tag.clone();
                let name = store.nodes[0].name.clone();
                store.active_folder_id = None;
                (tag, name)
            }
        } else {
            let (node_id, tag, name) = {
                let node = store
                    .nodes
                    .iter()
                    .find(|n| n.id == active_id)
                    .or_else(|| store.nodes.first())
                    .unwrap();
                (node.id.clone(), node.tag.clone(), node.name.clone())
            };
            push_recent_node(&mut store, &node_id);
            (tag, name)
        };

        store.active_node_id = Some(active_id.clone());
        let _ = state.save_store(&store);
        (
            store.nodes.clone(),
            store.favorite_node_ids.clone(),
            active_tag,
            active_label,
            active_id,
            store.mode,
            store.settings.clone(),
        )
    };

    let mixed_port = find_preferred_or_free_port(settings.mixed_port)?;
    let clash_port = find_free_port()?;
    let clash_secret = generate_secret();

    let cfg = config_gen::generate_singbox_config(
        &nodes,
        &favorite_node_ids,
        Some(&active_tag),
        mode,
        mixed_port,
        clash_port,
        &clash_secret,
        &settings,
    );

    std::fs::create_dir_all(&state.data_dir)
        .map_err(|e| format!("Failed to create app data dir: {e}"))?;
    let cfg_path = state.config_path();
    let cfg_json = serde_json::to_string_pretty(&cfg)
        .map_err(|e| format!("Failed to serialize sing-box config: {e}"))?;
    std::fs::write(&cfg_path, &cfg_json)
        .map_err(|e| format!("Failed to write config.json: {e}"))?;

    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let split_mode_str = match settings.app_split_mode {
            crate::models::AppSplitMode::All => "all",
            crate::models::AppSplitMode::Include => "include",
            crate::models::AppSplitMode::Exclude => "exclude",
        };
        let app_mobile = app.clone();
        let cfg_path_str = cfg_path.to_string_lossy().to_string();
        let split_apps = settings.split_apps.clone();
        let server_name = active_label.clone();
        let silent_notification = !settings.show_notification;
        let clash_secret_mobile = clash_secret.clone();
        tokio::task::spawn_blocking(move || {
            app_mobile.vpn().start_vpn(StartVpnArgs {
                config_path: cfg_path_str,
                config_json: cfg_json,
                mixed_port,
                clash_port,
                clash_secret: clash_secret_mobile,
                split_mode: split_mode_str.to_string(),
                split_apps,
                server_name,
                silent_notification,
            })
        })
        .await
        .map_err(|e| format!("VPN start task failed: {e}"))??;

        let mut core_guard = state.core.lock().unwrap();
        *core_guard = Some(RunningCore {
            mixed_port,
            clash_port,
            clash_secret: clash_secret.clone(),
            mode,
        });
    }

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let sidecar = app
            .shell()
            .sidecar("sing-box")
            .map_err(|e| format!("Failed to locate sing-box sidecar: {e}"))?
            .args(["run", "-c", cfg_path.to_string_lossy().as_ref()]);

        let (mut rx, child) = sidecar
            .spawn()
            .map_err(|e| format!("Failed to launch sing-box: {e}"))?;

        if mode == ProxyMode::SystemProxy {
            if let Err(e) = sysproxy::set_system_proxy(true, "127.0.0.1", mixed_port) {
                let _ = child.kill();
                return Err(e);
            }
        }

        {
            let mut core_guard = state.core.lock().unwrap();
            *core_guard = Some(RunningCore {
                child,
                mixed_port,
                clash_port,
                clash_secret: clash_secret.clone(),
                mode,
            });
        }

        // Monitor startup for immediate fatal errors (e.g. invalid config or missing admin for TUN)
        let mut startup_err: Option<String> = None;
        let deadline = tokio::time::Instant::now() + std::time::Duration::from_millis(450);
        loop {
            let remaining = deadline.saturating_duration_since(tokio::time::Instant::now());
            if remaining.is_zero() {
                break;
            }
            match tokio::time::timeout(remaining, rx.recv()).await {
                Ok(Some(CommandEvent::Stderr(line))) => {
                    let s = strip_ansi(&String::from_utf8_lossy(&line)).trim().to_string();
                    if s.contains("FATAL") || s.contains("ERROR") || s.contains("fatal") {
                        startup_err = Some(s);
                    }
                }
                Ok(Some(CommandEvent::Terminated(payload))) => {
                    let msg = startup_err.unwrap_or_else(|| {
                        format!("sing-box exited unexpectedly (code: {:?})", payload.code)
                    });
                    stop_core_sync(Some(app), state);
                    refresh_tray(app);
                    return Err(msg);
                }
                Ok(Some(_)) => {}
                Ok(None) => {
                    stop_core_sync(Some(app), state);
                    refresh_tray(app);
                    return Err(startup_err.unwrap_or_else(|| "sing-box terminated".to_string()));
                }
                Err(_) => break,
            }
        }

        // Continue watching process in background so unexpected exits clean up proxy & UI
        let app_watch = app.clone();
        let state_watch = state.clone();
        tauri::async_runtime::spawn(async move {
            let mut last_err: Option<String> = None;
            while let Some(ev) = rx.recv().await {
                match ev {
                    CommandEvent::Stderr(line) => {
                        let s = strip_ansi(&String::from_utf8_lossy(&line)).trim().to_string();
                        if s.contains("FATAL") || s.contains("ERROR") {
                            last_err = Some(s);
                        }
                    }
                    CommandEvent::Terminated(_) => {
                        let was_running = state_watch.core.lock().unwrap().is_some();
                        if was_running {
                            stop_core_sync(Some(&app_watch), &state_watch);
                            refresh_tray(&app_watch);
                            let store = state_watch.store.lock().unwrap();
                            let core = state_watch.core.lock().unwrap();
                            let status = current_status_locked(&store, &core, last_err);
                            let _ = app_watch.emit("connection-status", &status);
                        }
                        break;
                    }
                    _ => {}
                }
            }
        });
    }

    let _ = clash_api::switch_proxy(clash_port, &clash_secret, &active_tag).await;

    if active_tag.starts_with("auto:") {
        tokio::time::sleep(std::time::Duration::from_millis(250)).await;
    }

    // Stream live traffic speed from Clash API
    let gen_val = state.traffic_gen.fetch_add(1, Ordering::SeqCst) + 1;
    let app_traffic = app.clone();
    let secret_traffic = clash_secret.clone();
    let t_gen = state.traffic_gen.clone();
    tauri::async_runtime::spawn(async move {
        clash_api::stream_traffic_loop(clash_port, secret_traffic, app_traffic, t_gen, gen_val)
            .await;
    });

    if settings.auto_failover && nodes.len() > 1 {
        spawn_failover_watchdog(
            app.clone(),
            state.clone(),
            clash_port,
            clash_secret.clone(),
            state.traffic_gen.clone(),
            gen_val,
            settings.failover_interval_sec,
        );
    }

    refresh_tray(app);
    let status = resolve_status_with_now(state, None).await;
    #[cfg(target_os = "android")]
    if let Some(ref resolved) = status.resolved_node_name {
        let _ = app
            .vpn()
            .update_notification(format!("{active_label} → {resolved}"), !settings.show_notification);
    }
    let _ = app.emit("connection-status", &status);
    let _ = (active_id, active_label);
    Ok(status)
}

fn disconnect_internal(app: &AppHandle, state: &Arc<AppState>) -> Result<ConnectionStatus, String> {
    stop_core_sync(Some(app), state);
    refresh_tray(app);
    let store = state.store.lock().unwrap();
    let core = state.core.lock().unwrap();
    let status = current_status_locked(&store, &core, None);
    let _ = app.emit("connection-status", &status);
    Ok(status)
}

#[tauri::command]
async fn connect(app: AppHandle, state: State<'_, Arc<AppState>>) -> Result<ConnectionStatus, String> {
    connect_internal(&app, &state).await
}

#[tauri::command]
fn disconnect(app: AppHandle, state: State<'_, Arc<AppState>>) -> Result<ConnectionStatus, String> {
    disconnect_internal(&app, &state)
}

async fn select_node_internal(
    node_id: String,
    app: &AppHandle,
    state: &Arc<AppState>,
) -> Result<ConnectionStatus, String> {
    let (tag, node_name, silent_notif, clash_info) = {
        let mut store = state.store.lock().unwrap();
        let node = store
            .nodes
            .iter()
            .find(|n| n.id == node_id)
            .cloned()
            .ok_or_else(|| "Server node not found".to_string())?;
        store.active_node_id = Some(node.id.clone());
        store.active_folder_id = None;
        push_recent_node(&mut store, &node.id);
        state.save_store(&store)?;

        let core = state.core.lock().unwrap();
        let info = core
            .as_ref()
            .map(|c| (c.clash_port, c.clash_secret.clone()));
        (node.tag, node.name, !store.settings.show_notification, info)
    };

    if let Some((port, secret)) = clash_info {
        clash_api::switch_proxy(port, &secret, &tag).await?;
        #[cfg(target_os = "android")]
        {
            let _ = app.vpn().update_notification(node_name, silent_notif);
        }
        #[cfg(not(target_os = "android"))]
        let _ = (node_name, silent_notif);
    } else {
        let _ = (node_name, silent_notif);
    }

    refresh_tray(app);
    let store = state.store.lock().unwrap();
    let core = state.core.lock().unwrap();
    let status = current_status_locked(&store, &core, None);
    let _ = app.emit("connection-status", &status);
    Ok(status)
}

#[tauri::command]
async fn select_node(
    node_id: String,
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
) -> Result<ConnectionStatus, String> {
    select_node_internal(node_id, &app, &state).await
}

#[tauri::command]
async fn select_auto_folder(
    folder_id: String,
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
) -> Result<ConnectionStatus, String> {
    let auto_tag = format!("auto:{folder_id}");
    let (label, silent_notif, clash_info) = {
        let mut store = state.store.lock().unwrap();
        let folder = store
            .settings
            .folders
            .iter()
            .find(|f| f.id == folder_id && f.enabled)
            .cloned()
            .ok_or_else(|| "Folder not found".to_string())?;
        let members = config_gen::folder_node_tags(
            &folder,
            &store.nodes,
            &store.favorite_node_ids,
            &store.settings.folders,
        );
        if members.is_empty() {
            return Err("No servers in this folder".to_string());
        }
        store.active_node_id = Some(auto_tag.clone());
        store.active_folder_id = Some(folder_id.clone());
        state.save_store(&store)?;
        let core = state.core.lock().unwrap();
        let info = core
            .as_ref()
            .map(|c| (c.clash_port, c.clash_secret.clone()));
        (
            format!("Авто · {}", folder.name),
            !store.settings.show_notification,
            info,
        )
    };

    if let Some((port, secret)) = clash_info {
        if clash_api::switch_proxy(port, &secret, &auto_tag).await.is_err() {
            // If sing-box config didn't have this urltest group yet, reconnect to regenerate it
            return connect_internal(&app, &state).await;
        }
        #[cfg(target_os = "android")]
        {
            let _ = app.vpn().update_notification(label, silent_notif);
        }
        #[cfg(not(target_os = "android"))]
        let _ = (label, silent_notif);
    } else {
        let _ = (label, silent_notif);
    }

    refresh_tray(&app);
    let status = resolve_status_with_now(state.inner(), None).await;
    let _ = app.emit("connection-status", &status);
    Ok(status)
}

#[tauri::command]
async fn toggle_node_in_folder(
    folder_id: String,
    node_id: String,
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
) -> Result<InitialStateDto, String> {
    let was_connected = {
        let mut store = state.store.lock().unwrap();
        let folder = store
            .settings
            .folders
            .iter_mut()
            .find(|f| f.id == folder_id)
            .ok_or_else(|| "Folder not found".to_string())?;
        if let Some(pos) = folder.node_ids.iter().position(|id| id == &node_id) {
            folder.node_ids.remove(pos);
        } else {
            folder.node_ids.push(node_id);
        }
        state.save_store(&store)?;
        state.core.lock().unwrap().is_some()
    };

    if was_connected {
        let _ = connect_internal(&app, &state).await;
    }

    let store = state.store.lock().unwrap();
    let core = state.core.lock().unwrap();
    Ok(InitialStateDto {
        subscriptions: store.subscriptions.clone(),
        nodes: nodes_to_dtos(&store),
        status: current_status_locked(&store, &core, None),
        settings: store.settings.clone(),
    })
}

#[tauri::command]
async fn ping_all(state: State<'_, Arc<AppState>>) -> Result<Vec<PingResult>, String> {
    let (clash_info, nodes) = {
        let core = state.core.lock().unwrap();
        let store = state.store.lock().unwrap();
        let info = core
            .as_ref()
            .map(|c| (c.clash_port, c.clash_secret.clone()));
        (info, store.nodes.clone())
    };

    let results = if let Some((port, secret)) = clash_info {
        let items: Vec<(String, String)> =
            nodes.into_iter().map(|n| (n.id, n.tag)).collect();
        clash_api::ping_batch_clash(port, secret, items).await?
    } else {
        let items: Vec<(String, String, String, u16)> = nodes
            .into_iter()
            .map(|n| (n.id, n.tag, n.address, n.port))
            .collect();
        clash_api::ping_batch_tcp(items).await
    };

    {
        let mut store = state.store.lock().unwrap();
        for r in &results {
            if let Some(n) = store.nodes.iter_mut().find(|n| n.id == r.node_id) {
                n.latency_ms = r.latency_ms;
            }
        }
        let _ = state.save_store(&store);
    }

    Ok(results)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_vpn::init());

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    let builder = builder
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            let urls: Vec<String> = argv
                .into_iter()
                .filter(|a| a.to_ascii_lowercase().starts_with("nyxtun://"))
                .collect();
            if !urls.is_empty() {
                handle_deep_links(app, urls);
            } else {
                show_main_window(app);
            }
        }))
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                let state = window.state::<Arc<AppState>>();
                let is_connected = state.core.lock().unwrap().is_some();
                if is_connected {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        });

    let app = builder
        .setup(|app| {
            let data_dir = app
                .path()
                .app_data_dir()
                .unwrap_or_else(|_| std::env::temp_dir().join("NyxTun"));

            let store_path = data_dir.join("nyxtun_store.json");
            let mut loaded_store: PersistedStore = std::fs::read_to_string(&store_path)
                .ok()
                .and_then(|s| serde_json::from_str(&s).ok())
                .unwrap_or_default();
            if loaded_store.settings.folders.is_empty() {
                loaded_store.settings.folders = crate::models::default_folders();
            }
            deduplicate_all_node_tags(&mut loaded_store.nodes);

            // Clean up any orphaned sing-box process from a previous crash/kill
            cleanup_orphaned_singbox();

            #[allow(unused_variables)]
            let start_minimized = std::env::args().any(|a| a == "--minimized")
                || loaded_store.settings.start_minimized;

            let auto_connect = loaded_store.settings.auto_connect
                && !loaded_store.nodes.is_empty()
                && (loaded_store.mode != ProxyMode::Tun || is_admin());

            let state = Arc::new(AppState {
                store: Mutex::new(loaded_store),
                core: Mutex::new(None),
                data_dir,
                traffic_gen: Arc::new(AtomicU64::new(0)),
            });
            app.manage(state.clone());

            #[cfg(not(any(target_os = "android", target_os = "ios")))]
            {
                if let Some(win) = app.get_webview_window("main") {
                    if let Some(icon) = app.default_window_icon() {
                        let _ = win.set_icon(icon.clone());
                    }
                    if start_minimized {
                        let _ = win.hide();
                    }
                }
            }

            if auto_connect {
                let app_handle = app.handle().clone();
                let state_clone = state.clone();
                tauri::async_runtime::spawn(async move {
                    let _ = connect_internal(&app_handle, &state_clone).await;
                });
            }

            // Tray setup (desktop only)
            #[cfg(not(any(target_os = "android", target_os = "ios")))]
            {
                let menu = build_tray_menu(app.handle(), &state)?;
                let mut tray_builder = TrayIconBuilder::with_id("main-tray")
                    .menu(&menu)
                    .tooltip("NyxTun")
                    .show_menu_on_left_click(false)
                    .on_menu_event(|app, event| {
                        let id = event.id().as_ref().to_string();
                        let state = app.state::<Arc<AppState>>().inner().clone();
                        if id == "tray_toggle" {
                            let is_connected = state.core.lock().unwrap().is_some();
                            let app_handle = app.clone();
                            tauri::async_runtime::spawn(async move {
                                if is_connected {
                                    let _ = disconnect_internal(&app_handle, &state);
                                } else {
                                    let _ = connect_internal(&app_handle, &state).await;
                                }
                            });
                        } else if id == "tray_show" {
                            show_main_window(app);
                        } else if id == "tray_quit" {
                            stop_core_sync(Some(app), &state);
                            app.exit(0);
                        } else if let Some(node_id) = id.strip_prefix("recent:") {
                            let node_id = node_id.to_string();
                            let app_handle = app.clone();
                            tauri::async_runtime::spawn(async move {
                                let is_connected = state.core.lock().unwrap().is_some();
                                if is_connected {
                                    let _ = select_node_internal(node_id, &app_handle, &state).await;
                                } else {
                                    {
                                        let mut s = state.store.lock().unwrap();
                                        s.active_node_id = Some(node_id);
                                        let _ = state.save_store(&s);
                                    }
                                    let _ = connect_internal(&app_handle, &state).await;
                                }
                            });
                        }
                    })
                    .on_tray_icon_event(|tray, event| {
                        if let TrayIconEvent::Click {
                            button: MouseButton::Left,
                            button_state: MouseButtonState::Up,
                            ..
                        } = event
                        {
                            show_main_window(tray.app_handle());
                        }
                    });

                if let Some(icon) = app.default_window_icon() {
                    tray_builder = tray_builder.icon(icon.clone());
                }
                tray_builder.build(app)?;
            }

            // Deep links on startup & runtime (both desktop & mobile)
            {
                #[cfg(not(any(target_os = "android", target_os = "ios")))]
                let _ = app.deep_link().register_all();

                let handle = app.handle().clone();
                if let Ok(Some(urls)) = app.deep_link().get_current() {
                    let raw: Vec<String> = urls.into_iter().map(|u| u.to_string()).collect();
                    handle_deep_links(&handle, raw);
                }
                let handle_ev = app.handle().clone();
                app.deep_link().on_open_url(move |event| {
                    let raw: Vec<String> = event.urls().into_iter().map(|u| u.to_string()).collect();
                    handle_deep_links(&handle_ev, raw);
                });
            }

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_initial_state,
            sync_vpn_status,
            save_export_file,
            add_or_update_subscription,
            import_raw_key,
            delete_subscription,
            toggle_favorite,
            relaunch_as_admin,
            check_for_updates,
            update_settings,
            get_connections,
            close_connections,
            check_external_ip,
            export_profile,
            import_profile,
            list_running_apps,
            is_battery_optimization_ignored,
            request_battery_optimization,
            open_notification_settings,
            set_mode,
            connect,
            disconnect,
            select_node,
            select_auto_folder,
            toggle_node_in_folder,
            ping_all
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    app.run(|app_handle, event| {
        #[cfg(not(any(target_os = "android", target_os = "ios")))]
        if let RunEvent::ExitRequested { .. } | RunEvent::Exit = event {
            let state = app_handle.state::<Arc<AppState>>();
            stop_core_sync(Some(app_handle), &state);
        }
        #[cfg(any(target_os = "android", target_os = "ios"))]
        let _ = (app_handle, event);
    });
}
