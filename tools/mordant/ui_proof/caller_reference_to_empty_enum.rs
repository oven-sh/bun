pub enum Vm {}

#[mordant::requires(n > 0)] //~ not proved
fn positive(n: u8) {}

pub fn caller(vm: Option<&Vm>) {
    if vm.is_some() {
        positive(0); //~ `requires` of `positive` may not hold //~ counterexample
    }
}
