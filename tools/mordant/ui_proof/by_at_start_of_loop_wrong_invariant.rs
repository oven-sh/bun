#[mordant::ensures(result == most)]
pub fn count(most: u8) -> u8 {
    let mut at = 0;
    #[mordant::invariant(at == 0)] //~ the invariant may not hold after an iteration //~ counterexample //~ not proved
    #[mordant::decreases(most - at)]
    loop {
        let left = at;
        #[mordant::by(assert!(left == 0))]
        if at == most {
            return at;
        }
        at += 1;
    }
}
