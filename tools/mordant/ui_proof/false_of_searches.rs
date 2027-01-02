// False claims about searches in a slice.

#[mordant::ensures(result == text.view().all(|&byte| byte == 0))] //~ not proved
pub fn any_is_not_all(text: &[u8]) -> bool { //~ `ensures` may not hold //~ counterexample
    text.iter().any(|&byte| byte == 0)
}

#[mordant::ensures(implies!(result, !text.is_empty()))] //~ not proved
pub fn all_holds_of_none(text: &[u8]) -> bool { //~ `ensures` may not hold //~ counterexample
    text.iter().all(|&byte| byte == 0)
}

#[mordant::ensures(match result { //~ not proved
    Some(at) => text.view().skip(int(at) + 1).all(|&byte| byte != 0),
    None => true,
})]
pub fn first_is_not_last(text: &[u8]) -> Option<usize> { //~ `ensures` may not hold //~ counterexample
    text.iter().position(|&byte| byte == 0)
}
