pub fn any(at: u32, end: u32) -> below::Span { //~ the invariant of `below::Span` may not hold //~ counterexample
    below::Span { at, end }
}
