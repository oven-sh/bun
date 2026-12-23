// edition:2024
// The test mordant.toml says what `allocate` and `panic` are, and which functions must not.
#![allow(mordant_duplication, mordant_unused)]

unsafe extern "C" {
    safe fn host_run(script: u32);
}

fn note(log: &mut Vec<u32>, n: u32) {
    log.push(n);
}

// Flagged.
fn handler_direct(log: &mut Vec<u32>) {
    note(log, 1);
}

struct Noisy<'a>(&'a mut Vec<u32>);

impl Drop for Noisy<'_> {
    fn drop(&mut self) {
        self.0.push(2);
    }
}

// Flagged: the drop allocates.
fn handler_drop(log: &mut Vec<u32>) {
    let _noisy = Noisy(log);
}

// Flagged: one caller passes a closure that runs a script.
fn handler_with(f: impl FnOnce()) {
    f();
}

// Flagged, and its caller is not: it is in the same rule.
fn decode_byte(bytes: &[u8]) -> u8 {
    *bytes.first().expect("a byte")
}

fn decode_frame(bytes: &[u8]) -> u16 {
    u16::from(decode_byte(bytes)) + 1
}

// Fine: no rule names it.
fn elsewhere(log: &mut Vec<u32>) {
    note(log, 3);
}

// Fine: `stops-at` has `reserved`.
fn handler_reserved(log: &mut Vec<u32>) {
    reserved(log);
}

fn reserved(log: &mut Vec<u32>) {
    log.push(4);
}

// Fine: it allocates only on the way to a panic, and in debug builds.
fn handler_checked(n: u32) {
    debug_assert!(n.to_string().len() < 11);
    if n == 5 {
        panic!("{}", n.to_string());
    }
}

trait Sink {
    fn put(&mut self, n: u32);
}

impl Sink for Vec<u32> {
    fn put(&mut self, n: u32) {
        self.push(n);
    }
}

// Fine: `dyn` is not followed.
fn handler_dyn(sink: &mut dyn Sink) {
    sink.put(6);
}

// Fine: a bounds check is no call.
fn decode_indexed(bytes: &[u8], at: usize) -> u8 {
    bytes[at]
}

#[allow(forbidden_effect, reason = "it runs once, before the handler is installed")]
fn handler_allowed(log: &mut Vec<u32>) {
    log.push(7);
}

fn main() {
    let mut log = Vec::new();
    handler_direct(&mut log);
    handler_drop(&mut log);
    handler_with(|| ());
    handler_with(|| host_run(8));
    elsewhere(&mut log);
    handler_reserved(&mut log);
    handler_checked(decode_frame(&[1]).into());
    handler_dyn(&mut log);
    handler_allowed(&mut log);
    handler_checked(decode_indexed(&[1], 0).into());
}
