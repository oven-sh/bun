// The loop overwrites the value.

#[mordant::ensures(*n == old(*n))] //~ not proved
pub fn keeps(n: &mut u8, turns: u8) { //~ `ensures` may not hold //~ counterexample
    let mut left = turns;
    #[mordant::decreases(left)]
    while left > 0 {
        *n = 0;
        left -= 1;
    }
}
