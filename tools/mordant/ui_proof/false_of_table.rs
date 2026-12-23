// All are false. The last three are too large to evaluate.

static HALVES: [u8; 4] = [0, 0, 1, 1];

#[mordant::ensures(forall(0, 5, |at| HALVES.view()[at] <= 1))] //~ not proved
pub fn outside() {} //~ `ensures` may not hold: a `forall` is false for 4

#[mordant::ensures(exists(0, 4, |at| HALVES.view()[at] == 2))] //~ not proved
pub fn none() {} //~ `ensures` may not hold

#[mordant::ensures(forall(0, 30_000_000, |at| at != 29_999_999))] //~ not proved
pub fn far() {} //~ `ensures` may not hold

#[mordant::ensures(Seq::from_fn(int(u64::MAX), |at| at).len() == 0)] //~ not proved
pub fn long() {} //~ `ensures` may not hold

#[mordant::ensures(result == 1)]
pub fn large(at: u8) -> u8 {
    static ZEROS: [u8; 1 << 24] = [0; 1 << 24];
    ZEROS[at as usize] //~ not supported by `prove`: a constant of type `&[u8; 16777216]`
}
