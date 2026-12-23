// No result satisfies both conditions.

#[mordant::trusted("a slip")]
#[mordant::ensures(result > 9 && result < 3)]
fn impossible() -> u8 { //~ no result was found that satisfies `ensures` //~ no result of this trusted call satisfies its `ensures`
    0
}

#[mordant::ensures(false)]
pub fn caller() -> u8 { //~ this function never returns
    impossible() //~ no result of this trusted call satisfies its `ensures`
}
