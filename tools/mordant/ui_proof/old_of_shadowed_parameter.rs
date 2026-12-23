#[mordant::ensures(true)]
pub fn shadows(list: &mut [u8; 2], at: bool) {
    let at = !at;
    #[mordant::by(assert!(old(list[at as usize]) == list[!at as usize]))] //~ this is the parameter, but the function binds the name again
    #[mordant::by(assert!(old(at) != at))]
    return;
}
