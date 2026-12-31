// The `break` leaves the loop before the end of the slice.

#[mordant::ensures(result == text.len())] //~ not proved
pub fn length(text: &[u8]) -> usize { //~ `ensures` may not hold //~ counterexample
    let mut at = 0;
    #[mordant::invariant(at <= text.len())]
    #[mordant::decreases(text.len() - at)]
    while at < text.len() {
        if text[at] == 0 {
            break;
        }
        at += 1;
    }
    at
}
