// A `static mut` may no longer have its initial value.

static mut COUNT: u8 = 0;

#[mordant::ensures(result == 0)]
pub fn count() -> u8 { //~ not supported by `prove`: `unsafe`, `#[linkage]`, or a macro from another crate that may expand to them, in `static_changes::count`
    // SAFETY: one thread.
    unsafe { COUNT }
}
