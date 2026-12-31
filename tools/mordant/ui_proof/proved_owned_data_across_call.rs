#[mordant::requires(holds)]
fn shown(holds: bool) {}

pub fn caller(mut bytes: Vec<u8>, other: fn()) {
    let mut number = 0;
    number += 1;
    if bytes.len() == 2 {
        let last = &mut bytes[1];
        other();
        *last = 1;
        shown(number == 1 && bytes.len() == 2 && bytes[1] == 1);
    }
}
//~ note: `proved_owned_data_across_call`: proved 1 function(s), and checked 1 caller(s)
//~ assumed: code that isn't analyzed preserves type invariants, has no undefined behavior, and gives each allocation one owner
