#[mordant::ensures(result == u32::from(a[0]) + u32::from(a[1]))] //~ not proved
pub fn sum(a: &[u8; 3]) -> u32 { //~ `ensures` may not hold //~ counterexample
    a.iter().map(|&it| u32::from(it)).sum()
}

#[mordant::ensures(result == (x == 1))] //~ not proved
pub fn is_listed(x: u8) -> bool { //~ `ensures` may not hold //~ counterexample
    for it in [1, 5] {
        if it == x {
            return true;
        }
    }
    false
}

#[mordant::ensures(true)]
pub fn overflows_last(a: [u8; 4]) -> u8 {
    let mut sum = 0;
    for it in a {
        sum += it / 4 + 1; //~ possible arithmetic overflow //~ counterexample
    }
    sum
}

#[mordant::ensures(result == 2)] //~ not proved //~ not proved
pub fn breaks_early(a: [u8; 4]) -> u8 { //~ `ensures` may not hold //~ counterexample //~ `ensures` may not hold //~ counterexample
    let mut count = 0;
    for at in [0, 2] {
        if a[at] == 0 {
            break;
        }
        count += 1;
    }
    count
}

#[mordant::requires(all.len() >= 2)]
#[mordant::ensures(all[1] == old(all[1]))] //~ not proved
fn advances(all: &mut [u8]) { //~ `ensures` may not hold //~ counterexample
    let mut rest = all;
    for at in 0..2 {
        rest[0] = at;
        rest = &mut rest[1..];
    }
}
