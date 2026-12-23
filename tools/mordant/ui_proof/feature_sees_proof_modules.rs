#![feature(cfg_accessible)]

#[mordant::ensures(result == 3)]
pub fn three() -> u8 {
    3
}
//~ `prove` doesn't support `cfg_accessible`, because it can see proof modules
