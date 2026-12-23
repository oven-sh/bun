// Each `ensures` would be proved from the other, and neither call terminates.

#[mordant::ensures(false)]
pub fn one() { //~ not supported by `prove`: recursion without `decreases` in `functions_call_each_other_for_ever::one`
    other()
}

#[mordant::ensures(false)]
pub fn other() { //~ not supported by `prove`: recursion without `decreases` in `functions_call_each_other_for_ever::other`
    one()
}
