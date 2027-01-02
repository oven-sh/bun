#[mordant::ensures(true)]
pub fn item_overflows(a: [u8; 3]) -> [u8; 3] {
    core::array::from_fn(|at| a[at] + 1) //~ possible arithmetic overflow //~ counterexample //~ possible arithmetic overflow //~ counterexample //~ possible arithmetic overflow //~ counterexample
}

#[mordant::ensures(true)]
pub fn source_is_short(a: &[u8]) -> [u8; 3] {
    core::array::from_fn(|i| a[i]) //~ possible index out of bounds //~ counterexample //~ possible index out of bounds //~ counterexample //~ possible index out of bounds //~ counterexample
}
