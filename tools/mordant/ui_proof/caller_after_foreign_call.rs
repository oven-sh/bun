// The result of a foreign call can be any value.

unsafe extern "C" {
    safe fn abs(n: i32) -> i32;
}

#[mordant::requires(n >= 0)] //~ not proved
fn less(n: i32) -> i32 {
    n - 1
}

pub fn size(n: i32) -> i32 {
    less(abs(n)) //~ `requires` of `less` may not hold //~ counterexample
}
