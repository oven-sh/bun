#[mordant::ensures(true)]
pub fn stays(n: u8) -> u8 {
    let mut at = 0; //~ this loop may not terminate. Add `#[mordant::decreases(..)]`
    while at < 4 {
        if n > 3 {
            at += 1;
        }
    }
    at
}

#[mordant::ensures(true)]
pub fn goes_round() {
    let mut at = 0u8; //~ this loop may not terminate. Add `#[mordant::decreases(..)]`
    while at != 1 {
        at = at.wrapping_add(2);
    }
}

#[mordant::ensures(result == 2)] //~ not proved
pub fn length_of_either(a: &[u8; 2], b: &[u8; 3], first: bool) -> usize { //~ `ensures` may not hold //~ counterexample
    let it: &[u8] = if first { a } else { b };
    it.len()
}
