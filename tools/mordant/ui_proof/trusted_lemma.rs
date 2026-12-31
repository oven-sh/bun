// The lint wouldn't count a `trusted` in a proof module.

#[cfg(proof)]
mod proof {
    #[mordant::trusted("it would be handy")]
    #[mordant::ensures(false)]
    pub fn anything() {} //~ a lemma can't be `trusted`
}
//~ note: `trusted_lemma` has nothing to prove
