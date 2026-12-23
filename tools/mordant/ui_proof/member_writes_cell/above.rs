#[mordant::requires(flag.get())]
#[mordant::ensures(flag.get())] //~ not proved
fn keeps(flag: &std::cell::Cell<bool>) { //~ `ensures` may not hold, because an earlier call may write any cell (`clear`) //~ counterexample
    below::clear(flag);
}
