// Under `cfg(proof)` the inherent method would be called instead of the trait's.

#[derive(Clone)]
pub struct Digit(pub u8);

#[cfg(proof)]
mod proof {
    impl super::Digit { //~ this isn't allowed in a `#[cfg(proof)]` module, because it could change what ordinary code means
        pub fn clone(&self) -> Self {
            Self(0)
        }
    }
}

#[mordant::ensures(result.0 == 0)]
pub fn copy(n: &Digit) -> Digit {
    n.clone() //~ this compiles differently under `prove`, so the proof wouldn't apply to a normal build //~ not supported by `prove`: calling proof-only code from ordinary code
}
