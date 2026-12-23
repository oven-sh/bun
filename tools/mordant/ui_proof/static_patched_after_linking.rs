#[unsafe(link_section = ".patched")]
static IN_SECTION: u8 = 0;
#[unsafe(no_mangle)]
static NAMED: u8 = 0;
#[used]
static KEPT: u8 = 0;
static BEHIND: &u8 = &IN_SECTION;

#[mordant::requires(n == 0)] //~ not proved //~ not proved //~ not proved
fn zero(n: u8) {}

pub fn in_section() {
    zero(IN_SECTION) //~ `requires` of `zero` may not hold
}

pub fn named() {
    zero(NAMED) //~ `requires` of `zero` may not hold
}

pub fn kept() {
    zero(KEPT) //~ `requires` of `zero` may not hold
}

#[mordant::ensures(result == 0)]
pub fn behind() -> u8 {
    *BEHIND //~ not supported by `prove`: a constant of type `&&u8`
}
