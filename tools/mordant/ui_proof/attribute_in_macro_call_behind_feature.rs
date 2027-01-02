macro_rules! bounded {
    ($name:ident, $gives:literal) => {
        #[mordant::ensures(result <= 1)]
        pub fn $name() -> u8 {
            $gives
        }
    };
}

bounded!(one, 1);
#[cfg(feature = "off")]
bounded!(two, 2); //~ this attribute wasn't checked, so nothing is proved about it
