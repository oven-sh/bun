// The cast drops the high byte.

#[mordant::ensures(int(result) == int(n))] //~ not proved
pub fn narrow(n: u16) -> u8 { //~ `ensures` may not hold //~ counterexample
    n as u8
}
