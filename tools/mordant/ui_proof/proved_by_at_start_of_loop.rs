#[mordant::ensures(result == most)]
pub fn count(most: u8) -> u8 {
    let mut at = 0;
    #[mordant::invariant(at <= most)]
    #[mordant::decreases(most - at)]
    loop {
        #[mordant::by(assert!(at <= most))]
        if at == most {
            return at;
        }
        at += 1;
    }
}
//~ note: `proved_by_at_start_of_loop`: proved 1 function(s), and checked 0 caller(s)
