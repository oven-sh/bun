#[mordant::invariant(self.len <= 4)]
pub struct Buffer {
    bytes: [u8; 4],
    len: usize,
}

impl Buffer {
    #[mordant::trusted("only returns the field")]
    pub fn len_mut(&mut self) -> &mut usize { //~ not supported by `prove`: returning a value that contains a `&mut`
        &mut self.len
    }

    #[mordant::ensures(result.len() == self.len)]
    pub fn filled(&self) -> &[u8] {
        &self.bytes[..self.len]
    }
}
