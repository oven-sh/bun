// An attribute can't read through a raw pointer.

#[mordant::ensures(unsafe { *(n as *const u8) } == result)] //~ mordant: items and attributes aren't allowed inside this attribute
pub fn read(n: &u8) -> u8 {
    *n
}
