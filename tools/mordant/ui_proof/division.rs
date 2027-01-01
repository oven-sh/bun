// Division by zero, and of `i8::MIN` by -1.

#[mordant::ensures(true)]
pub fn by_zero(n: u8, by: u8) -> u8 {
    n / by //~ possible division by zero //~ counterexample
}

#[mordant::ensures(true)]
pub fn least(n: i8) -> i8 {
    n / -1 //~ possible arithmetic overflow //~ counterexample
}
