// The `ensures` is checked even though nothing calls the function.

#[cfg(proof)]
mod proof {
    #[mordant::ensures(result == 1)]
    pub fn zero() -> u8 { //~ not supported by `prove`: `ensures` on a specification function (state it in a lemma)
        0
    }
}
