// True claims about searches in a slice.

#[mordant::ensures(result == text.view().any(|&byte| byte == b'\n'))]
pub fn has_line_end(text: &[u8]) -> bool {
    text.iter().any(|&byte| byte == b'\n')
}

#[mordant::ensures(result == text.view().all(|&byte| byte < 128))]
pub fn is_ascii(text: &[u8]) -> bool {
    text.iter().all(|&byte| byte < 128)
}

#[mordant::ensures(match result {
    Some(at) => text[at] == 0 && text.view().take(int(at)).all(|&byte| byte != 0),
    None => text.view().all(|&byte| byte != 0),
})]
pub fn first_zero(text: &[u8]) -> Option<usize> {
    text.iter().position(|&byte| byte == 0)
}
//~ note: `proved_searches`: proved 3 function(s), and checked 0 caller(s)
//~ assumed: the built-in model of mordant_model::behind
//~ assumed: the built-in model of mordant_model::first_where
//~ assumed: the built-in model of mordant_model::iter_all
//~ assumed: the built-in model of mordant_model::iter_any
//~ assumed: the built-in model of mordant_model::iter_new
//~ assumed: the built-in model of mordant_model::iter_position
