//! A compiled program whose areas have yet to be given their places.
use crate::link::{AREAS, BSS, CODE, G_DEFINED, G_FUNC, Link, ORIGIN, UNUSED, area_near, area_of};
use crate::program::Interface;
use crate::target::Target;

const MAGIC: &[u8] = b"\0bun cc\0";
pub(crate) const VERSION: u32 = 8;
/// In place of the index among the programs of an executable.
const FOLLOWS: u32 = u32::MAX;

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
    fn with_header(target: Target, role: Role, index: u32) -> Writer {
        let mut out = Writer(MAGIC.to_vec());
        out.word(VERSION);
        out.bytes(target.name().as_bytes());
        out.word(role as u32);
        out.word(index);
        out
    }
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
    /// By their first words.
    fn groups(&mut self, mut pairs: Vec<[u32; 2]>) {
        pairs.sort_unstable();
        pairs.dedup();
        self.word(pairs.chunk_by(|a, b| a[0] == b[0]).count() as u32);
        for group in pairs.chunk_by(|a, b| a[0] == b[0]) {
            self.word(group[0][0]);
            self.words(group.iter().map(|it| it[1]));
        }
    }
}

fn write_symbols(out: &mut Writer, link: &Link) {
    let is_named_code = |&g: &u32| {
        let (s, name) = (&link.syms[g], link.name(g));
        s.fl & (G_DEFINED | G_FUNC) == G_DEFINED | G_FUNC
            && s.alias == 0
            && s.addr >= link.base + AREAS[CODE] as u64
            && !name.is_empty()
            && name.iter().all(u8::is_ascii_graphic)
    };
    let all = (1..link.syms.n()).filter(is_named_code);
    let mut all: Vec<[u32; 2]> = all
        .map(|g| [(link.syms[g].addr - link.base) as u32, g])
        .collect();
    all.sort_unstable();
    out.word(all.len() as u32);
    for (i, &[at, g]) in all.iter().enumerate() {
        let next = all[i..].iter().find(|it| it[0] != at);
        out.word(at);
        out.word(next.map_or(link.top[CODE], |it| it[0]) - at);
        out.bytes(link.name(g));
    }
}

/// What it takes to start the program.
fn table(link: &Link, addresses: Vec<[u32; 2]>, interface: &Interface) -> Vec<u8> {
    let mut out = Writer(Vec::new());
    out.groups(addresses);
    out.word(link.libraries.len() as u32);
    link.libraries.iter().for_each(|name| out.bytes(name));
    let imports = || link.imports.all().iter().filter(|it| it[0] != UNUSED);
    out.word(imports().count() as u32);
    for &[at, symbol] in imports() {
        out.word(at);
        out.word(link.may_be_null(symbol) as u32);
        out.bytes(link.name(symbol));
    }
    for functions in [
        &interface.constructors,
        &interface.destructors,
        &interface.callbacks_for_threads,
    ] {
        out.words(functions.iter().map(|&f| (f as u64 - link.base) as u32));
    }
    out.word(interface.exports.len() as u32);
    for export in &interface.exports {
        out.bytes(&export.name);
        out.word((export.address as u64 - link.base) as u32);
        out.word(export.entry.map_or(0, |it| (it as u64 - link.base) as u32));
        out.word(export.signature.is_variadic as u32);
        out.word(export.signature.result as u32);
        out.words(export.signature.parameters.iter().map(|&t| t as u32));
    }
    out.0
}

pub(crate) fn write(mut link: Link, role: Role, interface: &Interface) -> Vec<u8> {
    let base = link.base;
    let mut addresses = Vec::with_capacity(link.absolute.len());
    for i in 0..link.absolute.n() {
        let at = link.absolute[i];
        let place = u64::from_le_bytes(link.read_array(at)).wrapping_sub(base) as i64;
        if at != UNUSED {
            addresses.push([area_near(place).unwrap_or(ORIGIN) as u32, at]);
        }
    }
    let astray = link.astray.iter().filter(|it| it[0] != UNUSED);
    addresses.extend(astray.map(|&[at, area]| [area, at]));
    addresses.sort_unstable();
    addresses.dedup();
    for &[_, at] in &addresses {
        link.add_to_word(at, base.wrapping_neg());
    }
    for i in 0..link.imports.n() {
        let [at, symbol] = link.imports[i];
        link.add_to_word(at, link.syms[symbol].addr.wrapping_neg());
    }
    for (piece, end) in &link.large {
        let size = piece.bytes.len().min((end - piece.at) as usize);
        if bun_highway::index_of_not_char(&piece.bytes[..size], 0).is_none() {
            continue;
        }
        let (area, at) = (
            &mut link.pieces[BSS].bytes,
            (piece.at - AREAS[BSS]) as usize,
        );
        area.resize(area.len().max(at + size), 0);
        area[at..at + size].copy_from_slice(&piece.bytes[..size]);
    }

    let mut out = Writer::with_header(link.target, role, FOLLOWS);
    for (area, piece) in link.pieces.iter().enumerate() {
        let size = link.top[area] - piece.at;
        let mut used = &piece.bytes[..piece.bytes.len().min(size as usize)];
        while let [rest @ .., 0] = used {
            used = rest;
        }
        out.word(size);
        out.word(link.alignments[area]);
        out.bytes(used);
    }
    out.groups(core::mem::take(&mut link.dependent));
    out.words(link.functions.iter().copied());
    write_symbols(&mut out, &link);
    out.bytes(&table(&link, addresses, interface));
    out.0
}

