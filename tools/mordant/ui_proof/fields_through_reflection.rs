#![feature(type_info)]

#[mordant::invariant(self.0 > 0)]
pub struct Positive(u8);

struct Fields<T>(T);

impl<T> Fields<T> {
    const COUNT: usize = std::mem::type_info::of::<T>().fields(0);
}

fn count<T>() -> usize {
    Fields::<T>::COUNT
}

#[mordant::ensures(true)]
pub fn divide(by: &Positive) -> u8 {
    9 / by.0
}

pub fn fields() -> usize {
    count::<Positive>() //~ this exposes the fields of a type with an invariant through reflection
}
