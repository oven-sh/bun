pub fn untested(n: u32) -> u32 {
    below::half(n) //~ `requires` of `half` may not hold //~ counterexample
}
