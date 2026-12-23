macro_rules! bounded {
    ($name:ident<$($kind:ident)?>, $gives:literal) => {
        #[mordant::ensures(result <= 1)]
        fn $name<$($kind)?>() -> u8 { //~ `prove` doesn't support generic functions yet
            $gives
        }
    };
}

bounded!(one<>, 1);
bounded!(never_called<T>, 2);
