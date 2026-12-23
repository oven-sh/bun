pub enum Vm {}

#[mordant::requires(n > 0)] //~ not proved //~ not proved //~ not proved
fn positive(n: u8) {}

pub fn caller(vm: Option<&Vm>) {
    if vm.is_some() {
        positive(0); //~ `requires` of `positive` may not hold //~ counterexample
    }
}

pub fn boxed(vm: Option<Box<Vm>>) {
    if vm.is_some() {
        positive(0); //~ `requires` of `positive` may not hold //~ counterexample
    }
}

pub struct Header {
    count: u8,
    _rest: Vm,
}

pub fn wrapped(header: Option<&Header>) {
    if let Some(header) = header {
        positive(header.count); //~ `requires` of `positive` may not hold //~ counterexample
    }
}
