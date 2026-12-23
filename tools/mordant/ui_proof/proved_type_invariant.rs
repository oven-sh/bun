// The invariant keeps the index in bounds.

#[mordant::invariant(self.at <= self.text.len())]
pub struct Reader<'a> {
    text: &'a [u8],
    at: usize,
}

impl<'a> Reader<'a> {
    pub fn new(text: &'a [u8]) -> Self {
        Reader { text, at: 0 }
    }

    #[mordant::ensures(result.len() == self.text.len() - self.at)]
    pub fn rest(&self) -> &'a [u8] {
        &self.text[self.at..]
    }

    pub fn skip(&mut self) {
        if self.at < self.text.len() {
            self.at += 1;
        }
    }
}
//~ note: `proved_type_invariant`: proved 1 function(s), and checked 2 caller(s)
