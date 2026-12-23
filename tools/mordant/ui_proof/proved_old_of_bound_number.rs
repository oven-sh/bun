#[mordant::ensures(forall(1, 2, |at| list.view()[at] == old(list.view()[at])))]
#[mordant::ensures(match result { Some(at) => old(list[at]) == 7, None => true })]
#[mordant::ensures({ let at = usize::from(old(list[0]) % 2); old(list[at]) == old(*list)[at] })]
pub fn take(list: &mut [u8; 2]) -> Option<usize> {
    let found = if list[0] == 7 { Some(0) } else { None };
    list[0] = 0;
    found
}
//~ note: `proved_old_of_bound_number`: proved 1 function(s), and checked 0 caller(s)
