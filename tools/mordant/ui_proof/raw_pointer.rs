// Raw pointers aren't supported.

#[mordant::ensures(*n == old(*n))]
pub fn keeps(n: &mut u8) { //~ not supported by `prove`: `unsafe`, `#[linkage]`, or a macro from another crate that may expand to them, in `raw_pointer::keeps`
    let pointer = &raw mut *n;
    // SAFETY: it comes from a reference.
    unsafe { *pointer = 0 };
}
