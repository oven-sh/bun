// The subslice starts at index 1, and a write through it changes the array.

#[mordant::ensures(result[0] == all[0])] //~ not proved
pub fn middle(all: [u8; 4]) -> [u8; 2] { //~ `ensures` may not hold //~ counterexample
    let [_, middle @ .., _] = all;
    middle
}

#[mordant::ensures(all[2] == old(all[2]))] //~ not proved
pub fn clear(all: &mut [u8; 4]) { //~ `ensures` may not hold //~ counterexample
    let [_, middle @ .., _] = all;
    middle[1] = 0;
}
