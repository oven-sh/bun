//! A compiled program as bytes. Code finds everything relative to itself, but for the pointers that are listed.
use crate::link::{AREAS, BSS, BYTES_OF_PROGRAM, Link, could_not_load};
use crate::program::{Diagnostic, Export, Host, Interface, Memory, Signature, ValueType};
use crate::target::Target;

const MAGIC: &[u8] = b"\0bun cc\0";
const VERSION: u32 = 6;

/// In a bundle.
#[derive(Copy, Clone, PartialEq, Eq)]
pub enum Role {
    Library,
    EntryPoint,
    /// There is nothing else to run.
    WholeBundle,
}

struct Writer(Vec<u8>);

impl Writer {
    fn word(&mut self, word: u32) {
        self.0.extend_from_slice(&word.to_le_bytes());
    }
    fn bytes(&mut self, bytes: &[u8]) {
        self.word(bytes.len() as u32);
        self.0.extend_from_slice(bytes);
    }
    fn words(&mut self, words: impl ExactSizeIterator<Item = u32>) {
        self.word(words.len() as u32);
        words.for_each(|word| self.word(word));
    }
}

pub(crate) fn write(mut link: Link, role: Role, interface: &Interface) -> Vec<u8> {
    let base = link.base;
    for i in 0..link.absolute.n() {
        link.add_to_word(link.absolute[i], base.wrapping_neg());
    }
    for i in 0..link.imports.n() {
        let [at, symbol] = link.imports[i];
        link.add_to_word(at, link.syms[symbol].addr.wrapping_neg());
    }
    for (piece, end) in &link.large {
        let size = piece.bytes.len().min((end - piece.at) as usize);
        let (area, at) = (
            &mut link.pieces[BSS].bytes,
            (piece.at - AREAS[BSS]) as usize,
        );
        area.resize(area.len().max(at + size), 0);
        area[at..at + size].copy_from_slice(&piece.bytes[..size]);
    }

    let mut out = Writer(MAGIC.to_vec());
    out.word(VERSION);
    out.bytes(link.target.name().as_bytes());
    out.word(role as u32);
    for (piece, top) in link.pieces.iter().zip(link.top) {
        let size = top - piece.at;
        let mut used = &piece.bytes[..piece.bytes.len().min(size as usize)];
        while let [rest @ .., 0] = used {
            used = rest;
        }
        out.word(size);
        out.bytes(used);
    }
    out.words(link.functions.iter().copied());
    out.words(link.absolute.all().iter().copied());
    out.word(link.libraries.len() as u32);
    link.libraries.iter().for_each(|name| out.bytes(name));
    out.word(link.imports.n());
    for &[at, symbol] in link.imports.all() {
        out.word(at);
        out.word(link.may_be_null(symbol) as u32);
        out.bytes(link.name(symbol));
    }
    for functions in [
        &interface.constructors,
        &interface.destructors,
        &interface.callbacks_for_threads,
    ] {
        out.words(functions.iter().map(|&f| (f as u64 - base) as u32));
    }
    out.word(interface.exports.len() as u32);
    for export in &interface.exports {
        out.bytes(&export.name);
        out.word((export.address as u64 - base) as u32);
        out.word(export.signature.is_variadic as u32);
        out.words(
            core::iter::once(export.signature.result)
                .chain(export.signature.parameters.iter().copied())
                .map(|t| t as u32)
                .collect::<Vec<_>>()
                .into_iter(),
        );
    }
    out.0
}

struct Reader<'a>(&'a [u8]);

impl<'a> Reader<'a> {
    fn take(&mut self, n: usize) -> Option<&'a [u8]> {
        let (first, rest) = self.0.split_at_checked(n)?;
        self.0 = rest;
        Some(first)
    }
    fn word(&mut self) -> Option<u32> {
        Some(u32::from_le_bytes(self.take(4)?.try_into().ok()?))
    }
    fn bytes(&mut self) -> Option<&'a [u8]> {
        let n = self.word()?;
        self.take(n as usize)
    }
    fn words(&mut self) -> Option<impl Iterator<Item = u32> + use<'a>> {
        let n = self.word()? as usize;
        Some(
            self.take(n.checked_mul(4)?)?
                .as_chunks::<4>()
                .0
                .iter()
                .map(|&word| u32::from_le_bytes(word)),
        )
    }
}

