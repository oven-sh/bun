// The expansion would become part of the expression or of the macro's input.

#[mordant::ensures(true)]
pub fn expression(n: u8) -> u8 {
    let copy = #[mordant::by(assert!(false))] //~ mordant: `by(..)` must be on a statement
    n;
    copy
}

#[mordant::ensures(true)]
pub fn call_of_a_macro(n: u8) {
    assert!({ //~ mordant: `mordant` attributes aren't allowed inside a macro call
        #[mordant::by(assert!(false))]
        let copy = n;
        copy == n
    });
}
