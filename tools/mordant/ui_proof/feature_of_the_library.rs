#![feature(core_intrinsics)] //~ `prove` doesn't support this feature, because it lets safe code break the compiler's rules

#[mordant::ensures(result == 3)]
pub fn three() -> u8 {
    3
}
