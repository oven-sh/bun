macro_rules! bounded {
    ($name:ident, $gives:literal) => {
        #[mordant::ensures(result <= 1)]
        pub fn $name() -> u8 {
            $gives
        }
    };
}

macro_rules! all {
    ($($test:ident $name:ident $gives:literal),*) => {$(
        #[cfg($test())]
        bounded!($name, $gives);
    )*};
}

all!(all one 1, any two 2); //~ this calls a macro with `mordant` attributes, and could drop some of the calls
