#[cfg(target_pointer_width = "16")]
pub fn untested(n: u32) -> u32 {
    above::less(n) //~ note: this isn't compiled in this run, so it isn't checked
}
