// The invariant would break when the cell changes.

#[cfg(proof)]
mod proof {
    #[mordant::trusted("the limit of this thread")]
    pub fn limit(kind: mordant_ghost::Int) -> &'static std::cell::Cell<u8> {
        panic!()
    }
}

#[mordant::invariant(self.0 < proof::limit(mordant_ghost::int(0)).get())] //~ not supported by `prove`: a cell or a pointer in the signature of `specification_returns_cell::proof::limit`
pub struct Below(u8);

#[mordant::ensures(true)]
pub fn get(below: &Below) -> u8 {
    below.0
}
