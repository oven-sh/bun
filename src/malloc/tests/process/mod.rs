#![expect(
    clippy::disallowed_methods,
    clippy::disallowed_types,
    reason = "bun_core depends on this crate"
)]

use std::thread;

pub(crate) fn in_own_process(body: impl FnOnce()) {
    const VARIABLE: &str = "BUN_MALLOC_TEST_CHILD";
    /// Not 0, which a child that finds no such test also exits with.
    const PASSED: i32 = 42;
    if std::env::var_os(VARIABLE).is_some() {
        body();
        // SAFETY: no preconditions.
        unsafe { libc::_exit(PASSED) };
    }
    let output = std::process::Command::new(std::env::current_exe().unwrap())
        .args(["--exact", thread::current().name().unwrap(), "--nocapture"])
        .env(VARIABLE, "1")
        .output()
        .unwrap();
    assert_eq!(output.status.code(), Some(PASSED), "{output:?}");
}
