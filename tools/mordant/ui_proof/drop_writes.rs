// The drop at the end of the block is part of the function.

struct Clear<'a>(&'a mut u8);

impl Drop for Clear<'_> {
    fn drop(&mut self) {
        *self.0 = 0;
    }
}

#[mordant::ensures(*n == old(*n))] //~ not proved
pub fn keeps(n: &mut u8) { //~ `ensures` may not hold //~ counterexample
    let _clear = Clear(n);
}
