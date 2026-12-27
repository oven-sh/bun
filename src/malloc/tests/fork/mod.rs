pub(crate) fn holds_in_a_forked_child(body: impl FnOnce() -> bool) -> bool {
    let mut status = -1;
    // SAFETY: the pointer outlives the call, and the child exits without unwinding.
    unsafe {
        let child = libc::fork();
        if child == 0 {
            libc::alarm(60);
            let result = std::panic::catch_unwind(core::panic::AssertUnwindSafe(body));
            libc::_exit((!result.unwrap_or(false)).into());
        }
        libc::waitpid(child, &raw mut status, 0);
    }
    status == 0
}
