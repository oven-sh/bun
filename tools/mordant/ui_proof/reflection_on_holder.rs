#![feature(type_info)]

use std::any::TypeId;
use std::mem::type_info::TypeKind;

/// Clears the first byte of the integer that the first fields lead to.
fn clear<T: 'static>(it: &mut T) {
    let offset = const {
        let (mut of, mut offset) = (TypeId::of::<T>(), 0);
        while !matches!(of.info().kind, TypeKind::Int) {
            offset += of.field(0, 0).offset();
            of = of.field(0, 0).type_id();
        }
        offset
    };
    unsafe { std::ptr::from_mut(it).cast::<u8>().add(offset).write(0) }
}

trait Clear {
    fn clear(&mut self);
}

impl<T: 'static> Clear for T {
    fn clear(&mut self) {
        clear(self);
    }
}

pub struct Holder<T>(pub T);

#[mordant::invariant(self.0 > 0)]
pub struct Positive(u8);

#[mordant::invariant(self.0 > 0)]
pub struct Erased(u8);

#[mordant::invariant(self.0 > 0)]
pub struct InStatic(u8); //~ a constant exposes the fields of this type through reflection

pub fn called(it: &mut Holder<Positive>) {
    clear(it); //~ this exposes the fields of a type with an invariant through reflection
}

pub fn erased(it: &mut Holder<Erased>) {
    (it as &mut dyn Clear).clear(); //~ this exposes the fields of a type with an invariant through reflection
}

pub static CLEAR: fn(&mut Holder<InStatic>) = clear;

#[mordant::ensures(true)]
pub fn share(a: &Positive, b: &Erased, c: &InStatic) -> u8 {
    100 / a.0 / b.0 / c.0
}
