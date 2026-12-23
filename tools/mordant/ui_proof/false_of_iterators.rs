// False claims about slice iterators.

#[mordant::ensures(result == all.view().all(|&it| it == 0))] //~ not proved
pub fn contains(all: &[u8]) -> bool { //~ `ensures` may not hold //~ counterexample
    all.contains(&0)
}

#[mordant::ensures(match result { //~ not proved
    Some(at) => all.view().take(int(at)).all(|&it| it != 0),
    None => true,
})]
pub fn last_zero(all: &[u8]) -> Option<usize> { //~ `ensures` may not hold //~ counterexample
    all.iter().rposition(|&it| it == 0)
}

#[mordant::ensures(all[0] == old(all[0]))] //~ not proved
pub fn clear_first(all: &mut [u8; 2]) { //~ `ensures` may not hold //~ counterexample
    if let Some(first) = all.iter_mut().next() {
        *first = 0;
    }
}

#[mordant::ensures(result.is_some() == !all.is_empty())] //~ not proved
pub fn window(all: &[u8]) -> Option<&[u8]> { //~ `ensures` may not hold //~ counterexample
    all.windows(2).next()
}

#[mordant::ensures(match result { //~ not proved
    Some(&it) => it == all[0],
    None => true,
})]
pub fn second(all: &[u8]) -> Option<&u8> { //~ `ensures` may not hold //~ counterexample
    all.iter().skip(1).take(1).next()
}

#[mordant::ensures(result == !one.is_empty())] //~ not proved
pub fn pair(one: &[u8], other: &[u8]) -> bool { //~ `ensures` may not hold //~ counterexample
    one.iter().zip(other).next().is_some()
}

#[mordant::ensures(match result { //~ not proved
    Some(it) => it == all.view().first(),
    None => true,
})]
pub fn owned(all: Vec<u8>) -> Option<u8> { //~ `ensures` may not hold //~ counterexample
    all.into_iter().next_back()
}
