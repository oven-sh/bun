// No square is negative.

#[mordant::requires(int(n) * int(n) < 0)]
#[mordant::ensures(false)]
fn never(n: i64) -> i64 { //~ no input was found that satisfies `requires` and the type invariants //~ this function never returns
    n
}
