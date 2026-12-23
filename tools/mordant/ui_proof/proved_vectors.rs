// True claims about `Vec` methods.

#[mordant::ensures(implies!(old(list.len()) > 0, list.view().same(&old(list.view()).skip(1))))]
pub fn remove(list: &mut Vec<u8>) {
    if !list.is_empty() {
        list.remove(0);
    }
}

#[mordant::ensures(implies!(old(list.len()) > 1, list[0] == old(list.view()).last()))]
pub fn swap_remove(list: &mut Vec<u8>) {
    if list.len() > 1 {
        list.swap_remove(0);
    }
}

#[mordant::ensures(list.len() <= 2 && old(list.view()).starts_with(list.view()))]
pub fn truncate(list: &mut Vec<u8>) {
    list.truncate(2);
}

#[mordant::ensures(list.view().same(&old(list.view())))]
pub fn reserve(list: &mut Vec<u8>) -> bool {
    list.try_reserve(8).is_ok()
}

#[mordant::ensures(list.len() == 3 && implies!(old(list.len()) < 3, list[2] == 9))]
pub fn resize(list: &mut Vec<u8>) {
    list.resize(3, 9);
}

#[mordant::ensures(more.is_empty() && list.view().same(&old(list.view()).concat(old(more.view()))))]
pub fn append(list: &mut Vec<u8>, more: &mut Vec<u8>) {
    list.append(more);
}
//~ note: `proved_vectors`: proved 6 function(s), and checked 0 caller(s)
