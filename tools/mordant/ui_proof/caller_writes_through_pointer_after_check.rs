#[mordant::requires(n > 0)] //~ not proved
fn less(n: u32) -> u32 {
    n - 1
}
pub fn run() -> u32 {
    let mut n = 1;
    let at = &raw mut n;
    if n > 0 {
        unsafe { *at = 0 };
        return less(n); //~ `requires` of `less` may not hold
    }
    0
}
