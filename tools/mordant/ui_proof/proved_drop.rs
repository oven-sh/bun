// The write in `drop` is taken into account.

struct Clear<'a>(&'a mut u8);

impl Drop for Clear<'_> {
    fn drop(&mut self) {
        *self.0 = 0;
    }
}

#[mordant::ensures(*n == 0)]
pub fn clears(n: &mut u8) {
    let _clear = Clear(n);
}
//~ note: `proved_drop`: proved 1 function(s), and checked 0 caller(s)
