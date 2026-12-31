pub fn untested(n: u32) -> u32 {
    above::less(n) //~ `requires` of `half` may not hold //~ counterexample
}
