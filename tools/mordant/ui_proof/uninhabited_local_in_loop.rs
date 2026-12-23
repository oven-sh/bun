use std::convert::Infallible;

pub enum Never {
    Byte(u8, Box<Infallible>),
}

#[mordant::ensures(result == 9)] //~ not proved //~ not proved
pub fn count(never: Option<Never>, count: u8) -> u8 { //~ `ensures` may not hold //~ counterexample //~ `ensures` may not hold //~ counterexample
    if count == 0 {
        return 9;
    }
    let mut own = 0;
    let mut taken;
    let byte = match never {
        Some(value) => {
            taken = value;
            let Never::Byte(byte, _) = &mut taken;
            byte
        }
        None => &mut own,
    };
    let mut at = 0;
    while at < count {
        *byte = at;
        at += 1;
    }
    count
}

unsafe extern "C" {
    safe fn keep(it: *mut Box<Infallible>);
}

#[mordant::requires(by > 0)] //~ not proved
fn divide(by: u8) -> u8 {
    9 / by
}

pub fn caller(never: Option<Box<Infallible>>, by: u8) -> u8 {
    let mut taken;
    if let Some(value) = never {
        taken = value;
        keep(&raw mut taken);
    }
    keep(std::ptr::null_mut());
    divide(by) //~ `requires` of `divide` may not hold //~ counterexample
}
