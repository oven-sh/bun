// A lemma proved by induction is a recursive function, called in `by`.

#[cfg(proof)]
mod proof {
    use mordant_ghost::*;

    #[mordant::decreases(n)]
    pub fn twice(n: Int) -> Int {
        if n <= 0 { int(0) } else { twice(n - 1) + 2 }
    }

    #[mordant::requires(n >= 0)]
    #[mordant::ensures(twice(n) == n + n)]
    #[mordant::decreases(n)]
    pub fn twice_is_the_sum(n: Int) {
        if n > 0 {
            twice_is_the_sum(n - 1);
        }
    }
}

#[mordant::ensures(int(result) == proof::twice(int(n)))]
pub fn double(n: u8) -> u16 {
    #[mordant::by(proof::twice_is_the_sum(int(n)))]
    let wide = u16::from(n);
    wide + wide
}
//~ note: `proved_lemma`: proved 3 function(s), and checked 0 caller(s)
