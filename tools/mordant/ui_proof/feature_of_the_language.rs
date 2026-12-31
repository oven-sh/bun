#![feature(type_alias_impl_trait)] //~ `prove` doesn't support this feature

#[mordant::ensures(result == 3)]
pub fn three() -> u8 {
    3
}
