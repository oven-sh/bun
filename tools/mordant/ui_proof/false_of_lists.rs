// False claims about building a `Vec`.

#[mordant::ensures(result[0] == other)] //~ not proved
pub fn pair(one: u8, other: u8) -> Vec<u8> { //~ `ensures` may not hold //~ counterexample
    vec![one, other]
}

#[mordant::ensures(result.len() == 4)] //~ not proved
pub fn three(item: u8) -> Vec<u8> { //~ `ensures` may not hold //~ counterexample
    vec![item; 3]
}

#[mordant::ensures(result[39] == 0)] //~ not proved
pub fn filled(item: u8) -> [u8; 40] { //~ `ensures` may not hold //~ counterexample
    [item; 40]
}

#[mordant::ensures(list.view().same(&more.view().concat(old(list.view()))))] //~ not proved
pub fn extend(list: &mut Vec<u8>, more: &[u8]) { //~ `ensures` may not hold //~ counterexample
    list.extend_from_slice(more);
}

#[mordant::ensures(true)]
pub fn put_second(list: &mut Vec<u8>, item: u8) {
    list.insert(1, item); //~ possible index out of bounds //~ counterexample
}
