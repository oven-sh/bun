#[cfg(proof)]
mod proof {
    #[mordant::ensures(false)]
    #[mordant::decreases(0u8)]
    pub fn grows<T>() { //~ `prove` doesn't support generic functions yet //~ this function never returns
        grows::<Option<T>>() //~ not supported by `prove`: an attribute whose body isn't available //~ not supported by `prove`: calling `generic_lemma_grows::proof::grows`, whose body isn't available
    }
}

#[mordant::ensures(false)]
pub fn caller() { //~ this function never returns
    #[mordant::by(proof::grows::<u8>())]
    return;
}
