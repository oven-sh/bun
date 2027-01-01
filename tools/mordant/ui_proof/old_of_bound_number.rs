// Each number is read at exit, also inside `old(..)`.

use std::cell::Cell;

#[mordant::ensures({ let it = *n; it == old(it.max(least)) })] //~ this is bound outside `old(..)`, which doesn't affect it. Put `old(..)` around a parameter
#[mordant::ensures({ let mut it = 0; it += *n; it == old(it.max(least)) })] //~ this is bound outside `old(..)`, which doesn't affect it. Put `old(..)` around a parameter
#[mordant::ensures(match Some(*n) { Some(it) => it == old(it.max(least)), None => false })] //~ this is bound outside `old(..)`, which doesn't affect it. Put `old(..)` around a parameter
#[mordant::ensures(Some(*n).is_some_and(|it| it == old(it.max(least))))] //~ this is bound outside `old(..)`, which doesn't affect it. Put `old(..)` around a parameter
fn raise(n: &mut u8, least: u8) {
    *n = 255;
}

#[mordant::ensures({ let it = n.get(); it == old(it.max(least)) })] //~ this is bound outside `old(..)`, which doesn't affect it. Put `old(..)` around a parameter
fn raise_cell(n: &Cell<u8>, least: u8) {
    n.set(255);
}

#[mordant::ensures({ let it = result; old(*it) == 255 })] //~ this is bound outside `old(..)`, which doesn't affect it. Put `old(..)` around a parameter
fn raise_and_lend(n: &mut u8) -> &u8 {
    *n = 255;
    n
}
