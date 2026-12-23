// True claims about building a `Vec`.

#[mordant::ensures(result.len() == 2 && result[0] == one && result[1] == other)]
pub fn pair(one: u8, other: u8) -> Vec<u8> {
    vec![one, other]
}

#[mordant::ensures(result.len() == 3 && result[2] == item)]
pub fn three(item: u8) -> Vec<u8> {
    vec![item; 3]
}

#[mordant::ensures(result.view().all(|&it| it == item))]
pub fn filled(item: u8) -> [u8; 40] {
    [item; 40]
}

#[mordant::ensures(list.view().same(&old(list.view()).concat(more.view())))]
pub fn extend(list: &mut Vec<u8>, more: &[u8]) {
    list.extend_from_slice(more);
}

#[mordant::ensures(list[0] == item && list.view().skip(1).same(&old(list.view())))]
pub fn put_first(list: &mut Vec<u8>, item: u8) {
    list.insert(0, item);
}
//~ note: `proved_lists`: proved 5 function(s), and checked 0 caller(s)
