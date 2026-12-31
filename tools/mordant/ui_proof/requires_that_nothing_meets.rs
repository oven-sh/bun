// An unsatisfiable `requires` would make every `ensures` provable.

#[mordant::requires(n > 9 && n < 3)]
#[mordant::ensures(false)]
fn never(n: u8) -> u8 { //~ no input was found that satisfies `requires` and the type invariants //~ this function never returns
    n
}
