#[cfg(proof)]
mod proof {
    use mordant_ghost::*;

    #[mordant::trusted("the counter with this number")]
    fn counter(id: Int) -> &'static std::cell::Cell<u8> {
        loop {}
    }

    #[mordant::requires(count >= 0)]
    pub fn levels(count: Int) -> Seq<u8> {
        Seq::from_fn(count, |id| counter(id).get())
    }
}

#[mordant::trusted("reads the table")]
#[mordant::ensures(result == proof::levels(mordant_ghost::int(1))[mordant_ghost::int(0)])] //~ not supported by `prove`: `specification_with_requires_reads_cells::proof::levels`, because it reads a cell or a foreign object and has attributes
fn read() -> u8 {
    0
}
