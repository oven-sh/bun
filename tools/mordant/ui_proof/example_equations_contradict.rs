// No input satisfies these.

#[mordant::requires(a == b && b == c && c != a)]
fn ring(a: u8, b: u8, c: u8) {} //~ no input was found that satisfies `requires` and the type invariants //~ this function never returns

#[mordant::requires(int(a) == int(b) + 256)]
fn out_of_range(a: u8, b: u8) {} //~ no input was found that satisfies `requires` and the type invariants //~ this function never returns

#[mordant::requires(a.view().same(&b.view().push(1)) && a.len() == b.len())]
fn longer(a: &[u8], b: &[u8]) {} //~ no input was found that satisfies `requires` and the type invariants //~ this function never returns
