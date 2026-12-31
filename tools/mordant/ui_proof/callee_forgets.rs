// The callee's `ensures` doesn't mention the second field, so the caller can't assume it.

#[mordant::ensures(pair.0 == 0)]
fn clear(pair: &mut (u8, u8)) {
    *pair = (0, 0);
}

#[mordant::ensures(pair.1 == old(pair.1))] //~ not proved
pub fn keeps(pair: &mut (u8, u8)) { //~ `ensures` may not hold //~ counterexample
    clear(pair);
}
