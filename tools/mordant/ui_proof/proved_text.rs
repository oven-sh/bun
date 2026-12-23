// True claims about `str` methods.

#[mordant::ensures(implies!(text.is_empty(), result.is_none()))]
pub fn rest(text: &str) -> Option<&str> {
    text.get(1..)
}

#[mordant::ensures(implies!(bytes.view().all(|&it| it < 128), result))]
pub fn decode(bytes: &[u8]) -> bool {
    std::str::from_utf8(bytes).is_ok()
}

#[mordant::ensures(implies!(result, one.len() == other.len()))]
pub fn same_word(one: &[u8], other: &[u8]) -> bool {
    one.eq_ignore_ascii_case(other)
}

#[mordant::ensures(result == matches!(word, [b't' | b'T', b'e' | b'E']))]
pub fn is_te(word: &[u8]) -> bool {
    word.eq_ignore_ascii_case(b"te")
}
//~ note: `proved_text`: proved 4 function(s), and checked 0 caller(s)
//~ assumed: the built-in model of mordant_model::eq_ignore_ascii_case
//~ assumed: the built-in model of mordant_model::first_where
//~ assumed: the built-in model of mordant_model::to_ascii_lowercase
