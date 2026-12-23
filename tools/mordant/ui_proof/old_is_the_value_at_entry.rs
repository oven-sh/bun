// `old` is the value before the write.

#[mordant::ensures(old(*n) == 0)] //~ not proved
pub fn clear(n: &mut u8) { //~ `ensures` may not hold //~ counterexample
    *n = 0;
}
