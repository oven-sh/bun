// True claims about slice methods.

#[mordant::ensures(match result {
    Some((front, back)) => front.len() == 2 && back.view().same(&all.view().skip(2)),
    None => all.len() < 2,
})]
pub fn split(all: &[u8]) -> Option<(&[u8], &[u8])> {
    all.split_at_checked(2)
}

#[mordant::ensures(all[0] == old(all[2]) && all[1] == old(all[1]) && all[2] == old(all[0]))]
pub fn swap(all: &mut [u8; 3]) {
    all.swap(0, 2);
}

#[mordant::ensures(all.view().all(|&it| it == 7) && all.len() == old(all.len()))]
pub fn fill(all: &mut [u8]) {
    all.fill(7);
}

#[mordant::ensures(to[0] == old(to[0]) && to[2] == from[1])]
pub fn copy(to: &mut [u8; 4], from: &[u8; 2]) {
    to[1..3].copy_from_slice(from);
}

#[mordant::ensures(match result {
    Some(two) => two[1] == all[1],
    None => all.len() < 2,
})]
pub fn chunk(all: &[u8]) -> Option<&[u8; 2]> {
    all.first_chunk()
}

#[mordant::ensures(result.len() == 2 && result[1] == all[2])]
pub fn through(all: &[u8; 4]) -> &[u8] {
    &all[1..=2]
}
//~ note: `proved_slices`: proved 6 function(s), and checked 0 caller(s)
