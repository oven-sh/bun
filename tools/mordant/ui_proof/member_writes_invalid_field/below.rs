#[mordant::invariant(self.at <= self.end)]
pub struct Span {
    pub at: u32,
    pub end: u32,
}

impl Span {
    #[mordant::ensures(result == self.end - self.at)]
    pub fn len(&self) -> u32 {
        self.end - self.at
    }
}
