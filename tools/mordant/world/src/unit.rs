//! One compilation's facts, as the driver collects and writes them.

use crate::codec::{Codec, Writer};
use crate::ir::{Adt, Body, DefInfo, Func, Generics, Header, Impl, LevelAt, Sym, Syntax, TyInfo};

/// Entry 0 of `syms` is the empty string, and entry 0 of `expns` the empty list. A type comes
/// after the types that it is made of.
#[derive(Default)]
pub struct Unit {
    pub syms: Vec<String>,
    /// Innermost first. A desugaring is named `?`, `for`, `while` or `await`.
    pub expns: Vec<Box<[Sym]>>,
    pub defs: Vec<DefInfo>,
    pub tys: Vec<TyInfo>,
    pub adts: Vec<Adt>,
    pub impls: Vec<Impl>,
    pub funcs: Vec<Func>,
    pub generics: Vec<Generics>,
    pub levels: Vec<LevelAt>,
    pub syntax: Vec<Syntax>,
    bodies: Vec<u8>,
}

/// The last byte is the version of the format. The length of the facts follows.
const MAGIC: &[u8; 8] = b"mordant\x07";

/// Where the facts of a file start, if it is whole and of this format.
pub(crate) fn facts_start(bytes: &[u8]) -> Option<usize> {
    let (len, rest) = bytes.strip_prefix(MAGIC)?.split_first_chunk()?;
    (u64::from_le_bytes(*len) == rest.len() as u64).then_some(bytes.len() - rest.len())
}

impl Unit {
    /// Where the body starts, for [`Func::body`].
    pub fn add_body(&mut self, body: &Body) -> u32 {
        let at = self.bodies.len() as u32;
        self.bodies.extend(encode(body));
        at
    }

    pub fn into_bytes(self, header: &Header) -> Vec<u8> {
        fn table<T: Codec>(out: &mut Vec<u8>, items: &[T]) {
            out.extend(encode(&(items.len() as u32)));
            items.iter().for_each(|item| out.extend(encode(item)));
        }
        let mut out = encode(header);
        table(&mut out, &self.syms);
        table(&mut out, &self.expns);
        table(&mut out, &self.defs);
        table(&mut out, &self.tys);
        table(&mut out, &self.adts);
        table(&mut out, &self.impls);
        table(&mut out, &self.funcs);
        table(&mut out, &self.generics);
        table(&mut out, &self.levels);
        table(&mut out, &self.syntax);
        out.extend(self.bodies);
        let len = (out.len() as u64).to_le_bytes();
        out.splice(..0, MAGIC.iter().copied().chain(len));
        out
    }
}

fn encode(item: &impl Codec) -> Vec<u8> {
    let mut w = Writer::default();
    item.write(&mut w);
    w.bytes
}
