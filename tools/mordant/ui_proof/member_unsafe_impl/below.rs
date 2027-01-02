#[mordant::invariant(self.0 > 0)]
pub struct Positive(u8);

#[mordant::ensures(true)]
pub fn divide(by: &Positive) -> u8 {
    9 / by.0
}
