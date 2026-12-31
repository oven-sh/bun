// These can be called from code that isn't checked against the `requires`.

#[mordant::requires(n > 0)]
pub fn for_other_crates(n: u8) -> u8 { //~ `requires` isn't allowed on what is exported to C, part of a trait, or `pub` in a crate without `publish = false`, because those callers aren't checked
    n - 1
}

#[unsafe(no_mangle)]
#[mordant::requires(n > 0)]
extern "C" fn for_c(n: u8) -> u8 { //~ `requires` isn't allowed on what is exported to C, part of a trait, or `pub` in a crate without `publish = false`, because those callers aren't checked
    n - 1
}

trait Less {
    fn less(n: u8) -> u8;
}

impl Less for () {
    #[mordant::requires(n > 0)]
    fn less(n: u8) -> u8 { //~ `requires` isn't allowed on what is exported to C, part of a trait, or `pub` in a crate without `publish = false`, because those callers aren't checked
        n - 1
    }
}
