#[cfg(proof)]
mod proof {
    pub fn paradox(n: u8) -> bool { //~ not supported by `prove`: recursion without `decreases` in `specification_only_in_invariant_of_proof_type::proof::paradox`
        n != 7 || !paradox(n)
    }

    #[mordant::invariant(paradox(self.n))]
    pub struct Walk {
        pub(crate) n: u8,
        pub(crate) at: u8,
    }
}

#[mordant::ensures(result != 7)]
fn not_seven(n: u8) -> u8 {
    #[mordant::by({
        let mut walk = proof::Walk { n, at: 0 };
        while walk.at < 3 {
            walk.at += 1;
        }
        assert!(n != 7)
    })]
    n
}
