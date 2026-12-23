#[cfg(all())]
mod proof { //~ this crate can see `#[cfg(proof)] mod proof`, so nothing else can have the name `proof` here
    #[unsafe(no_mangle)]
    extern "C" fn untested(n: u32) -> u32 {
        below::half(n) //~ `requires` of `half` may not hold //~ counterexample
    }
}
