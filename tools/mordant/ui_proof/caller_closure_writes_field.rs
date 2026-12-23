#[mordant::invariant(self.at <= self.end)]
pub struct Range {
    at: usize,
    end: usize,
}

pub fn run(all: &[u8], range: &mut Range) -> bool {
    let at = &mut range.at;
    all.iter().any(|_| { //~ not supported by `prove`: passing or returning a closure or function to code that isn't inlined
        *at = 9;
        false
    })
}
