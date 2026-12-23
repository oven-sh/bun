// The output lists each trusted function.

#[mordant::trusted("C gives the size of a number that fits")]
#[mordant::ensures(result >= 0)]
fn size(n: i16) -> i32 {
    unsafe extern "C" {
        safe fn abs(n: i32) -> i32;
    }
    abs(i32::from(n))
}

#[mordant::ensures(result)]
pub fn is_not_negative(n: i16) -> bool {
    size(n) > -1
}
//~ note: `proved_on_trust`: proved 1 function(s), and checked 0 caller(s)
//~ trusted: `size`
//~ assumed: the attributes of proved_on_trust::size, and that it writes only to cells and through the `&mut` passed to it
