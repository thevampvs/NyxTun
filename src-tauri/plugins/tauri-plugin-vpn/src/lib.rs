use serde::{Deserialize, Serialize};
use tauri::{
    plugin::{Builder, TauriPlugin},
    AppHandle, Manager, Runtime,
};

#[cfg(any(target_os = "android", target_os = "ios"))]
use tauri::plugin::PluginHandle;

#[cfg(target_os = "android")]
const PLUGIN_IDENTIFIER: &str = "com.nyxtun.plugin.vpn";

#[cfg(target_os = "ios")]
tauri::ios_plugin_binding!(init_plugin_vpn);

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartVpnArgs {
    pub config_path: String,
    pub config_json: String,
    pub mixed_port: u16,
    pub clash_port: u16,
    pub clash_secret: String,
    pub split_mode: String, // "all" | "include" | "exclude"
    pub split_apps: Vec<String>,
    pub server_name: String,
    pub silent_notification: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateNotifArgs {
    pub server_name: String,
    pub silent_notification: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveExportArgs {
    pub file_name: String,
    pub content: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveExportResp {
    #[serde(default)]
    pub saved: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BatteryOptResp {
    pub ignored: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VpnStateResp {
    #[serde(default)]
    pub running: bool,
    #[serde(default)]
    pub error: Option<String>,
    #[serde(default)]
    pub mixed_port: Option<u16>,
    #[serde(default)]
    pub clash_port: Option<u16>,
    #[serde(default)]
    pub clash_secret: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InstalledAppsResp {
    pub apps: Vec<String>,
}

pub struct VpnManager<R: Runtime> {
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    _marker: std::marker::PhantomData<fn() -> R>,
    #[cfg(any(target_os = "android", target_os = "ios"))]
    handle: PluginHandle<R>,
}

impl<R: Runtime> VpnManager<R> {
    pub fn start_vpn(&self, args: StartVpnArgs) -> Result<VpnStateResp, String> {
        #[cfg(any(target_os = "android", target_os = "ios"))]
        {
            self.handle
                .run_mobile_plugin::<VpnStateResp>("startVpn", args)
                .map_err(|e| e.to_string())
        }
        #[cfg(not(any(target_os = "android", target_os = "ios")))]
        {
            let _ = args;
            Err("Mobile VPN plugin is only supported on Android and iOS".to_string())
        }
    }

    pub fn stop_vpn(&self) -> Result<(), String> {
        #[cfg(any(target_os = "android", target_os = "ios"))]
        {
            let _: serde_json::Value = self
                .handle
                .run_mobile_plugin("stopVpn", serde_json::json!({}))
                .map_err(|e| e.to_string())?;
            Ok(())
        }
        #[cfg(not(any(target_os = "android", target_os = "ios")))]
        {
            Ok(())
        }
    }

    pub fn get_vpn_state(&self) -> Result<VpnStateResp, String> {
        #[cfg(any(target_os = "android", target_os = "ios"))]
        {
            self.handle
                .run_mobile_plugin::<VpnStateResp>("isVpnRunning", serde_json::json!({}))
                .map_err(|e| e.to_string())
        }
        #[cfg(not(any(target_os = "android", target_os = "ios")))]
        {
            Ok(VpnStateResp::default())
        }
    }

    pub fn is_vpn_running(&self) -> Result<bool, String> {
        self.get_vpn_state().map(|r| r.running)
    }

    pub fn update_notification(
        &self,
        server_name: String,
        silent_notification: bool,
    ) -> Result<(), String> {
        #[cfg(any(target_os = "android", target_os = "ios"))]
        {
            let _: serde_json::Value = self
                .handle
                .run_mobile_plugin(
                    "updateNotification",
                    UpdateNotifArgs {
                        server_name,
                        silent_notification,
                    },
                )
                .map_err(|e| e.to_string())?;
            Ok(())
        }
        #[cfg(not(any(target_os = "android", target_os = "ios")))]
        {
            let _ = (server_name, silent_notification);
            Ok(())
        }
    }

    pub fn save_export_document(&self, file_name: String, content: String) -> Result<bool, String> {
        #[cfg(any(target_os = "android", target_os = "ios"))]
        {
            let res: SaveExportResp = self
                .handle
                .run_mobile_plugin("saveExportDocument", SaveExportArgs { file_name, content })
                .map_err(|e| e.to_string())?;
            Ok(res.saved)
        }
        #[cfg(not(any(target_os = "android", target_os = "ios")))]
        {
            let _ = (file_name, content);
            Ok(false)
        }
    }

    pub fn list_installed_apps(&self) -> Result<Vec<String>, String> {
        #[cfg(any(target_os = "android", target_os = "ios"))]
        {
            let res: InstalledAppsResp = self
                .handle
                .run_mobile_plugin("listInstalledApps", serde_json::json!({}))
                .map_err(|e| e.to_string())?;
            Ok(res.apps)
        }
        #[cfg(not(any(target_os = "android", target_os = "ios")))]
        {
            Ok(Vec::new())
        }
    }

    pub fn is_battery_optimization_ignored(&self) -> Result<bool, String> {
        #[cfg(target_os = "android")]
        {
            let res: BatteryOptResp = self
                .handle
                .run_mobile_plugin("isBatteryOptimizationIgnored", serde_json::json!({}))
                .map_err(|e| e.to_string())?;
            Ok(res.ignored)
        }
        #[cfg(not(target_os = "android"))]
        {
            Ok(true)
        }
    }

    pub fn request_battery_optimization(&self) -> Result<(), String> {
        #[cfg(target_os = "android")]
        {
            let _: serde_json::Value = self
                .handle
                .run_mobile_plugin("requestBatteryOptimization", serde_json::json!({}))
                .map_err(|e| e.to_string())?;
            Ok(())
        }
        #[cfg(not(target_os = "android"))]
        {
            Ok(())
        }
    }

    pub fn open_notification_settings(&self) -> Result<(), String> {
        #[cfg(target_os = "android")]
        {
            let _: serde_json::Value = self
                .handle
                .run_mobile_plugin("openNotificationSettings", serde_json::json!({}))
                .map_err(|e| e.to_string())?;
            Ok(())
        }
        #[cfg(not(target_os = "android"))]
        {
            Ok(())
        }
    }
}

pub trait VpnPluginExt<R: Runtime> {
    fn vpn(&self) -> &VpnManager<R>;
}

impl<R: Runtime, T: Manager<R>> VpnPluginExt<R> for T {
    fn vpn(&self) -> &VpnManager<R> {
        self.state::<VpnManager<R>>().inner()
    }
}

#[tauri::command]
fn start_vpn<R: Runtime>(app: AppHandle<R>, args: StartVpnArgs) -> Result<VpnStateResp, String> {
    app.vpn().start_vpn(args)
}

#[tauri::command]
fn stop_vpn<R: Runtime>(app: AppHandle<R>) -> Result<(), String> {
    app.vpn().stop_vpn()
}

#[tauri::command]
fn is_vpn_running<R: Runtime>(app: AppHandle<R>) -> Result<bool, String> {
    app.vpn().is_vpn_running()
}

#[tauri::command]
fn update_notification<R: Runtime>(
    app: AppHandle<R>,
    server_name: String,
    silent_notification: bool,
) -> Result<(), String> {
    app.vpn()
        .update_notification(server_name, silent_notification)
}

#[tauri::command]
fn save_export_document<R: Runtime>(
    app: AppHandle<R>,
    file_name: String,
    content: String,
) -> Result<bool, String> {
    app.vpn().save_export_document(file_name, content)
}

#[tauri::command]
fn list_installed_apps<R: Runtime>(app: AppHandle<R>) -> Result<Vec<String>, String> {
    app.vpn().list_installed_apps()
}

#[tauri::command]
fn is_battery_optimization_ignored<R: Runtime>(app: AppHandle<R>) -> Result<bool, String> {
    app.vpn().is_battery_optimization_ignored()
}

#[tauri::command]
fn request_battery_optimization<R: Runtime>(app: AppHandle<R>) -> Result<(), String> {
    app.vpn().request_battery_optimization()
}

#[tauri::command]
fn open_notification_settings<R: Runtime>(app: AppHandle<R>) -> Result<(), String> {
    app.vpn().open_notification_settings()
}

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("vpn")
        .invoke_handler(tauri::generate_handler![
            start_vpn,
            stop_vpn,
            is_vpn_running,
            update_notification,
            save_export_document,
            list_installed_apps,
            is_battery_optimization_ignored,
            request_battery_optimization,
            open_notification_settings
        ])
        .setup(|app, api| {
            #[cfg(target_os = "android")]
            let handle = api.register_android_plugin(PLUGIN_IDENTIFIER, "VpnPlugin")?;
            #[cfg(target_os = "ios")]
            let handle = api.register_ios_plugin(init_plugin_vpn)?;

            #[cfg(not(any(target_os = "android", target_os = "ios")))]
            let _ = api;

            app.manage(VpnManager {
                #[cfg(not(any(target_os = "android", target_os = "ios")))]
                _marker: std::marker::PhantomData::<fn() -> R>,
                #[cfg(any(target_os = "android", target_os = "ios"))]
                handle,
            });
            Ok(())
        })
        .build()
}
