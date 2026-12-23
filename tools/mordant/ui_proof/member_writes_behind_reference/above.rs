#[mordant::requires(*n > 0)]
pub fn stale(n: &u8) -> u8 {
    below::runs_script();
    9 / *n //~ possible division by zero, because an earlier call may write behind a reference (`runs_script`) //~ counterexample
}
