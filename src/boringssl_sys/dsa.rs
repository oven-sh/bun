//! DSA keys.

use crate::BIGNUM;

bun_opaque::opaque_handle! {
    /// `struct dsa_st`. There is none without parameters.
    pub struct DSA;
}

unsafe extern "C" {
    safe fn DSA_get0_p(dsa: &DSA) -> &BIGNUM;
    safe fn DSA_get0_q(dsa: &DSA) -> &BIGNUM;
}

impl DSA {
    pub fn p(&self) -> &BIGNUM {
        DSA_get0_p(self)
    }

    pub fn q(&self) -> &BIGNUM {
        DSA_get0_q(self)
    }
}