fn value_type(word: u32) -> ValueType {
    use ValueType::*;
    #[rustfmt::skip]
    const ALL: [ValueType; Other as usize] = [
        Void, Bool, I8, U8, I16, U16, I32, U32, I64, U64, F32, F64, Pointer, String, NapiEnv, NapiValue, NapiCallbackInfo,
    ];
    ALL.get(word as usize).copied().unwrap_or(Other)
}

pub fn is_image(bytes: &[u8]) -> bool {
    bytes.starts_with(MAGIC)
}

/// Libraries are looked for in `directory` first.
pub fn load(
    host: &dyn Host,
    memory: &mut impl Memory,
    bytes: &[u8],
    directory: &[u8],
) -> Result<Interface, Diagnostic> {
    let mut undefined = None;
    fill(host, memory, bytes, directory, &mut undefined).ok_or_else(|| {
        Diagnostic::from(undefined.unwrap_or_else(|| {
            "the compiled C code is damaged, or for another platform or version of Bun".into()
        }))
    })
}

fn header(bytes: &[u8]) -> Option<(Role, Reader<'_>)> {
    let mut from = Reader(bytes.strip_prefix(MAGIC)?);
    if from.word()? != VERSION || from.bytes()? != Target::HOST.name().as_bytes() {
        return None;
    }
    let roles = [Role::Library, Role::EntryPoint, Role::WholeBundle];
    Some((*roles.get(from.word()? as usize)?, from))
}

pub fn role_of(bytes: &[u8]) -> Option<Role> {
    Some(header(bytes)?.0)
}

fn fill(
    host: &dyn Host,
    memory: &mut impl Memory,
    bytes: &[u8],
    directory: &[u8],
    undefined: &mut Option<String>,
) -> Option<Interface> {
    let (_, mut from) = header(bytes)?;
    let base = memory.base();
    for (area, &start) in AREAS.iter().enumerate() {
        let (size, used) = (from.word()? as usize, from.bytes()?);
        let end = AREAS
            .get(area + 1)
            .map_or(BYTES_OF_PROGRAM, |&end| end as usize);
        if used.len() > size
            || size > end - start as usize
            || !memory.provide(start..start + size as u32)
        {
            return None;
        }
        memory.write(start, used);
    }
    let functions: Vec<u32> = from.words()?.collect();
    if !functions.is_empty() && !memory.add_functions(&functions) {
        return None;
    }
    let mut add = |at: u32, value: u64| {
        (at as usize + 8 <= BYTES_OF_PROGRAM).then(|| {
            let mut word = [0; 8];
            memory.read(at, &mut word);
            let word = u64::from_le_bytes(word).wrapping_add(value);
            memory.write(at, &word.to_le_bytes());
        })
    };
    for at in from.words()? {
        add(at, base)?;
    }
    let mut missing = String::new();
    for _ in 0..from.word()? {
        let library = from.bytes()?;
        if !host.link_with(library, &[directory]) {
            missing += &could_not_load(library);
        }
    }
    for _ in 0..from.word()? {
        let (at, may_be_null, name) = (from.word()?, from.word()?, from.bytes()?);
        let address = host.symbol(name);
        if address == 0 && may_be_null == 0 {
            let name = crate::util::lossy(name);
            *undefined = Some(format!("undefined symbol \"{name}\"{missing}"));
            return None;
        }
        add(at, address)?;
    }
    let address = |at: u32| base as usize + at as usize;
    let mut interface = Interface {
        constructors: from.words()?.map(address).collect(),
        destructors: from.words()?.map(address).collect(),
        callbacks_for_threads: from.words()?.map(address).collect(),
        exports: Vec::new(),
    };
    for _ in 0..from.word()? {
        let (name, at, is_variadic) = (from.bytes()?, from.word()?, from.word()? != 0);
        let mut types = from.words()?.map(value_type);
        let signature = Signature {
            result: types.next()?,
            parameters: types.collect(),
            is_variadic,
        };
        interface.exports.push(Export {
            name: name.to_vec(),
            address: address(at),
            signature,
        });
    }
    Some(interface)
}
