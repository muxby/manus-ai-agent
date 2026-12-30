//! Opt-in, fixed local test only. No Tauri registration or production gate.
#[cfg(all(target_os = "linux", target_arch = "x86_64"))]
#[path = "../../../src/local_inference_owned_supervisor.rs"]
mod local_inference_owned_supervisor;
#[cfg(all(target_os = "linux", target_arch = "x86_64"))]
mod native;
#[cfg(all(target_os = "linux", target_arch = "x86_64"))]
mod provenance;
#[cfg(all(target_os = "linux", target_arch = "x86_64"))]
fn spawn_fixed_owned_root() -> std::io::Result<std::process::Child> {
    native::spawn_fixed_owned_root()
}
#[cfg(all(target_os = "linux", target_arch = "x86_64"))]
fn main() -> std::io::Result<()> {
    native::run()
}
#[cfg(not(all(target_os = "linux", target_arch = "x86_64")))]
fn main() {
    eprintln!("This fixture requires unprivileged x86_64 Linux and working child pidfds.");
    std::process::exit(1);
}
