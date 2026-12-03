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
    pub split_mode: String, // "all" | "include" | "exclude"
    pub split_apps: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VpnStateResp {
    pub running: bool,
    pub error: Option<String>,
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

    pub fn is_vpn_running(&self) -> Result<bool, String> {
        #[cfg(any(target_os = "android", target_os = "ios"))]
        {
            let res: VpnStateResp = self
                .handle
                .run_mobile_plugin("isVpnRunning", serde_json::json!({}))
                .map_err(|e| e.to_string())?;
            Ok(res.running)
        }
        #[cfg(not(any(target_os = "android", target_os = "ios")))]
        {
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
fn list_installed_apps<R: Runtime>(app: AppHandle<R>) -> Result<Vec<String>, String> {
    app.vpn().list_installed_apps()
}

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("vpn")
        .invoke_handler(tauri::generate_handler![
            start_vpn,
            stop_vpn,
            is_vpn_running,
            list_installed_apps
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
