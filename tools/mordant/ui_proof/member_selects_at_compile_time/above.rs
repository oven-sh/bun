#[mordant::ensures(result < 4)]
pub const fn small() -> u8 {
    below::select() //~ not supported by `prove`: `const_eval_select`, in `below::select` //~ reached through `member_selects_at_compile_time_above::small` -> `below::select`
}
