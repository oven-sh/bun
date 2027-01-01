// The same shape ui/made_then_dropped.rs flags; without `made-then-dropped-enabled`
// nothing is reported.

fn first(name: &[u8], skip: bool) -> usize {
    let copy = name.to_vec();
    if skip {
        return 0;
    }
    copy.len()
}

fn main() {
    let _ = first(b"a", false);
}
