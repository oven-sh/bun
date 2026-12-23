// False claims about a `&mut` chosen by a branch.

fn pick<'a>(one: &'a mut u8, other: &'a mut u8, first: bool) -> &'a mut u8 {
    if first { one } else { other }
}

#[mordant::ensures(*one == old(*one))] //~ not proved
pub fn either(one: &mut u8, other: &mut u8, first: bool) { //~ `ensures` may not hold //~ counterexample
    *pick(one, other, first) = 0;
}
