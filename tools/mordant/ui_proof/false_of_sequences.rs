// False claims about the functions of `mordant_ghost`.

#[cfg(proof)]
mod proof {
    use mordant_ghost::*;

    #[mordant::ensures(int(int(n).to::<u8>()) == int(n))] //~ not proved
    fn wraps(n: u16) {} //~ `ensures` may not hold //~ counterexample

    #[mordant::ensures(int(n) + 1 <= int(u128::MAX))] //~ not proved
    fn has_no_limit(n: u128) {} //~ `ensures` may not hold //~ counterexample

    #[mordant::ensures(int(n) / 3 * 3 == int(n))] //~ not proved
    fn divides(n: u8) {} //~ `ensures` may not hold //~ counterexample

    #[mordant::ensures(int(n) / 0 == 0 || int(n) % 0 == int(n))] //~ not proved
    fn by_zero(n: i8) {} //~ `ensures` may not hold //~ counterexample

    #[mordant::ensures(int(n) >= 0)] //~ not proved
    fn keeps_the_sign(n: i8) {} //~ `ensures` may not hold //~ counterexample

    #[mordant::ensures(list.push(item).first() == item)] //~ not proved
    fn pushes(list: Seq<u8>, item: u8) {} //~ `ensures` may not hold //~ counterexample

    #[mordant::ensures(one.concat(other).same(&other.concat(one)))] //~ not proved
    fn joins(one: Seq<u8>, other: Seq<u8>) {} //~ `ensures` may not hold //~ counterexample

    #[mordant::ensures(implies!(list.len() > 1, list.with(int(1), item).same(&list)))] //~ not proved
    fn replaces(list: Seq<u8>, item: u8) {} //~ `ensures` may not hold //~ counterexample

    #[mordant::ensures(list.take(2).len() == 2)] //~ not proved
    fn cuts(list: Seq<u8>) {} //~ `ensures` may not hold //~ counterexample

    #[mordant::ensures(Seq::from_fn(int(count), |at| at).any(|&it| it == 0))] //~ not proved
    fn makes(count: u8) {} //~ `ensures` may not hold //~ counterexample

    #[mordant::ensures(text.view().same(&bytes.view()))] //~ not proved
    fn views(text: &str, bytes: &[u8]) {} //~ `ensures` may not hold //~ counterexample

    #[mordant::ensures(exists(0, int(high), |at| at == 0))] //~ not proved
    fn quantifies(high: u8) {} //~ `ensures` may not hold //~ counterexample

    #[mordant::ensures(implies!(list.is_empty(), list[0] == 0))] //~ not proved
    fn knows_nothing_outside(list: Seq<u8>) {} //~ `ensures` may not hold //~ counterexample

    #[mordant::ensures(number == number)] //~ not proved
    fn compares_bits(number: f64) {} //~ `ensures` may not hold //~ counterexample
}
