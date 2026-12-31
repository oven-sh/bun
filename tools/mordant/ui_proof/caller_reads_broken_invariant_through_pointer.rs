#[mordant::invariant(self.n < 4)]
pub struct Index {
    n: usize,
}

impl Index {
    #[mordant::ensures(result > 0)]
    fn get(&self) -> u8 {
        [1, 2, 3, 4][self.n]
    }

    pub fn run(&mut self) -> u8 { //~ not supported by `prove`: `unsafe`, `#[linkage]`, or a macro from another crate that may expand to them, in `caller_reads_broken_invariant_through_pointer::Index::run`
        let pointer = &raw mut *self;
        self.n = 9;
        let found = unsafe { (*pointer).get() };
        self.n = 0;
        found
    }
}
