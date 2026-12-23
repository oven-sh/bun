use std::collections::HashMap;

#[mordant::requires(n < 100)]
#[mordant::ensures(result > n)]
fn next(n: u8) -> u8 {
    n + 1
}

#[mordant::ensures(true)]
pub fn counts_by_contract() {
    let mut at = 0;
    while at < 100 {
        at = next(at);
    }
}

fn take_len(map: &mut HashMap<u8, u8>, len: &mut usize) {
    *len = map.len();
    map.clear();
}

pub fn lends_two(map: &mut HashMap<u8, u8>) -> u8 {
    let mut len = 0;
    take_len(map, &mut len);
    next(3)
}
//~ note: `proved_beside_ordinary_calls`: proved 2 function(s), and checked 1 caller(s)
//~ assumed: code that isn't analyzed preserves type invariants, and writes only to cells and through the `&mut` references passed to it
