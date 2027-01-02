macro_rules! twice {
    ($half:expr) => {
        #[mordant::ensures(result == $half * 2)] //~ not proved
        pub fn three() -> u8 { //~ `ensures` may not hold
            3
        }
    };
}

twice!(1 + 1);
