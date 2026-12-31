// The second would not be proved.

#[mordant::decreases(n)]
#[mordant::decreases(0)] //~ mordant: use a single `decreases` with comma-separated values
pub fn function(n: u8) -> u8 {
    if n == 0 { 0 } else { function(n - 1) }
}

#[mordant::ensures(result == 0)]
pub fn repeated(mut n: u8) -> u8 {
    #[mordant::decreases(n)]
    #[mordant::decreases(0)] //~ mordant: use a single `decreases` with comma-separated values
    while n > 0 {
        n -= 1;
    }
    n
}
