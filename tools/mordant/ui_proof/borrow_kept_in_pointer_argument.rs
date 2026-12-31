#[mordant::requires(holds)] //~ not proved
fn shown(holds: bool) {}

pub struct Holder(*mut i32);

fn hold(holder: &mut Holder, number: &mut i32) {
    holder.0 = number;
}

fn write(holder: &Holder) {
    unsafe { *holder.0 = 2 }
}

pub fn caller(holder: &mut Holder) {
    let mut number = 1;
    hold(holder, &mut number);
    if number == 1 {
        write(holder);
        shown(number == 1); //~ `requires` of `shown` may not hold //~ counterexample
    }
}
