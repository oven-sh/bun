// False claims about `Vec` methods.

#[mordant::ensures(list.len() < old(list.len()))] //~ not proved
pub fn remove(list: &mut Vec<u8>) { //~ `ensures` may not hold //~ counterexample
    if !list.is_empty() {
        list.remove(0);
    }
}

#[mordant::ensures(implies!(old(list.len()) > 1, list[0] == old(list.view())[1]))] //~ not proved
pub fn swap_remove(list: &mut Vec<u8>) { //~ `ensures` may not hold //~ counterexample
    if list.len() > 1 {
        list.swap_remove(0);
    }
}

#[mordant::ensures(list.len() == 2)] //~ not proved
pub fn truncate(list: &mut Vec<u8>) { //~ `ensures` may not hold //~ counterexample
    list.truncate(2);
}

#[mordant::ensures(result)] //~ not proved
pub fn reserve(list: &mut Vec<u8>) -> bool { //~ `ensures` may not hold //~ counterexample
    list.try_reserve(8).is_ok()
}

#[mordant::ensures(list[2] == 9)] //~ not proved
pub fn resize(list: &mut Vec<u8>) { //~ `ensures` may not hold //~ counterexample
    list.resize(3, 9);
}

#[mordant::ensures(more.len() == old(more.len()))] //~ not proved
pub fn append(list: &mut Vec<u8>, more: &mut Vec<u8>) { //~ `ensures` may not hold //~ counterexample
    list.append(more);
}
