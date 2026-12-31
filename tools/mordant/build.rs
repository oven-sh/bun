//! Stamps the toolchain the binaries are built with. `mordant-driver`
//! links `librustc_driver` from that toolchain, so it can only run the
//! compiler it was built against: `cargo-mordant` hands cargo that
//! toolchain's `rustc` (`MORDANT_SYSROOT`), and the driver finds the shared
//! library through an rpath into the same sysroot.

use std::process::Command;

fn main() {
    println!("cargo:rerun-if-changed=build.rs");
    let rustc = std::env::var_os("RUSTC").unwrap_or_else(|| "rustc".into());
    let sysroot = stdout(Command::new(&rustc).args(["--print", "sysroot"]))
        .expect("`rustc --print sysroot` names the toolchain building mordant");
    let version = stdout(Command::new(&rustc).arg("-V")).expect("`rustc -V` names its own version");
    println!("cargo:rustc-env=MORDANT_SYSROOT={sysroot}");
    println!("cargo:rustc-env=MORDANT_RUSTC_VERSION={version}");
    let host = std::env::var("TARGET").expect("cargo names the target");
    println!("cargo:rustc-env=MORDANT_HOST={host}");
    if std::env::var("CARGO_CFG_TARGET_FAMILY").as_deref() == Ok("unix") {
        println!("cargo:rustc-link-arg-bins=-Wl,-rpath,{sysroot}/lib");
    }
}

fn stdout(command: &mut Command) -> Option<String> {
    let out = command.output().ok()?;
    if !out.status.success() {
        return None;
    }
    String::from_utf8(out.stdout)
        .ok()
        .map(|s| s.trim().to_string())
}
