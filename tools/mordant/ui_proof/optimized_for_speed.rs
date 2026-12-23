#[optimize(speed)]
#[mordant::requires(at < 2)] //~ not proved
#[mordant::trusted("the callers prove the bound")]
fn get(at: usize) -> u8 {
    [1, 2][at]
}

pub fn caller(at: usize) -> u8 {
    get(at) //~ `requires` of `get` may not hold //~ counterexample
}
