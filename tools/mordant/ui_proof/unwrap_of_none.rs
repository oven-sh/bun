// A panic in an inlined callee counts too.

#[mordant::ensures(true)]
pub fn first(text: &[u8]) -> u8 {
    *text.first().unwrap() //~ this may panic //~ counterexample
}
