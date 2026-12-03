fn main() {
    #[cfg(all(target_os = "linux", target_arch = "x86_64"))]
    bun_cc_standalone::main(None);
}