#[derive(Copy, Clone)]
pub(crate) struct Reader<'a>(pub(crate) &'a [u8]);

impl<'a> Reader<'a> {
    pub(crate) fn take(&mut self, n: usize) -> Option<&'a [u8]> {
        let (first, rest) = self.0.split_at_checked(n)?;
        self.0 = rest;
        Some(first)
    }
    pub(crate) fn word(&mut self) -> Option<u32> {
        Some(u32::from_le_bytes(self.take(4)?.try_into().ok()?))
    }
    pub(crate) fn bytes(&mut self) -> Option<&'a [u8]> {
        let n = self.word()?;
        self.take(n as usize)
    }
    pub(crate) fn words(&mut self) -> Option<Words<'a>> {
        let n = self.word()? as usize;
        Some(Words(self.take(n.checked_mul(4)?)?.as_chunks().0))
    }
    pub(crate) fn groups(&mut self) -> Option<Vec<(u32, Words<'a>)>> {
        let count = self.word()?;
        (0..count)
            .map(|_| Some((self.word()?, self.words()?)))
            .collect()
    }
}

#[derive(Copy, Clone)]
pub(crate) struct Words<'a>(pub(crate) &'a [[u8; 4]]);

impl<'a> Words<'a> {
    pub(crate) fn all(self) -> impl Iterator<Item = u32> + use<'a> {
        self.0.iter().map(|&word| u32::from_le_bytes(word))
    }
}

struct Header {
    target: Target,
    role: Role,
    index: u32,
}

fn header(bytes: &[u8]) -> Option<(Header, Reader<'_>)> {
    let mut from = Reader(bytes.strip_prefix(MAGIC)?);
    if from.word()? != VERSION {
        return None;
    }
    let roles = [Role::Library, Role::EntryPoint, Role::WholeBundle];
    let header = Header {
        target: Target::named(from.bytes()?)?,
        role: *roles.get(from.word()? as usize)?,
        index: from.word()?,
    };
    Some((header, from))
}

/// Be it the program, or what stands for it.
pub fn is_compiled(bytes: &[u8]) -> bool {
    bytes.starts_with(MAGIC)
}

pub fn role_of(bytes: &[u8]) -> Option<Role> {
    Some(header(bytes)?.0.role)
}

pub fn set_role(bytes: &mut [u8], role: Role) -> Option<()> {
    let behind = header(bytes)?.1.0.len();
    let at = bytes.len() - behind - 8;
    bytes[at..at + 4].copy_from_slice(&(role as u32).to_le_bytes());
    Some(())
}

pub fn is_for(bytes: &[u8], target: Target) -> bool {
    header(bytes).is_some_and(|it| it.0.target == target)
}

/// What stands for a program that has been placed.
pub fn stand_in_for(bytes: &[u8], index: u32) -> Option<Vec<u8>> {
    let (it, _) = header(bytes)?;
    (it.index == FOLLOWS).then(|| Writer::with_header(it.target, it.role, index).0)
}

/// Of what `stand_in_for` has made.
pub fn index_in(bytes: &[u8]) -> Option<u32> {
    Some(header(bytes)?.0.index).filter(|&index| index != FOLLOWS)
}

#[derive(Copy, Clone, Default)]
pub(crate) struct Area<'a> {
    pub(crate) size: u32,
    pub(crate) alignment: u32,
    /// Zeros follow.
    pub(crate) bytes: &'a [u8],
}

pub(crate) struct Relocatable<'a> {
    pub(crate) target: Target,
    pub(crate) areas: [Area<'a>; AREAS.len()],
    pub(crate) dependent: Vec<(u32, Words<'a>)>,
    pub(crate) functions: Words<'a>,
    /// The place, the size and the name.
    pub(crate) symbols: Vec<(u32, u32, &'a [u8])>,
    pub(crate) table: &'a [u8],
}

impl Relocatable<'_> {
    pub(crate) fn read(bytes: &[u8]) -> Option<Relocatable<'_>> {
        let (header, mut from) = header(bytes).filter(|it| it.0.index == FOLLOWS)?;
        let mut areas = [Area::default(); AREAS.len()];
        for (i, it) in areas.iter_mut().enumerate() {
            (it.size, it.alignment, it.bytes) = (from.word()?, from.word()?, from.bytes()?);
            let end = AREAS[i].checked_add(it.size)?;
            if it.bytes.len() > it.size as usize
                || !it.alignment.is_power_of_two()
                || area_near(end as i64) != Some(i)
            {
                return None;
            }
        }
        Some(Relocatable {
            target: header.target,
            areas,
            dependent: from.groups()?,
            functions: from.words()?,
            symbols: (0..from.word()?)
                .map(|_| Some((from.word()?, from.word()?, from.bytes()?)))
                .collect::<Option<_>>()?,
            table: from.bytes()?,
        })
    }

    /// The area, if that many bytes lie in it.
    pub(crate) fn area_with(&self, at: u32, size: u32) -> Option<usize> {
        let area = area_near(at as i64).map(|_| area_of(at))?;
        let end = at.checked_sub(AREAS[area])? + size;
        (end <= self.areas[area].size).then_some(area)
    }
}
