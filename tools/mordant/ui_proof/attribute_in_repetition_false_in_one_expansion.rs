macro_rules! bounded {
    ($($name:ident = $gives:literal),*) => {$(
        #[mordant::ensures(result <= 1)] //~ not proved
        pub fn $name() -> u8 { //~ `ensures` may not hold
            $gives
        }
    )*};
}

bounded!(one = 1, two = 2);
