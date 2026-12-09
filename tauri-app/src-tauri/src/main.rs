// Prevents an extra console window on Windows in release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // Windows 前台探测的辅助进程不启动应用(见 platform.rs)。
    if opennex_tauri_lib::run_if_probe_invocation() {
        return;
    }
    opennex_tauri_lib::run();
}
