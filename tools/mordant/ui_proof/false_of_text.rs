// False claims about `str` methods.

#[mordant::ensures(implies!(!text.is_empty(), result.is_some()))] //~ not proved
pub fn rest(text: &str) -> Option<&str> { //~ `ensures` may not hold //~ counterexample
    text.get(1..)
}

#[mordant::ensures(result)] //~ not proved
pub fn decode(bytes: &[u8]) -> bool { //~ `ensures` may not hold //~ counterexample
    std::str::from_utf8(bytes).is_ok()
}

#[mordant::ensures(implies!(result, one.view().same(&other.view())))] //~ not proved
pub fn same_word(one: &[u8], other: &[u8]) -> bool { //~ `ensures` may not hold //~ counterexample
    one.eq_ignore_ascii_case(other)
}

#[mordant::ensures(result == matches!(word, [b'[' | b'{']))] //~ not proved
pub fn is_bracket(word: &[u8]) -> bool { //~ `ensures` may not hold //~ counterexample
    word.eq_ignore_ascii_case(b"{")
}
