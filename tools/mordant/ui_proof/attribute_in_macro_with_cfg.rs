macro_rules! bounded {
    ($($(#[$test:meta])* $name:ident = $gives:literal),*) => {$(
        $(#[$test])*
        #[mordant::ensures(result <= 1)]
        pub fn $name() -> u8 {
            $gives
        }
    )*};
}

bounded!(one = 1, #[cfg(feature = "off")] two = 2); //~ a macro with `mordant` attributes can't pass them to another macro, and neither it nor its arguments can contain `cfg`
