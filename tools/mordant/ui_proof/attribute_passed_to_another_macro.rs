macro_rules! keep {
    (yes $item:item) => { $item };
    (no $item:item) => {};
}

macro_rules! bounded {
    ($($keeps:ident $name:ident = $gives:literal),*) => {$(
        keep! { $keeps //~ a macro with `mordant` attributes can't pass them to another macro, and neither it nor its arguments can contain `cfg`
            #[mordant::ensures(result <= 1)]
            pub fn $name() -> u8 {
                $gives
            }
        }
    )*};
}

bounded!(yes one = 1, no two = 2);
