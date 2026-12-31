// An attribute that panics is false.

#[mordant::ensures(int(n) / int(result) == 7)] //~ not proved
pub fn zero(n: u8) -> u8 { //~ `ensures` may not hold //~ counterexample
    0
}
