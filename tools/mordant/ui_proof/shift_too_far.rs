// The shift amount can reach the width of the type.

#[mordant::ensures(true)]
pub fn bit(at: u32) -> u8 {
    1 << at //~ possible arithmetic overflow //~ counterexample
}
