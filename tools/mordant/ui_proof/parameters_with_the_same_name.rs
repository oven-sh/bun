macro_rules! define {
    ($other:ident) => {
        #[mordant::ensures(*$other == old(*$other))] //~ mordant: two parameters have the same name
        pub fn changes(a: u8, $other: &mut u8) {
            *$other = a;
        }
    };
}
define!(a);
