#[mordant::invariant(self.0 == old(self.0))] //~ mordant: `old(..)` and `iterations()` aren't allowed in this position, nor `old(..)` on `result`
pub struct Fixed(u8);
