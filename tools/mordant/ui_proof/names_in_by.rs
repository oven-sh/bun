// A `let` in `by` binds one identifier, which the code doesn't use.

#[mordant::ensures(true)]
pub fn pattern(n: u8) -> u8 {
    #[mordant::by(let (one, other) = (n, n))] //~ mordant: write `let name = value`
    let copy = n;
    copy
}

#[mordant::ensures(true)]
pub fn taken(n: u8) -> u8 {
    #[mordant::by(let copy = 0)] //~ mordant: this name is ambiguous, because the function uses it too
    let copy = n;
    copy
}
