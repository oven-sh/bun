// The attributes mean the outer constant.

mod other {
    pub(super) const ONE: u8 = 5;
}

const ONE: u8 = 1;

#[mordant::ensures(result == ONE)] //~ not proved
pub fn constant() -> u8 { //~ `ensures` may not hold
    const ONE: u8 = 5;
    ONE
}

#[mordant::ensures(result == ONE)] //~ not proved
pub fn import() -> u8 { //~ `ensures` may not hold
    use other::ONE;
    ONE
}

#[mordant::ensures(result == ONE)] //~ not proved
pub fn glob() -> u8 { //~ `ensures` may not hold
    #![allow(clippy::wildcard_imports)]
    use other::*;
    ONE
}
