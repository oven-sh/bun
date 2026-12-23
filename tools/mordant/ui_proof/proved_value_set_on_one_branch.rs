#[mordant::invariant(self.0 < 10)]
struct Digit(u8);

#[mordant::requires(holds)]
fn shown(holds: bool) {}

pub fn caller(builds: bool, other: fn()) {
    let digit = if builds { Some(Digit(3)) } else { None };
    if builds {
        let _scoped = Digit(4);
    }
    other();
    if let Some(digit) = digit {
        shown(digit.0 == 3);
    }
}
//~ note: `proved_value_set_on_one_branch`: proved 1 function(s), and checked 1 caller(s)
//~ assumed: code that isn't analyzed preserves type invariants, and writes only to cells and through the `&mut` references passed to it
