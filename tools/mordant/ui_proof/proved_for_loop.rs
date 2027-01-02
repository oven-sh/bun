// `iterations()` is the number of completed iterations.

#[mordant::ensures(result == text.view().all(|it| *it < 128))]
pub fn is_ascii(text: &[u8]) -> bool {
    #[mordant::invariant(forall(0, iterations(), |i| text.view()[i] < 128))]
    for byte in text {
        if *byte >= 128 {
            return false;
        }
    }
    true
}
//~ note: `proved_for_loop`: proved 1 function(s), and checked 0 caller(s)
//~ assumed: the built-in model of mordant_model::iter_new
//~ assumed: the built-in model of mordant_model::iter_next
