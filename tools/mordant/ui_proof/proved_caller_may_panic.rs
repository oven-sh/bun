// A caller without attributes may panic. It only has to satisfy the `requires`.

#[mordant::requires(n > 0)]
fn positive(n: u8) -> u8 {
    n - 1
}

pub fn checked(n: u8) -> u8 {
    assert!(n > 0);
    positive(n)
}

pub fn divides(a: i32, b: i32, n: u8) -> (i32, i32, u8) {
    assert!(n > 0);
    (a / b, a % b, positive(n))
}

pub fn raises(a: u32, n: u8) -> (u32, u8) {
    assert!(n > 0);
    (a.pow(3), positive(n))
}

pub fn slices(all: &[u8], range: std::ops::RangeInclusive<usize>, n: u8) -> (&[u8], u8) {
    assert!(n > 0);
    (&all[range], positive(n))
}
//~ note: `proved_caller_may_panic`: proved 1 function(s), and checked 4 caller(s)
//~ assumed: code that isn't analyzed preserves type invariants, and writes only to cells and through the `&mut` references passed to it
