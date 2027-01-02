#[mordant::requires(at < 4)]
fn pick(at: usize) -> u8 {
    [1, 2, 3, 4][at]
}

pub fn tests_what_it_reads(at: *const usize, done: *mut bool) -> u8 {
    // SAFETY: the caller guarantees it.
    let at = unsafe { *at };
    if at >= 4 {
        return 0;
    }
    // SAFETY: the caller guarantees it.
    unsafe { *done = true };
    pick(at)
}
//~ note: `proved_caller_with_raw_pointers`: proved 1 function(s), and checked 1 caller(s)
//~ assumed: code that isn't analyzed preserves type invariants, has no undefined behavior, and gives each allocation one owner
