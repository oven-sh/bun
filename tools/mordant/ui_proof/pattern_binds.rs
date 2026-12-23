// `Some(m)` binds a new name, so it matches every number.

#[mordant::ensures(matches!(result, Some(m)))] //~ unused variable: `m`
pub fn some(n: u8) -> Option<u8> {
    Some(n)
}
