// A function with an attribute must not panic.

#[mordant::ensures(true)]
pub fn last(text: &[u8]) -> u8 { //~ this function never returns
    text[text.len()] //~ possible index out of bounds //~ counterexample
}
