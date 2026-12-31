// The code wraps, and the attribute does not.

#[mordant::ensures(int(result) == int(n) + 1)] //~ not proved
pub fn next(n: u8) -> u8 { //~ `ensures` may not hold //~ counterexample
    n.wrapping_add(1)
}
