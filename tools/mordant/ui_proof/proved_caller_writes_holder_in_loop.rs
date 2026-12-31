#[mordant::requires(n < 10)]
fn small(n: u8) {}

pub struct Counter<'a> {
    total: &'a mut u8,
    last: u8,
}

pub fn run(mut counter: Counter<'_>, end: u8) {
    let mut at = 0;
    while at < end {
        counter.last = at;
        *counter.total = 1;
        at += 1;
    }
    small(1);
}
//~ note: `proved_caller_writes_holder_in_loop`: proved 1 function(s), and checked 1 caller(s)
//~ assumed: code that isn't analyzed preserves type invariants, has no undefined behavior, and gives each allocation one owner
