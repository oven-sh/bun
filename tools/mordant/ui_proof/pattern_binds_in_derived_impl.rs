// rustc doesn't look for unused variables in such an impl.

pub struct Number(u8);

#[automatically_derived]
impl From<u8> for Number {
    #[mordant::ensures(matches!(result, Number(m)))] //~ this pattern matches any value, and `m` is unused
    fn from(n: u8) -> Number {
        Number(n ^ 1)
    }
}
