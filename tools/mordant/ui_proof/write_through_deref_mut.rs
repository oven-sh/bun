// The helper replaces the vector behind the reference.

use core::ops::DerefMut;

fn wipe<D: DerefMut<Target = Vec<u8>>>(mut list: D) {
    *list = Vec::new();
}

#[mordant::ensures(list.len() == old(list.len()))] //~ not proved
pub fn keeps(list: &mut Vec<u8>) { //~ `ensures` may not hold //~ counterexample
    wipe(list);
}
