#[cfg(proof)]
pub mod proof {
    use mordant_ghost::*;

    #[mordant::decreases(items.len())]
    pub fn sum(items: Seq<u8>) -> Int {
        if items.is_empty() { int(0) } else { sum(items.without_last()) + int(items.last()) }
    }

    #[mordant::ensures(sum(items) <= 255 * items.len())]
    #[mordant::decreases(items.len())]
    pub fn sum_is_bounded(items: Seq<u8>) {
        if !items.is_empty() {
            sum_is_bounded(items.without_last());
        }
    }
}
