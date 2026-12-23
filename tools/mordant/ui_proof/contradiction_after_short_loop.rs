#[mordant::ensures(*it == old(*it) && *it != 7)]
#[mordant::trusted("false for 7")]
fn keeps(it: &mut u8) {
    *it = 0;
}

#[mordant::ensures(result == 3)]
pub fn counts() -> u8 { //~ this function never returns
    let (mut count, mut seven) = (0, 7);
    for step in [1, 2] {
        count += step; //~ possible arithmetic overflow
    }
    keeps(&mut seven); //~ no result of this trusted call satisfies its `ensures`
    count
}
