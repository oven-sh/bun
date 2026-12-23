// The invariant holds before the first iteration only.

#[mordant::ensures(result == 0)]
pub fn up_to(most: u8) -> u8 {
    let mut n = 0;
    #[mordant::invariant(n == 0)] //~ the invariant may not hold after an iteration //~ counterexample //~ not proved
    #[mordant::decreases(255 - n)]
    while n < most {
        n += 1;
    }
    n
}
