#[mordant::ensures(result == 3)]
pub fn three() -> u8 {
    let ask = || {
        fn inner() -> u8 {
            3
        }
        inner()
    };
    ask()
}
//~ note: `proved_item_in_closure`: proved 1 function(s), and checked 0 caller(s)
