// An attribute couldn't tell the old value from the new one.

type Lent<'a> = &'a mut u8;

#[mordant::ensures(*n == old(*n))] //~ an attribute can't describe what is written through `&mut u8` //~ a parameter or the result contains it
pub fn behind_alias(n: Lent<'_>) {
    *n = 0;
}

#[mordant::ensures(n.is_none_or(|n| *n == 1))] //~ an attribute can't describe what is written through `&mut u8` //~ a parameter or the result contains it
pub fn inside_value(n: Option<&mut u8>) {
    if let Some(n) = n {
        *n = 0;
    }
}

#[mordant::ensures(*n == old(*n))] //~ an attribute can't describe what is written through `&mut u8` //~ a parameter or the result contains it
pub fn returned(n: &mut u8) -> &mut u8 {
    n
}
