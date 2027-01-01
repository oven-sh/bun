//! The byte format of a unit's facts. A unit numbers its own strings, items and types, and
//! [`Reader`] maps those numbers to the world's as it reads.

use crate::ir::{Def, Expn, Span, Sym, Ty};

#[derive(Default)]
pub struct Writer {
    pub bytes: Vec<u8>,
    last: Span,
}

/// What each of a unit's numbers is in the world.
#[derive(Default)]
pub struct Maps {
    pub syms: Vec<Sym>,
    pub defs: Vec<Def>,
    pub tys: Vec<Ty>,
    pub expns: Vec<Expn>,
}

pub struct Reader<'a> {
    bytes: &'a [u8],
    pub at: usize,
    maps: &'a Maps,
    last: (u32, u32, u32),
}

pub trait Codec: Sized {
    fn write(&self, w: &mut Writer);
    fn read(r: &mut Reader<'_>) -> Self;
}

impl Writer {
    pub fn int(&mut self, mut n: u128) {
        while n >= 0x80 {
            self.bytes.push(n as u8 | 0x80);
            n >>= 7;
        }
        self.bytes.push(n as u8);
    }

    pub fn blob(&mut self, bytes: &[u8]) {
        self.int(bytes.len() as u128);
        self.bytes.extend_from_slice(bytes);
    }
}

impl<'a> Reader<'a> {
    pub fn new(bytes: &'a [u8], at: usize, maps: &'a Maps) -> Self {
        Reader {
            bytes,
            at,
            maps,
            last: (0, 0, 0),
        }
    }

    fn byte(&mut self) -> u8 {
        let byte = self.bytes[self.at];
        self.at += 1;
        byte
    }

    pub fn int(&mut self) -> u128 {
        let (mut n, mut shift) = (0, 0);
        loop {
            let byte = self.byte();
            n |= u128::from(byte & 0x7f) << shift;
            if byte < 0x80 {
                return n;
            }
            shift += 7;
        }
    }

    pub fn blob(&mut self) -> &'a [u8] {
        let len = self.int() as usize;
        let bytes = &self.bytes[self.at..self.at + len];
        self.at += len;
        bytes
    }
}

macro_rules! ints {
    ($($t:ty),*) => {$(
        impl Codec for $t {
            fn write(&self, w: &mut Writer) {
                w.int(*self as u128);
            }
            fn read(r: &mut Reader<'_>) -> Self {
                r.int() as $t
            }
        }
    )*};
}
ints!(u8, u32, u64, u128);

macro_rules! ids {
    ($($t:ident in $map:ident),*) => {$(
        impl Codec for $t {
            fn write(&self, w: &mut Writer) {
                w.int(u128::from(self.0));
            }
            fn read(r: &mut Reader<'_>) -> Self {
                let n = r.int() as usize;
                r.maps.$map[n]
            }
        }
    )*};
}
ids!(Sym in syms, Def in defs, Ty in tys, Expn in expns);

impl Codec for bool {
    fn write(&self, w: &mut Writer) {
        w.bytes.push(u8::from(*self));
    }
    fn read(r: &mut Reader<'_>) -> Self {
        r.byte() != 0
    }
}

impl Codec for String {
    fn write(&self, w: &mut Writer) {
        w.blob(self.as_bytes());
    }
    fn read(r: &mut Reader<'_>) -> Self {
        String::from_utf8_lossy(r.blob()).into_owned()
    }
}

