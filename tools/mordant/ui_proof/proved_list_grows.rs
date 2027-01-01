// `push` keeps the existing elements.

#[mordant::requires(list.len() < 100)]
#[mordant::ensures(list.view().same(&old(list.view()).push(0)))]
fn end(list: &mut Vec<u8>) {
    list.push(0);
}

pub fn end_if_short(list: &mut Vec<u8>) {
    if list.len() < 50 {
        end(list);
    }
}
//~ note: `proved_list_grows`: proved 1 function(s), and checked 1 caller(s)
