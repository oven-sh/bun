// The invariant is false before the first iteration.

#[mordant::ensures(result > 0)]
pub fn up_to(most: u8) -> u8 { //~ this function never returns
    let mut n = 0;
    #[mordant::invariant(n > 0)] //~ the invariant may not hold before the first iteration //~ counterexample //~ not proved
    #[mordant::decreases(255 - n)]
    while n < most {
        n += 1;
    }
    n
}
