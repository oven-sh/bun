// A caller has to satisfy the `requires` whether or not it has attributes.

#[mordant::requires(!text.is_empty())] //~ not proved
fn first(text: &[u8]) -> u8 {
    text[0]
}

pub fn head(text: &[u8]) -> u8 {
    first(text) //~ `requires` of `first` may not hold //~ counterexample
}
