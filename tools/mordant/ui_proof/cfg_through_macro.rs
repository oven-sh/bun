// `proof` reaches `cfg!` as a macro argument.

macro_rules! is_on {
    ($name:ident) => {
        cfg!($name)
    };
}

#[mordant::ensures(result)] //~ not proved
pub fn proving() -> bool { //~ `ensures` may not hold
    is_on!(proof)
}