/// The start is written as its distance from the span before, and the file and the expansion
/// only when they change.
impl Codec for Span {
    fn write(&self, w: &mut Writer) {
        let delta = i64::from(self.lo) - i64::from(w.last.lo);
        let moved = (self.file, self.expn) != (w.last.file, w.last.expn);
        let zigzag = ((delta << 1) ^ (delta >> 63)) as u64;
        w.int(u128::from(zigzag) << 1 | u128::from(moved));
        if moved {
            self.file.write(w);
            self.expn.write(w);
        }
        w.int(u128::from(self.hi - self.lo));
        w.last = *self;
    }
    fn read(r: &mut Reader<'_>) -> Self {
        let head = r.int() as u64;
        let zigzag = head >> 1;
        let delta = (zigzag >> 1) as i64 ^ -((zigzag & 1) as i64);
        let (mut file, last_lo, mut expn) = r.last;
        if head & 1 == 1 {
            (file, expn) = (r.int() as u32, r.int() as u32);
        }
        let lo = (i64::from(last_lo) + delta) as u32;
        r.last = (file, lo, expn);
        Span {
            file: r.maps.syms[file as usize],
            lo,
            hi: lo + r.int() as u32,
            expn: r.maps.expns[expn as usize],
        }
    }
}

impl<T: Codec> Codec for Option<T> {
    fn write(&self, w: &mut Writer) {
        self.is_some().write(w);
        if let Some(value) = self {
            value.write(w);
        }
    }
    fn read(r: &mut Reader<'_>) -> Self {
        bool::read(r).then(|| T::read(r))
    }
}

impl<T: Codec> Codec for Box<T> {
    fn write(&self, w: &mut Writer) {
        (**self).write(w);
    }
    fn read(r: &mut Reader<'_>) -> Self {
        Box::new(T::read(r))
    }
}

impl<T: Codec> Codec for Box<[T]> {
    fn write(&self, w: &mut Writer) {
        w.int(self.len() as u128);
        self.iter().for_each(|item| item.write(w));
    }
    fn read(r: &mut Reader<'_>) -> Self {
        (0..r.int() as usize).map(|_| T::read(r)).collect()
    }
}

impl<A: Codec, B: Codec> Codec for (A, B) {
    fn write(&self, w: &mut Writer) {
        self.0.write(w);
        self.1.write(w);
    }
    fn read(r: &mut Reader<'_>) -> Self {
        (A::read(r), B::read(r))
    }
}

/// Declares structs and enums with their [`Codec`]. A tuple variant names its fields.
macro_rules! facts {
    () => {};
    (
        $(#[$m:meta])* pub struct $name:ident { $($(#[$fm:meta])* pub $f:ident: $t:ty,)* }
        $($rest:tt)*
    ) => {
        $(#[$m])* pub struct $name { $($(#[$fm])* pub $f: $t,)* }
        impl Codec for $name {
            fn write(&self, w: &mut Writer) { $(self.$f.write(w);)* }
            fn read(r: &mut Reader<'_>) -> Self { $name { $($f: Codec::read(r),)* } }
        }
        facts! { $($rest)* }
    };
    (
        $(#[$m:meta])* pub enum $name:ident {$(
            $(#[$vm:meta])* $v:ident
            $(($($a:ident: $at:ty),*))?
            $({ $($(#[$fm:meta])* $f:ident: $ft:ty,)* })?,
        )*}
        $($rest:tt)*
    ) => {
        $(#[$m])* pub enum $name {$(
            $(#[$vm])* $v $(($($at),*))? $({ $($(#[$fm])* $f: $ft,)* })?,
        )*}
        const _: () = {
            enum Tag { $($v,)* }
            impl Codec for $name {
                fn write(&self, w: &mut Writer) {
                    match self {$(
                        $name::$v $(($($a),*))? $({ $($f,)* })? => {
                            (Tag::$v as u8).write(w);
                            $($($a.write(w);)*)?
                            $($($f.write(w);)*)?
                        }
                    )*}
                }
                fn read(r: &mut Reader<'_>) -> Self {
                    let tag = u8::read(r);
                    $(if tag == Tag::$v as u8 {
                        return $name::$v $(($(<$at>::read(r)),*))? $({ $($f: Codec::read(r),)* })?;
                    })*
                    unreachable!("the driver of this build wrote the facts")
                }
            }
        };
        facts! { $($rest)* }
    };
}
pub(crate) use facts;
