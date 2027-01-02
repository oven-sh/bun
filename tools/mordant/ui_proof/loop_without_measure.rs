// A function with an attribute must terminate.

#[mordant::ensures(false)]
pub fn spin() { //~ this loop may not terminate. Add `#[mordant::decreases(..)]` //~ this function never returns
    #[mordant::invariant(true)]
    loop {}
}
