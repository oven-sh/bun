pub fn empty(at: u32) -> below::Span {
    below::Span { at, end: at }
}

pub fn step(span: &mut below::Span) {
    if span.at < span.end {
        span.at += 1;
    }
}
//~ note: `proved_member_keeps_invariant_above`: proved 0 function(s), and checked 2 caller(s)
