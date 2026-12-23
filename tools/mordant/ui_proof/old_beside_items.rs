const AT: usize = 0;

#[mordant::ensures(true)]
pub fn other_item(list: &[u8; 2]) -> u8 {
    for _ in 0..2 {
        const AT: usize = 1;
        #[mordant::by(assert!(old(list[AT]) == list[0]))] //~ `old(..)` is evaluated at the start of the function, where it can't see the items of this block
        let _ = AT;
    }
    list[AT]
}
