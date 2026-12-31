#[mordant::ensures(true)]
pub fn clear(flag: &std::cell::Cell<bool>) {
    flag.set(false);
}
