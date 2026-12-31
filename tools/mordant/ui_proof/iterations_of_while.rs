#[mordant::ensures(true)]
pub fn count(mut to: u8) {
    #[mordant::invariant(true)]
    for _ in 0..1 {
        #[mordant::invariant(iterations() == 0)] //~ mordant: `iterations()` only works on `for` loops
        while to < 3 {
            to += 1;
        }
    }
}
