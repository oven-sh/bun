// The swap exchanges the two values.

#[mordant::ensures(*one == old(*one))] //~ not proved
pub fn trade(one: &mut u8, other: &mut u8) { //~ `ensures` may not hold //~ counterexample
    core::mem::swap(one, other);
}
