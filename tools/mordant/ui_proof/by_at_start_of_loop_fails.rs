#[mordant::ensures(result == most)]
pub fn count(most: u8) -> u8 { //~ this function never returns
    let mut at = 0;
    #[mordant::invariant(at <= most)]
    #[mordant::decreases(most - at)]
    loop {
        let left = at;
        #[mordant::by(assert!(left < most))] //~ this assertion may not hold //~ counterexample
        if at == most {
            return at;
        }
        at += 1;
    }
}
