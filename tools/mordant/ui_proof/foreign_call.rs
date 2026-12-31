// A foreign function has no body to check.

unsafe extern "C" {
    safe fn abs(n: i32) -> i32;
}

#[mordant::ensures(result >= 0)]
pub fn size(n: i16) -> i32 {
    abs(i32::from(n)) //~ not supported by `prove`: calling `foreign_call::abs`, whose body isn't available
}
