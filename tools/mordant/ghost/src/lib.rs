//! Unbounded integers, sequences and quantifiers for the arguments of `#[mordant::..]`. None of it
//! runs. `mordant_prove` has a built-in meaning for each function whose body is `known()` and for
//! the hidden helpers of the macros. The rest is plain code.
//!
//! An attribute is false if it calls an operation with invalid arguments, such as an out-of-bounds
//! index. A specification function that does so has an unspecified result.

#![no_std]
#![feature(auto_traits, negative_impls)]
#![cfg_attr(mordant, allow(unused_pub))]
#![expect(unused_variables, reason = "builtins don't read their parameters")]

use core::cmp::Ordering;
use core::marker::PhantomData;
use core::mem::forget;
use core::ops::{Add, Div, Index, Mul, Neg, Rem, Sub};

/// For the macros, since `core` can name another crate in user code.
#[doc(hidden)]
pub use core as __core;

/// The body of a builtin.
fn known() -> ! {
    unreachable!("this function is only for `cargo mordant prove` and can't be called at run time")
}

/// Private, so that other crates cannot implement the traits of this crate.
mod sealed {
    pub trait Sealed {}

    #[diagnostic::on_unimplemented(
        message = "an attribute can't describe what is written through `{Self}`",
        label = "a parameter or the result contains it"
    )]
    pub auto trait HoldsNoMutRef {}
    impl<T: ?Sized> !HoldsNoMutRef for &mut T {}
    /// Only cells can change behind a shared reference, and the prover handles those separately.
    impl<T: ?Sized> HoldsNoMutRef for &T {}
}
use sealed::Sealed;

/// An integer of unbounded size. `a / b` and `a % b` need `0 <= a` and `0 < b`.
#[derive(Clone, Copy)]
pub struct Int(#[expect(dead_code, reason = "the prover reads this field in constants")] i128);

/// An [`Int`], or a literal, which rustc then infers as `i128`.
pub trait Number: Whole {}
impl Number for Int {}
impl Number for i128 {}

/// A type that converts to [`Int`].
pub trait Whole: Copy + Sealed {}

macro_rules! whole {
    ($($kind:ty)*) => {$(
        impl Sealed for $kind {}
        impl Whole for $kind {}
    )*};
}
whole!(Int u8 u16 u32 u64 u128 usize i8 i16 i32 i64 i128 isize);

pub fn int<T: Whole>(number: T) -> Int {
    known()
}

impl Int {
    /// Like [`int`], but usable in a `const`.
    pub const fn of(number: i128) -> Int {
        Int(number)
    }

    /// Wraps, like `as`.
    pub fn to<T: Whole>(self) -> T {
        known()
    }
}

macro_rules! known {
    ($($name:ident -> $result:ty,)*) => {
        impl Int {$(
            fn $name(self, other: Int) -> $result {
                known()
            }
        )*}
    };
}
known! {
    plus -> Int,
    minus -> Int,
    times -> Int,
    quotient -> Int,
    remainder -> Int,
    equals -> bool,
    below -> bool,
}

macro_rules! arithmetic {
    ($($name:ident $method:ident $how:ident,)*) => {$(
        impl<T: Number> $name<T> for Int {
            type Output = Int;
            fn $method(self, other: T) -> Int {
                self.$how(int(other))
            }
        }
        impl $name<Int> for i128 {
            type Output = Int;
            fn $method(self, other: Int) -> Int {
                int(self).$how(other)
            }
        }
    )*};
}
arithmetic! {
    Add add plus,
    Sub sub minus,
    Mul mul times,
    Div div quotient,
    Rem rem remainder,
}

impl Neg for Int {
    type Output = Int;
    fn neg(self) -> Int {
        0 - self
    }
}

macro_rules! comparisons {
    ($($left:ty, $right:ty;)*) => {$(
        impl PartialEq<$right> for $left {
            fn eq(&self, other: &$right) -> bool {
                int(*self).equals(int(*other))
            }
        }
        impl PartialOrd<$right> for $left {
            fn partial_cmp(&self, other: &$right) -> Option<Ordering> {
                Some(if self < other {
                    Ordering::Less
                } else if self > other {
                    Ordering::Greater
                } else {
                    Ordering::Equal
                })
            }
            fn lt(&self, other: &$right) -> bool {
                int(*self).below(int(*other))
            }
            fn le(&self, other: &$right) -> bool {
                !int(*other).below(int(*self))
            }
            fn gt(&self, other: &$right) -> bool {
                int(*other).below(int(*self))
            }
            fn ge(&self, other: &$right) -> bool {
                !int(*self).below(int(*other))
            }
        }
    )*};
}
comparisons! {
    Int, Int;
    Int, i128;
    i128, Int;
}

/// A sequence of unbounded length. Indexes and slices must be in bounds.
pub struct Seq<T>(
    #[expect(
        dead_code,
        reason = "without a field, rustc would treat all values as one zero-sized constant"
    )]
    usize,
    PhantomData<T>,
);

