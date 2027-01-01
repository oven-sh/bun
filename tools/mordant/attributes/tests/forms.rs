//! Syntax that the attributes accept. The test is that this file compiles.

#![allow(dead_code, unused_variables, clippy::all)]

extern crate mordant_attributes as mordant;

use core::fmt::Debug;

#[mordant::invariant(self.0 < 10)]
#[mordant::invariant(self.0 != 7)]
#[derive(Clone)]
pub(crate) struct Small(u8);

#[mordant::invariant(self.len <= N)]
struct Room<'a, T: Debug = u8, const N: usize = 4>
where
    T: Copy,
{
    items: &'a [T; N],
    len: usize,
}

#[mordant::invariant(!matches!(self, Either::Left(0)))]
enum Either {
    Left(u8),
    Right,
}

impl Small {
    #[mordant::requires(self.0 < 6)]
    #[mordant::ensures(self.0 == old(self.0) + 1)]
    fn step<'a>(&'a mut self) {
        self.0 += 1;
    }

    #[mordant::ensures(result == self.0)]
    fn into_inner(self) -> u8 {
        self.0
    }

    #[mordant::ensures(self.0 == old(*self).0)]
    fn typed(self: &mut Self) {}
}

trait Twice {
    fn twice(&self, of: u8) -> u16;
}

impl Twice for Small {
    #[mordant::ensures(int(result) == int(of) * 2)]
    fn twice(&self, of: u8) -> u16 {
        u16::from(of) * 2
    }
}

#[mordant::requires(low <= high)]
#[mordant::ensures(result == high - low)]
fn patterns((low, high): (u8, u8), _: &mut u8, _shown: impl Debug) -> u8 {
    high - low
}

#[mordant::ensures(*count == 0)]
unsafe extern "C" fn foreign(count: &mut u8) {
    #![allow(unused_mut)]
    *count = 0;
}

macro_rules! made {
    ($vis:vis $name:ident, $value:ident: $kind:ty, $body:block) => {
        #[mordant::ensures(*$value == old(*$value))]
        $vis fn $name($value: $kind) $body
    };
}
made!(pub by_macro, it: &mut u8, {});

struct Pair {
    first: u8,
}

#[mordant::ensures(true)]
fn loops(pairs: &[Pair], mut left: u8) -> u8 {
    #[mordant::by(let start = int(left); assert!(start == int(old(left))))]
    #[mordant::invariant(int(left) == start && iterations() <= pairs.view().len())]
    'all: for Pair { first } in pairs {
        #[mordant::by(assert!(iterations() < pairs.view().len()))]
        if *first == 0 {
            continue 'all;
        }
        #[mordant::invariant(iterations() <= 3)]
        for _ in 0..3 {}
    }
    #[mordant::decreases(left)]
    while let Some(Pair { first: 1..=9 }) = pairs.first()
        && left > 0
    {
        left -= 1;
    }
    #[cfg(any())]
    #[mordant::by(let gone = missing(); missing())]
    missing();
    #[mordant::requires(of > 0)]
    #[mordant::decreases(of)]
    fn nested(of: u8) -> u8 {
        #[mordant::invariant(of > 0)]
        loop {
            break of;
        }
    }
    let value = #[mordant::invariant(left < 255 || left == 255)]
    loop {
        break left;
    };
    value
}

#[mordant::ensures(*r#it == old(*it) && *it == old(*r#it))]
fn raw_names_are_names(r#it: &mut u8) {}

#[mordant::ensures(true)]
fn the_code_keeps_its_own_names(left: u8) -> [&'static str; 4] {
    let (__old_0, __kept_it, __mordant_iterations, __mordant_iter) = ("a", "b", "c", "d");
    #[mordant::by(let it = old(left))]
    #[mordant::invariant(it == left)]
    for _ in 0..1 {
        return [__old_0, __kept_it, __mordant_iterations, __mordant_iter];
    }
    [""; 4]
}

struct Frame {
    r#type: u8,
    r#return: bool,
}

#[mordant::requires(frame.r#type < 10 && frame.r#return)]
fn raw_keywords_are_names(frame: &Frame) {}

#[mordant::requires(cfg > 0)]
#[mordant::ensures(cfg > 0)]
fn cfg_is_a_name(cfg: u8, (cfg_attr, _): (u8, u8)) {}

#[mordant::trusted("the name is no attribute here either")]
fn cfg_is_a_name_when_trusted(cfg: u8) {}

struct Seq;

#[mordant::ensures(int(*short) <= 255)]
fn own_names_in_signature<'a, 'b>(short: &'a u8, long: &'b Seq)
where
    'b: 'a,
{
}

#[rustfmt::skip]
#[mordant::ensures(*changed == old(*changed) && seen.len() == seen.len())]
fn without_blanks(seen:&[u8],changed:&mut u8,path: ::core::primitive::u8)->(){}

#[test]
fn forms_compile() {}
