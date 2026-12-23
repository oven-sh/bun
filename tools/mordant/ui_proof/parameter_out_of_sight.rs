// Every parameter must be visible to the attribute.

#[mordant::ensures(result == second)]
pub fn perhaps(#[cfg(any())] none: u8, first: u8, second: u8) -> u8 { //~ mordant: `cfg` on a parameter isn't supported
    first.min(second)
}

#[mordant::ensures(result == n)]
pub fn unnamed(&mut n: &mut u8) -> u8 { //~ mordant: give this parameter a name
    n
}
