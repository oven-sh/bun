// Exiting the process doesn't satisfy the `ensures`.

#[mordant::ensures(result < 10)]
pub fn small(n: u8) -> u8 {
    if n >= 10 {
        std::process::exit(0); //~ this may panic //~ counterexample
    }
    n
}
