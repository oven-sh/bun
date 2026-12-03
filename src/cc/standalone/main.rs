#[cfg(any(target_os = "linux", target_os = "macos"))]
mod native;

fn main() {
    #[cfg(any(target_os = "linux", target_os = "macos"))]
    bun_cc_standalone::main(None);
}