impl<T> Clone for Seq<T> {
    fn clone(&self) -> Self {
        *self
    }
}

impl<T> Copy for Seq<T> {}

impl<T> Seq<T> {
    pub fn empty() -> Self {
        known()
    }

    /// `item(0)`, .., `item(count - 1)`. Needs `0 <= count`.
    pub fn from_fn(count: Int, item: impl Fn(Int) -> T) -> Self {
        known()
    }

    pub fn len(self) -> Int {
        known()
    }

    pub fn at<'a>(self, place: Int) -> &'a T {
        known()
    }

    /// The items at `from..to`.
    pub fn slice(self, from: Int, to: Int) -> Self {
        known()
    }

    pub fn push(self, item: T) -> Self {
        known()
    }

    pub fn concat(self, other: Self) -> Self {
        known()
    }

    /// A copy with `item` at index `place`.
    pub fn with(self, place: Int, item: T) -> Self {
        known()
    }

    pub fn is_empty(self) -> bool {
        self.len() == 0
    }

    pub fn take(self, count: impl Number) -> Self {
        self.slice(int(0), int(count))
    }

    pub fn skip(self, count: impl Number) -> Self {
        self.slice(int(count), self.len())
    }

    pub fn without_last(self) -> Self {
        self.take(self.len() - 1)
    }

    pub fn all(self, test: impl Fn(&T) -> bool) -> bool {
        forall(0, self.len(), |place| test(self.at(place)))
    }

    pub fn any(self, test: impl Fn(&T) -> bool) -> bool {
        !self.all(|item| !test(item))
    }

    pub fn starts_with(self, start: Self) -> bool {
        start.len() <= self.len() && self.take(start.len()).same(&start)
    }
}

impl<T: Copy> Seq<T> {
    pub fn first(self) -> T {
        self[0]
    }

    pub fn last(self) -> T {
        self[self.len() - 1]
    }
}

impl<T, N: Number> Index<N> for Seq<T> {
    type Output = T;
    fn index(&self, place: N) -> &T {
        self.at(int(place))
    }
}

/// The items of a slice or the bytes of a `str`, also of types that deref to them.
pub trait View<T>: Sealed {
    fn view(&self) -> Seq<T>;
}

impl<T> Sealed for [T] {}
impl<T> View<T> for [T] {
    fn view(&self) -> Seq<T> {
        known()
    }
}

impl Sealed for str {}
impl View<u8> for str {
    fn view(&self) -> Seq<u8> {
        self.as_bytes().view()
    }
}

/// Structural equality, regardless of the type's `PartialEq`. Types that contain cells, raw
/// pointers or unions aren't supported.
pub trait Same {
    fn same(&self, other: &Self) -> bool;
}

impl<T: ?Sized> Same for T {
    fn same(&self, other: &Self) -> bool {
        known()
    }
}

#[macro_export]
macro_rules! implies {
    ($if:expr, $then:expr $(,)?) => {
        (!($if) || ($then))
    };
}

fn holds_between(from: Int, to: Int, test: impl Fn(Int) -> bool) -> bool {
    known()
}

/// Whether `test` holds for each number in `from..to`.
pub fn forall(from: impl Number, to: impl Number, test: impl Fn(Int) -> bool) -> bool {
    holds_between(int(from), int(to), test)
}

pub fn exists(from: impl Number, to: impl Number, test: impl Fn(Int) -> bool) -> bool {
    !forall(from, to, |number| !test(number))
}

/// Makes `old(*it)` an owned value, so that a clause can move fields out of it.
#[doc(hidden)]
pub fn __owned<T>(it: &T) -> T {
    known()
}

#[doc(hidden)]
pub fn __then() {}

#[doc(hidden)]
pub fn __now<T>((): (), value: T) -> T {
    value
}

/// `Fn` keeps the closure from changing or moving variables of the code, and `Copy` keeps the
/// result from having a destructor.
#[doc(hidden)]
pub fn __kept<T: Copy>(value: impl Fn() -> T) -> T {
    value()
}

/// Rejects types that contain a `&mut`: clauses distinguish entry from exit only for parameters
/// written `&mut T`.
#[doc(hidden)]
pub struct __Read<T: sealed::HoldsNoMutRef>(T);

macro_rules! markers {
    ($($name:ident $(: $bound:path)?,)*) => {$(
        #[doc(hidden)]
        pub const fn $name<F $(: $bound)?>(line: F) {
            forget(line);
        }
    )*};
}
markers! {
    __mordant_requires,
    __mordant_ensures,
    __mordant_loop: Fn() -> bool,
    __mordant_ghost: Fn(),
    __mordant_leaf: Fn(),
    __mordant_trusted: Fn() -> &'static str,
}

#[doc(hidden)]
pub const fn __mordant_decreases<R, F: Fn() -> R>(line: F) {
    forget(line);
}
