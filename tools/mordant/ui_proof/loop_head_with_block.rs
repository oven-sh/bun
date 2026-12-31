// A block in the loop header could be mistaken for the body.

#[mordant::ensures(true)]
pub fn items(n: u8) {
    #[mordant::invariant(false)]
    for _ in { 0..n } {} //~ mordant: put parentheses around this, so that its block isn't parsed as the loop body
}

#[mordant::ensures(true)]
pub fn test(n: u8) {
    #[mordant::invariant(false)]
    while match n { //~ mordant: put parentheses around this, so that its block isn't parsed as the loop body
        0 => false,
        _ => false,
    } {}
}
