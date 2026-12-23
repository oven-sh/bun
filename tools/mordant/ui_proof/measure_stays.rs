// The measure doesn't decrease.

#[mordant::ensures(result == 0)]
pub fn count_down(mut n: u8) -> u8 { //~ this loop may not terminate, because the `decreases` value may be negative or may not decrease //~ counterexample
    #[mordant::decreases(n)]
    while n > 0 {
        n |= 1;
    }
    n
}
