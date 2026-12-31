// True claims about slice iterators.

#[mordant::ensures(result == all.view().any(|&it| it == 0))]
pub fn contains(all: &[u8]) -> bool {
    all.contains(&0)
}

#[mordant::ensures(match result {
    Some(at) => all[at] == 0 && all.view().skip(int(at) + 1).all(|&it| it != 0),
    None => all.view().all(|&it| it != 0),
})]
pub fn last_zero(all: &[u8]) -> Option<usize> {
    all.iter().rposition(|&it| it == 0)
}

#[mordant::ensures(all[0] == 0 && all[1] == old(all[1]))]
pub fn clear_first(all: &mut [u8; 2]) {
    if let Some(first) = all.iter_mut().next() {
        *first = 0;
    }
}

#[mordant::ensures(result.is_some() == (all.len() >= 2))]
pub fn window(all: &[u8]) -> Option<&[u8]> {
    all.windows(2).next()
}

#[mordant::ensures(match result {
    Some(&it) => it == all[1],
    None => all.len() < 2,
})]
pub fn second(all: &[u8]) -> Option<&u8> {
    all.iter().skip(1).take(1).next()
}

#[mordant::ensures(result == (!one.is_empty() && !other.is_empty()))]
pub fn pair(one: &[u8], other: &[u8]) -> bool {
    one.iter().zip(other).next().is_some()
}

#[mordant::ensures(match result {
    Some(it) => it == all.view().last(),
    None => all.is_empty(),
})]
pub fn owned(all: Vec<u8>) -> Option<u8> {
    all.into_iter().next_back()
}
//~ note: `proved_iterators`: proved 7 function(s), and checked 0 caller(s)
//~ assumed: the built-in model of mordant_model::behind_last_where
//~ assumed: the built-in model of mordant_model::contains
//~ assumed: the built-in model of mordant_model::first_where
//~ assumed: the built-in model of mordant_model::for_longer
//~ assumed: the built-in model of mordant_model::into_iter_next_back
//~ assumed: the built-in model of mordant_model::iter_get
//~ assumed: the built-in model of mordant_model::iter_mut_new
//~ assumed: the built-in model of mordant_model::iter_mut_next
//~ assumed: the built-in model of mordant_model::iter_new
//~ assumed: the built-in model of mordant_model::iter_nth
//~ assumed: the built-in model of mordant_model::iter_rposition
//~ assumed: the built-in model of mordant_model::iter_size_hint
//~ assumed: the built-in model of mordant_model::vec_into_iter
//~ assumed: the built-in model of mordant_model::windows
//~ assumed: the built-in model of mordant_model::windows_next
