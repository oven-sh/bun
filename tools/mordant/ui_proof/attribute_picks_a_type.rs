// The attribute makes rustc infer another type for the counter, which ships as an `i32`.

#[mordant::ensures(true)]
pub fn count(text: &[u8]) {
    let mut n = 0; //~ this compiles differently under `prove`, so the proof wouldn't apply to a normal build
    #[mordant::invariant(n == iterations())]
    for _ in text {
        n += 1;
    }
    let _ = n;
}
