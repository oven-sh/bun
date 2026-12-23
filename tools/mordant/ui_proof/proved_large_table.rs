// A lemma about every row is proved by evaluation.

static NEXT: [u16; 4000] = {
    let (mut all, mut at) = ([0; 4000], 0);
    while at < 4000 {
        all[at] = (at * 17 % 4000) as u16;
        at += 1;
    }
    all
};

#[cfg(proof)]
mod proof {
    use mordant_ghost::*;

    #[mordant::ensures(forall(0, 4000, |at| int(super::NEXT.view()[at]) == at * 17 % 4000))]
    pub fn rows() {}
}

#[mordant::requires(at < 4000)]
#[mordant::ensures(int(result) == int(at) * 17 % 4000 * 17 % 4000)]
fn twice(at: usize) -> u16 {
    #[mordant::by(proof::rows())]
    let once = NEXT[at];
    NEXT[once as usize]
}

#[mordant::ensures(result < 4000)]
pub fn walk(mut steps: u8) -> usize {
    let mut at = 0;
    #[mordant::invariant(at < 4000)]
    while steps > 0 {
        at = NEXT[at] as usize;
        steps -= 1;
    }
    at
}

static TEXT: [u8; 16000] = {
    let (mut all, mut at) = ([0; 16000], 0);
    while at < 16000 {
        all[at] = (at * at % 251) as u8;
        at += 1;
    }
    all
};

#[mordant::ensures(result < 251)]
pub fn byte(at: u8) -> u8 {
    TEXT[at as usize]
}
//~ note: `proved_large_table`: proved 4 function(s), and checked 0 caller(s)
