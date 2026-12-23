// The function is passed as a value, so its call isn't checked against the `requires`.

#[mordant::requires(n > 0)] //~ not proved
fn positive(n: u8) -> u8 {
    n - 1
}

pub fn maybe(n: Option<u8>) -> Option<u8> {
    n.map(positive) //~ this has a `requires` or builds a type with an invariant, so it can only be called directly //~ this has a `requires` or builds a type with an invariant, so it can only be called directly //~ `requires` of `positive` may not hold //~ counterexample
}
