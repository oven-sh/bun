// An index past the end gives an unknown value.

#[mordant::ensures(text.view()[text.view().len()] == result)] //~ not proved
pub fn zero(text: &[u8]) -> u8 { //~ `ensures` may not hold //~ counterexample
    0
}
