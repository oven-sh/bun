// Under `cfg(proof)` the path resolves to another constant.

mod real {
    pub mod proof { //~ this crate can see `#[cfg(proof)] mod proof`, so nothing else can have the name `proof` here
        pub const MOST: u8 = 200;
    }
}
use real::*; //~ this crate can see `#[cfg(proof)] mod proof`, so nothing else can have the name `proof` here

#[cfg(proof)]
mod proof {
    pub const MOST: u8 = 1;
}

#[mordant::ensures(result < 10)]
pub fn most() -> u8 {
    proof::MOST //~ this compiles differently under `prove`, so the proof wouldn't apply to a normal build //~ only `mordant` attributes and `#[cfg(proof)]` modules can refer to this
}
