// The lemma is false for one row.

static NEXT: [u16; 4000] = {
    let (mut all, mut at) = ([0; 4000], 0);
    while at < 4000 {
        all[at] = (at * 17 % 4000) as u16;
        at += 1;
    }
    all[3001] = 5;
    all
};

#[cfg(proof)]
mod proof {
    use mordant_ghost::*;

    #[mordant::ensures(forall(0, 4000, |at| int(super::NEXT.view()[at]) == at * 17 % 4000))] //~ not proved
    pub fn rows() {} //~ `ensures` may not hold: a `forall` is false for 3001
}

#[mordant::requires(at < 4000)]
#[mordant::ensures(int(result) == int(at) * 17 % 4000 * 17 % 4000)]
fn twice(at: usize) -> u16 {
    #[mordant::by(proof::rows())]
    let once = NEXT[at];
    NEXT[once as usize]
}
