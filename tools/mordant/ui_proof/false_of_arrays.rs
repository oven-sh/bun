#[mordant::ensures(!result || x == 1)] //~ not proved //~ not proved
pub fn is_listed(x: u8) -> bool { //~ `ensures` may not hold //~ counterexample //~ `ensures` may not hold //~ counterexample
    {
        for b in [1u8, 2, 3] {
            if b == x {
                return true;
            }
        }
        false
    }
}

#[mordant::ensures(result[2] == a[1] as u16)] //~ not proved
pub fn widened(a: [u8; 4]) -> [u16; 4] { //~ `ensures` may not hold //~ counterexample
    core::array::from_fn(|at| u16::from(a[at]))
}

#[mordant::ensures(result[0] == a[0])] //~ not proved
pub fn middle(a: [u8; 4]) -> [u8; 2] { //~ `ensures` may not hold //~ counterexample
    {
        let [_, mid @ .., _] = a;
        mid
    }
}

#[mordant::ensures(v.view().same(&old(v.view())))] //~ not proved
pub fn first_chunk_mut(v: &mut [u8]) -> bool { //~ `ensures` may not hold //~ counterexample
    if let Some(c) = v.first_chunk_mut::<2>() {
        c[0] = 7;
        true
    } else {
        false
    }
}

#[mordant::ensures(v.len() < 2 || result == v[v.len() - 1])] //~ not proved
pub fn last(v: &[u8]) -> u8 { //~ `ensures` may not hold //~ counterexample
    v.split_last_chunk::<2>().map_or(0, |(_, end)| end[0])
}

#[mordant::ensures(v.len() < 2 || v[0] == old(v[0]))] //~ not proved
pub fn before_last(v: &mut [u8]) { //~ `ensures` may not hold //~ counterexample
    if let Some(end) = v.last_chunk_mut::<2>() {
        end[0] = 7;
    }
}
