macro_rules! bounded {
    ($name:ident, $most:literal, $gives:literal) => {
        #[mordant::ensures(result <= $most)]
        pub fn $name(_: &[u8; $most]) -> u8 {
            $gives
        }
    };
}

bounded!(one, 1, 1);
bounded!(two, 2, 2);
//~ note: `proved_attribute_in_macro`: proved 2 function(s), and checked 0 caller(s)
