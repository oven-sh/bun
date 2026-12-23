#[mordant::ensures(true)]
pub fn count() {
    #[mordant::invariant(true)]
    for _ in 0..1 {
        for _ in 0..3 {
            #[mordant::by(assert!(iterations() < 1))] //~ this counts the iterations of an outer loop. Put an `invariant` on the inner `for`
            continue;
        }
        let mut to = 0;
        #[mordant::invariant(to <= 3)]
        #[mordant::decreases(3 - to)]
        while to < 3 {
            #[mordant::by(assert!(iterations() < 1))] //~ this counts the iterations of an outer loop. Put an `invariant` on the inner `for`
            let next = to + 1;
            to = next;
        }
    }
}
