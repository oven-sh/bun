#[mordant::ensures(below::proof::sum(items.view()) <= 255 * items.view().len())]
pub fn count(items: &[u8]) -> usize {
    #[mordant::by(below::proof::sum_is_bounded(items.view()))]
    items.len()
}
//~ note: `proved_member_uses_specification_above`: proved 1 function(s), and checked 0 caller(s)
