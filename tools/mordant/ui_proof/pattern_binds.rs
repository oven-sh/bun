// `Some(m)` binds a new name, so it matches every number.

#[mordant::ensures(matches!(result, Some(m)))] //~ this pattern matches any value, and `m` is unused
pub fn some(n: u8) -> Option<u8> {
    Some(n)
}
