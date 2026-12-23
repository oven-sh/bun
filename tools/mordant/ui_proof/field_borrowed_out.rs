// The caller can write any value through the returned reference.

#[mordant::invariant(self.0 > 0)]
pub struct Positive(u8);

impl Positive {
    pub fn get_mut(&mut self) -> &mut u8 { //~ not supported by `prove`: returning a value that contains a `&mut`
        &mut self.0
    }
}
