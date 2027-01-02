// False claims about slice methods.

#[mordant::ensures(result.is_some())] //~ not proved
pub fn split(all: &[u8]) -> Option<(&[u8], &[u8])> { //~ `ensures` may not hold //~ counterexample
    all.split_at_checked(2)
}

#[mordant::ensures(all[0] == old(all[0]))] //~ not proved
pub fn swap(all: &mut [u8; 3]) { //~ `ensures` may not hold //~ counterexample
    all.swap(0, 2);
}

#[mordant::ensures(all.view().any(|&it| it == 7))] //~ not proved
pub fn fill(all: &mut [u8]) { //~ `ensures` may not hold //~ counterexample
    all.fill(7);
}

#[mordant::ensures(to[1] == old(to[1]))] //~ not proved
pub fn copy(to: &mut [u8; 4], from: &[u8; 2]) { //~ `ensures` may not hold //~ counterexample
    to[1..3].copy_from_slice(from);
}

#[mordant::ensures(result.is_some() == (all.len() > 2))] //~ not proved
pub fn chunk(all: &[u8]) -> Option<&[u8; 2]> { //~ `ensures` may not hold //~ counterexample
    all.first_chunk()
}

#[mordant::ensures(result.len() == 1)] //~ not proved
pub fn through(all: &[u8; 4]) -> &[u8] { //~ `ensures` may not hold //~ counterexample
    &all[1..=2]
}
