#[mordant::ensures(below::proof::sum(items.view()) <= 254 * items.view().len())] //~ not proved
pub fn count(items: &[u8]) -> usize { //~ `ensures` may not hold //~ counterexample
    #[mordant::by(below::proof::sum_is_bounded(items.view()))]
    items.len()
}
