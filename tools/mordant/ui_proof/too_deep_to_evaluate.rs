#[cfg(proof)]
mod proof {
    #[mordant::decreases(n)]
    pub fn hash(n: u32) -> u32 {
        if n == 0 {
            return 1;
        }
        let it = hash(n - 1).wrapping_mul(3).wrapping_add(7).wrapping_mul(3).wrapping_add(7);
        let it = it.wrapping_mul(3).wrapping_add(7).wrapping_mul(3).wrapping_add(7);
        let it = it.wrapping_mul(3).wrapping_add(7).wrapping_mul(3).wrapping_add(7);
        let it = it.wrapping_mul(3).wrapping_add(7).wrapping_mul(3).wrapping_add(7);
        let it = it.wrapping_mul(3).wrapping_add(7).wrapping_mul(3).wrapping_add(7);
        let it = it.wrapping_mul(3).wrapping_add(7).wrapping_mul(3).wrapping_add(7);
        let it = it.wrapping_mul(3).wrapping_add(7).wrapping_mul(3).wrapping_add(7);
        it.wrapping_mul(3).wrapping_add(7).wrapping_mul(3).wrapping_add(7)
    }
}

#[mordant::ensures(proof::hash(4900) != 12345)]
pub fn deep() {} //~ not supported by `prove`: this takes too many steps to check. Split it, or simplify its types
