#[cfg(target_os = "windows")]
use std::ptr;
#[cfg(target_os = "windows")]
use winreg::enums::*;
#[cfg(target_os = "windows")]
use winreg::RegKey;

#[cfg(target_os = "windows")]
#[link(name = "wininet")]
extern "system" {
    fn InternetSetOptionW(
        hInternet: *mut std::ffi::c_void,
        dwOption: u32,
        lpBuffer: *mut std::ffi::c_void,
        dwBufferLength: u32,
    ) -> i32;
}

#[cfg(target_os = "windows")]
const INTERNET_OPTION_SETTINGS_CHANGED: u32 = 39;
#[cfg(target_os = "windows")]
const INTERNET_OPTION_REFRESH: u32 = 37;

#[cfg(target_os = "windows")]
fn notify_internet_settings_changed() {
    unsafe {
        InternetSetOptionW(ptr::null_mut(), INTERNET_OPTION_SETTINGS_CHANGED, ptr::null_mut(), 0);
        InternetSetOptionW(ptr::null_mut(), INTERNET_OPTION_REFRESH, ptr::null_mut(), 0);
    }
}

pub fn set_system_proxy(enable: bool, host: &str, port: u16) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        let (key, _) = hkcu
            .create_subkey("Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings")
            .map_err(|e| format!("Failed to open Internet Settings registry key: {e}"))?;

        if enable {
            let server = format!("{host}:{port}");
            let bypass = "localhost;127.*;10.*;172.16.*;172.17.*;172.18.*;172.19.*;172.20.*;172.21.*;172.22.*;172.23.*;172.24.*;172.25.*;172.26.*;172.27.*;172.28.*;172.29.*;172.30.*;172.31.*;192.168.*;<local>";
            key.set_value("ProxyEnable", &1u32)
                .map_err(|e| format!("Failed to set ProxyEnable: {e}"))?;
            key.set_value("ProxyServer", &server)
                .map_err(|e| format!("Failed to set ProxyServer: {e}"))?;
            key.set_value("ProxyOverride", &bypass)
                .map_err(|e| format!("Failed to set ProxyOverride: {e}"))?;
        } else {
            key.set_value("ProxyEnable", &0u32)
                .map_err(|e| format!("Failed to disable ProxyEnable: {e}"))?;
        }

        notify_internet_settings_changed();
        Ok(())
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (enable, host, port);
        Ok(())
    }
}
