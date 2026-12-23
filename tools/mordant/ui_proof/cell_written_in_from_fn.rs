use std::cell::Cell;

#[mordant::ensures(true)]
fn clear(flag: &Cell<bool>, items: [u8; 2]) -> [u8; 2] {
    std::array::from_fn(|at| {
        flag.set(false);
        items[at]
    })
}

#[mordant::requires(flag.get())]
#[mordant::ensures(flag.get())] //~ not proved
fn keeps(flag: &Cell<bool>) { //~ `ensures` may not hold, because an earlier call may write the cell (`clear`) //~ counterexample
    clear(flag, [1, 2]);
}
