#[mordant::invariant(self.at <= self.end)]
pub struct Range {
    at: usize,
    end: usize,
}

pub fn run(all: &[u8], range: &mut Range) -> bool {
    let at = &mut range.at;
    all.iter().any(|_| { //~ not supported by `prove`: a value that contains a `&mut` or was moved
        *at = 9;
        false
    })
}
