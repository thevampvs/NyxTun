const COMMANDS: &[&str] = &[
    "start_vpn",
    "stop_vpn",
    "is_vpn_running",
    "list_installed_apps",
];

fn main() {
    tauri_plugin::Builder::new(COMMANDS)
        .android_path("android")
        .ios_path("ios")
        .build();
}
