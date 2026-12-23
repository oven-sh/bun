#[mordant::ensures(result)]
pub fn accepts_plus() -> bool {
    "+1".parse::<u8>().is_ok()
}
//~ note: `proved_parse`: proved 1 function(s), and checked 0 caller(s)
