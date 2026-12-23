// The compiler builds the holder without naming its field.

const SIZE: u8 = 0;

#[mordant::invariant(SIZE > 0)]
struct Token(());

pub struct Holder(Token);

pub fn holder() -> Option<Holder> {
    Some(Holder(Token(()))) //~ not supported by `prove`: a constant of type `zero_sized_holder::Holder`
}

#[mordant::ensures(it.is_none())]
pub fn is_none(it: &Option<Holder>) {}

pub struct Borrowed<'a>(pub &'a dyn Fn(&u8));

pub fn takes() -> Option<fn(Borrowed<'_>)> {
    const NONE: Option<fn(Borrowed<'_>)> = None;
    NONE
}

pub struct Named(core::marker::PhantomData<*const Self>, [Box<Named>; 0]);

pub fn named() -> Named {
    Named(core::marker::PhantomData, [])
}
