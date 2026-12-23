// None of these attributes would be checked where it is.

pub fn none_of_its_own(mut n: u8) -> u8 {
    #[mordant::invariant(false)] //~ macro attributes on expressions are unstable //~ mordant: this attribute isn't allowed here, or the enclosing function has no `mordant` attribute
    while n > 0 {
        n -= 1;
    }
    n
}

#[mordant::ensures(true)]
pub fn no_loop(n: u8) -> u8 {
    #[mordant::invariant(false)] //~ mordant: this attribute must be directly on a loop
    let copy = n;
    copy
}

pub trait NoBody {
    #[mordant::ensures(false)] //~ mordant: this function has no body. Put the attribute on a function that calls it
    fn get(&self) -> u8;
}

#[mordant::ensures(false)] //~ mordant: this attribute isn't allowed here, or the enclosing function has no `mordant` attribute
pub struct NoFunction;
