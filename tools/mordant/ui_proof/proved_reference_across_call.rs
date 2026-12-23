use std::cell::Cell;

#[mordant::trusted("calls C")]
#[mordant::leaf]
#[mordant::ensures(result <= bytes.len())]
fn scan(bytes: &[u8]) -> usize {
    bytes.len()
}

#[mordant::trusted("runs a script")]
#[mordant::ensures(true)]
fn script() {}

#[mordant::requires(!bytes.is_empty() && bytes[0] > 0)]
#[mordant::leaf]
fn across_leaf(bytes: &[u8]) -> u8 {
    scan(bytes);
    9 / bytes[0]
}

pub fn checks_again(bytes: &Vec<u8>, callback: fn()) -> u8 {
    callback();
    if bytes.is_empty() || bytes[0] == 0 {
        return 0;
    }
    across_leaf(bytes)
}

// The length is part of the reference.
#[mordant::requires(!bytes.is_empty())]
#[mordant::ensures(result == old(bytes[0]))]
fn copies_first(bytes: &[u8]) -> u8 {
    let first = bytes[0];
    for _ in bytes {
        script();
    }
    first
}

pub struct Stream {
    window: u8,
    sent: Cell<u32>,
}

impl Stream {
    #[mordant::requires(self.window > 0)]
    #[mordant::ensures(self.sent.get() == 1)]
    fn send(&self) -> u8 {
        self.sent.set(1);
        9 / self.window
    }

    #[mordant::ensures(self.sent.get() == 1)]
    fn send_after_script(&self) {
        script();
        self.sent.set(1);
    }

    #[mordant::ensures(self.window == 1)]
    fn open_after_script(&mut self) {
        script();
        self.window = 1;
    }
}
//~ note: `proved_reference_across_call`: proved 5 function(s), and checked 1 caller(s)
//~ trusted: `scan`
//~ trusted: `script`
//~ assumed: cells are written by one thread, and not by unsafe code or an allocator, and unsafe code doesn't cast a struct with cells to another one
//~ assumed: code that isn't analyzed preserves type invariants, has no undefined behavior, and gives each allocation one owner
//~ assumed: the attributes of proved_reference_across_call::scan
//~ assumed: the attributes of proved_reference_across_call::script
//~ assumed: the built-in model of mordant_model::iter_new
//~ assumed: the built-in model of mordant_model::iter_next
