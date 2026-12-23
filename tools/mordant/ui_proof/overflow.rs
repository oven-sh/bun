// The sum overflows for 255.

#[mordant::ensures(result > n)]
pub fn next(n: u8) -> u8 {
    n + 1 //~ possible arithmetic overflow //~ counterexample
}
