pub enum Grows<T> {
    End(T),
    Left(*const Grows<(T, u8)>),
    Right(*const Grows<(u8, T)>),
}

#[mordant::ensures(true)]
pub fn is_end(it: &Grows<u8>) -> bool { //~ not supported by `prove`: this takes too many steps to check. Split it, or simplify its types
    matches!(it, Grows::End(_))
}
