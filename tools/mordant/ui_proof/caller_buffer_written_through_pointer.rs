#[mordant::requires(n > 0)] //~ not proved
fn less(n: u8) -> u8 {
    n - 1
}

pub struct Bytes {
    all: Vec<u8>,
    first: *mut u8,
}

pub fn run(bytes: &Bytes) -> u8 {
    if bytes.all[0] == 0 {
        return 0;
    }
    unsafe { *bytes.first = 0 };
    less(bytes.all[0]) //~ `requires` of `less` may not hold //~ counterexample
}
