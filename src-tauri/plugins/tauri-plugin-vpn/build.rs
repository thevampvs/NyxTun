const COMMANDS: &[&str] = &[
    "start_vpn",
    "stop_vpn",
    "is_vpn_running",
    "update_notification",
    "save_export_document",
    "list_installed_apps",
    "is_battery_optimization_ignored",
    "request_battery_optimization",
    "open_notification_settings",
];

fn main() {
    tauri_plugin::Builder::new(COMMANDS)
        .android_path("android")
        .ios_path("ios")
        .build();
}
