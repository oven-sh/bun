mod proof { //~ this crate can see `#[cfg(proof)] mod proof`, so nothing else can have the name `proof` here
    pub fn limit() -> u32 {
        0
    }
}

pub fn half_of_limit() -> u32 {
    use below::*;
    half(proof::limit()) //~ only `mordant` attributes and `#[cfg(proof)]` modules can refer to this //~ not supported by `prove`: calling proof-only code from ordinary code
}
