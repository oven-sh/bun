pub struct Table {
    len: usize,
    rows: Vec<u8>,
}

fn table(address: usize) -> &'static Table {
    unsafe { &*(address as *const Table) }
}

#[mordant::requires(at < table.len)]
fn left(table: &Table, at: usize) -> usize {
    table.len - at
}

#[mordant::requires(at < bytes.len())]
fn byte(bytes: &[u8], at: usize) -> u8 {
    bytes[at]
}

// A table can't be inside the range.
pub fn counts(address: usize) -> usize {
    let (table, mut sum) = (table(address), 0);
    for at in 0..table.len {
        sum += left(table, at);
    }
    sum
}

// The length of a slice isn't behind the reference.
pub fn copies(address: usize, out: &mut Vec<u8>) {
    let rows = &table(address).rows[..];
    for at in 0..rows.len() {
        out.push(byte(rows, at));
    }
}

// std doesn't make a reference from a pointer that it wasn't given.
pub fn trims(text: &str, out: &mut u8) {
    let text = text.trim().as_bytes();
    if !text.is_empty() && usize::from(text[0]) < text.len() {
        *out = 0;
        *out = byte(text, text[0].into());
    }
}
//~ note: `proved_caller_writes_beside_reference`: proved 2 function(s), and checked 3 caller(s)
//~ assumed: code that isn't analyzed preserves type invariants, has no undefined behavior, and gives each allocation one owner
//~ assumed: the built-in model of mordant_model::iter_len
//~ assumed: the built-in model of mordant_model::iter_new
//~ assumed: the built-in model of mordant_model::iter_next
//~ assumed: the safe functions of std have no undefined behavior
