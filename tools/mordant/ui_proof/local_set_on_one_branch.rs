#[mordant::ensures(start != 0 || result != 0)] //~ not proved
pub fn count(start: u8, end: u8) -> u8 { //~ `ensures` may not hold //~ counterexample
    let mut plain = 0;
    let mut previous;
    let target = if start > 0 {
        previous = start - 1;
        &mut previous
    } else {
        &mut plain
    };
    let mut number = 0;
    while number < end {
        *target = number;
        number += 1;
    }
    number
}
