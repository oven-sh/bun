// The sum and the power wrap to 0 in a release build, and the call is still reached.

#[mordant::requires(n > 0)] //~ not proved //~ not proved //~ not proved
fn positive(n: u8) -> u8 {
    n - 1
}

pub fn next(n: u8) -> u8 {
    positive(n + 1) //~ `requires` of `positive` may not hold //~ counterexample
}

pub fn squared(n: u8) -> u8 {
    if n > 0 { positive(n.pow(2)) } else { 0 } //~ `requires` of `positive` may not hold //~ counterexample
}

// A range that was iterated to its end gives an empty slice.
pub fn sliced(all: &[u8; 9], range: std::ops::RangeInclusive<usize>) -> u8 {
    if range.start() <= range.end() {
        positive(all[range].len() as u8) //~ `requires` of `positive` may not hold //~ counterexample
    } else {
        0
    }
}
