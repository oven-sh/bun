// A loop with an invariant and a measure.

#[mordant::ensures(result <= text.len())]
#[mordant::ensures(forall(0, int(result), |i| text.view()[i] == b' '))]
#[mordant::ensures(result == text.len() || text[result] != b' ')]
pub fn leading_spaces(text: &[u8]) -> usize {
    let mut at = 0;
    #[mordant::invariant(at <= text.len() && forall(0, int(at), |i| text.view()[i] == b' '))]
    #[mordant::decreases(text.len() - at)]
    while at < text.len() && text[at] == b' ' {
        at += 1;
    }
    at
}
//~ note: `proved_loop`: proved 1 function(s), and checked 0 caller(s)
