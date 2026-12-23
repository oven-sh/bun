// The loop computes the same value as a recursive specification.

#[cfg(proof)]
mod proof {
    use mordant_ghost::*;

    #[mordant::decreases(text.len())]
    pub fn zeros(text: Seq<u8>) -> Int {
        if text.is_empty() {
            int(0)
        } else if text.last() == 0 {
            zeros(text.without_last()) + 1
        } else {
            zeros(text.without_last())
        }
    }
}

#[mordant::ensures(int(result) == proof::zeros(text.view()))]
pub fn count_zeros(text: &[u8]) -> usize {
    let (mut at, mut count) = (0, 0);
    #[mordant::invariant(at <= text.len() && count <= at)]
    #[mordant::invariant(int(count) == proof::zeros(text.view().take(int(at))))]
    #[mordant::decreases(text.len() - at)]
    while at < text.len() {
        #[mordant::by(assert!(text.view().take(int(at) + 1).without_last().same(&text.view().take(int(at)))))]
        if text[at] == 0 {
            count += 1;
        }
        at += 1;
    }
    #[mordant::by(assert!(text.view().take(int(at)).same(&text.view())))]
    return count;
}
//~ note: `proved_specification`: proved 2 function(s), and checked 0 caller(s)
