pub fn clear(span: &mut below::Span) { //~ the invariant of `below::Span` may not hold //~ counterexample
    span.end = 0;
}
