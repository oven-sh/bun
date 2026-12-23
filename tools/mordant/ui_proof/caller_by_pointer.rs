// Calls through the pointer wouldn't be checked against the `requires`.

#[mordant::requires(n > 0)]
fn positive(n: u8) -> u8 {
    n - 1
}

pub fn pointer() -> fn(u8) -> u8 {
    positive //~ this has a `requires` or builds a type with an invariant, so it can only be called directly //~ not supported by `prove`: passing or returning a closure or function to code that isn't inlined
}
