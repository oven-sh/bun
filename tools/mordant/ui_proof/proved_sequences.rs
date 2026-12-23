// True claims about the functions of `mordant_ghost`.

#[cfg(proof)]
mod proof {
    use mordant_ghost::*;

    const TEN: Int = Int::of(10);

    #[mordant::ensures(int(n).to::<u8>() == n as u8 && (int(n) + 256).to::<u8>() == n as u8)]
    fn wraps(n: u16) {}

    #[mordant::ensures(int(n) + 1 > int(n) && int(n) * 2 >= int(n) && -int(n) - 1 < 0)]
    fn has_no_limit(n: u128) {}

    #[mordant::ensures(int(n) / 3 * 3 + int(n) % 3 == int(n) && int(n) % 3 < 3)]
    fn divides(n: u8) {}

    #[mordant::ensures((int(n) < 0) == (n < 0) && TEN - 10 == 0)]
    fn keeps_the_sign(n: i8) {}

    #[mordant::ensures(list.push(item).last() == item && list.push(item).without_last().same(&list))]
    fn pushes(list: Seq<u8>, item: u8) {}

    #[mordant::ensures(one.concat(other).starts_with(one) && one.concat(other).skip(one.len()).same(&other))]
    fn joins(one: Seq<u8>, other: Seq<u8>) {}

    #[mordant::ensures(implies!(list.len() > 1, list.with(int(1), item)[1] == item && list.with(int(1), item)[0] == list[0]))]
    fn replaces(list: Seq<u8>, item: u8) {}

    #[mordant::ensures(implies!(list.len() > 2, list.slice(int(1), int(3)).first() == list[1] && list.take(2).len() == 2))]
    fn cuts(list: Seq<u8>) {}

    #[mordant::ensures(Seq::from_fn(int(count), |at| at + 1).all(|&it| it > 0) && Seq::<u8>::empty().is_empty())]
    fn makes(count: u8) {}

    #[mordant::ensures(text.view().len() == int(text.len()) && bytes.view().len() == int(bytes.len()) && b"ab".view()[1] == b'b')]
    fn views(text: &str, bytes: &[u8]) {}

    #[mordant::ensures(forall(0, int(high), |at| at < 255) && exists(0, int(high) + 1, |at| at == int(high)))]
    fn quantifies(high: u8) {}

    #[mordant::ensures(implies!(list.is_empty(), list.all(|_| false)))]
    fn knows_nothing_outside(list: Seq<u8>) {}

    #[mordant::ensures(number.same(&number) && !0.0f64.same(&-0.0))]
    fn compares_bits(number: f64) {}
}
//~ note: `proved_sequences`: proved 13 function(s), and checked 0 caller(s)
