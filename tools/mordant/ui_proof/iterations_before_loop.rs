#[mordant::ensures(true)]
pub fn count() {
    #[mordant::invariant(true)]
    for _ in 0..1 {
        #[mordant::by(assert!(iterations() < 1))] //~ mordant: `by(..)` runs before this loop, so `iterations()` would count an outer one
        #[mordant::invariant(iterations() <= 3)]
        for _ in 0..3 {}
    }
}
