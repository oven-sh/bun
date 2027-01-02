// The solver has pairs with a first item of 301. The measure of the first call overflows there,
// which must not excuse the second call.

#[cfg(proof)]
mod proof {
    use mordant_ghost::*;

    #[mordant::decreases(255 - n)]
    pub fn liar(n: u8, pairs: Seq<(u8, u8)>) -> bool {
        int(pairs[0].0) > 300 && {
            let _ = forall(0, 1, |at| liar(pairs[at].0, pairs));
            !liar(n, pairs) //~ this recursion may not terminate, because the `decreases` value may be negative or may not decrease //~ counterexample
        }
    }
}

#[mordant::ensures(proof::liar(0, pairs.view()) || true)]
pub fn user(pairs: &[(u8, u8)]) {}
