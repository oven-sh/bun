#[mordant::requires(n < 10)]
fn small(n: usize) {}

pub fn run(first: *const u8, next: fn() -> u8) {
    let all = vec![unsafe { *first }, next()];
    small(all.len() % 10);
}
//~ note: `proved_caller_builds_list_of_calls`: proved 1 function(s), and checked 1 caller(s)
//~ assumed: code that isn't analyzed preserves type invariants, has no undefined behavior, and gives each allocation one owner
