// The call is inside a closure, which `map` runs.

#[mordant::requires(n > 0)]
fn positive(n: u8) -> u8 {
    n - 1
}

pub fn maybe(n: Option<u8>) -> Option<u8> {
    n.map(|n| positive(n)) //~ `prove` can't check a `requires` or an invariant inside a closure yet
}
