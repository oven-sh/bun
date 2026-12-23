// True claims about a `&mut` chosen by a branch.

fn pick<'a>(one: &'a mut u8, other: &'a mut u8, first: bool) -> &'a mut u8 {
    if first { one } else { other }
}

#[mordant::ensures(if first { *one == 0 && *other == old(*other) } else { *other == 0 && *one == old(*one) })]
pub fn either(one: &mut u8, other: &mut u8, first: bool) {
    *pick(one, other, first) = 0;
}
//~ note: `proved_borrows_by_branch`: proved 1 function(s), and checked 0 caller(s)
