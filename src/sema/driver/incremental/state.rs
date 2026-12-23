//! What an incremental check leaves for the next one, and its encoding. Only the same build of Bun reads it.
//!
//! The file is a row of blocks. The first block is a whole `State`, and each later one replaces some of its
//! files. A block's checksum continues that of the one before, so reading stops at a block that is cut off or that another run
//! has computed from another state.

use super::inputs::{Query, QueryKind};
use crate::{Category, Diagnostic, DiagnosticClass, DiagnosticSubject, MessageChain};
use bun_core::{AnyBitPattern, NoUninit};
use bun_sema::program::surface::{Detail, NO_PART, Name, Surface, hash_of, hash_of_bytes};
use std::borrow::Cow;

const MAGIC: &[u8] = b"bun check\0";

pub(super) const NO_FILE: u32 = u32::MAX;

/// A check of the whole project checks it.
pub(super) const IS_CHECKED: u32 = 1 << 0;
pub(super) const DECLARES_GLOBALS: u32 = 1 << 1;
pub(super) const SPECIFIES_ESM: u32 = 1 << 2;
/// `Detail::Imports`
pub(super) const IS_UNPARSED: u32 = 1 << 3;
pub(super) const HAS_INCLUDE_PROBLEMS: u32 = 1 << 4;
/// `Program::has_searched_program`
pub(super) const SEARCHES_PROGRAM: u32 = 1 << 5;
/// `Program::take_files_that_share_errors`. If one of them is checked, all are.
pub(super) const SHARES_ERRORS: u32 = 1 << 6;
/// The pass that has just ended should have checked it too. Never saved.
pub(super) const IS_PENDING: u32 = 1 << 7;
pub(super) const HAS_QUALIFIERS: u32 = 1 << 8;

#[repr(C)]
#[derive(Copy, Clone, Default)]
pub(super) struct Facts {
    /// `Stamps::of`
    pub(super) stamp: u64,
    pub(super) text: u64,
    /// `format` and `links` are those of `Resolution`.
    pub(super) format: u64,
    pub(super) links: u64,
    /// Hash of its errors that `is_reported_once`.
    pub(super) reported_once: u64,
    /// `Files::first_importers`
    pub(super) first_importer: u32,
    pub(super) flags: u32,
}
bun_core::impl_pod!(Facts);

#[repr(C, packed)]
#[derive(Copy, Clone)]
pub(super) struct Edge {
    pub(super) specifier: Name,
    /// An index into `State::files`.
    pub(super) target: u32,
    /// A specifier can resolve for an import and not for a `require`, or the other way around.
    pub(super) mode: u8,
}
bun_core::impl_pod!(Edge);

/// Most of it stays encoded, since a run looks into few files.
#[derive(Clone, Default)]
pub(super) struct File<'a> {
    pub(super) path: Cow<'a, [u8]>,
    pub(super) facts: Facts,
    /// Sorted by specifier.
    pub(super) edges: Cow<'a, [Edge]>,
    /// The targets that stand in for the file that the import resolves to.
    pub(super) redirects: Vec<u32>,
    pub(super) surface: Cow<'a, [u8]>,
    /// Those of `Found::variances` that this file declares, since the last check of all files.
    pub(super) variances: Vec<[u64; 2]>,
    pub(super) results: Results<'a>,
}

#[derive(Clone, Default)]
pub(super) struct Results<'a> {
    pub(super) semantic: Cow<'a, [u8]>,
    pub(super) declaration: Cow<'a, [u8]>,
    /// Hashes of the paths that the diagnostics' related information points into.
    pub(super) related: Vec<u64>,
    /// A hash for each `Encounter` of this file's check.
    pub(super) encounters: Vec<u64>,
    pub(super) declaration_file: Option<Cow<'a, [u8]>>,
}

impl File<'_> {
    pub(super) fn has(&self, flags: u32) -> bool {
        self.facts.flags & flags != 0
    }

    pub(super) fn set(&mut self, flag: u32, is_set: bool) {
        self.facts.flags = self.facts.flags & !flag | if is_set { flag } else { 0 };
    }

    pub(super) fn has_diagnostics(&self) -> bool {
        !self.results.semantic.is_empty() || !self.results.declaration.is_empty()
    }

    pub(super) fn borrowed(&self) -> File<'_> {
        File {
            path: Cow::Borrowed(&self.path),
            facts: self.facts,
            edges: Cow::Borrowed(&self.edges),
            redirects: self.redirects.clone(),
            surface: Cow::Borrowed(&self.surface),
            variances: self.variances.clone(),
            results: self.results.clone(),
        }
    }

    pub(super) fn surface(&self) -> Surface {
        Reader(&self.surface).surface().unwrap_or_default()
    }

    pub(super) fn set_surface(&mut self, surface: &Surface) {
        self.set(DECLARES_GLOBALS, surface.declares_globals);
        self.set(HAS_QUALIFIERS, surface.has_qualifiers);
        self.set(IS_UNPARSED, surface.detail == Detail::Imports);
        let mut out = Writer::default();
        out.number(surface.detail as usize);
        out.number(usize::from(surface.declares_globals));
        out.number(usize::from(surface.has_qualifiers));
        for hash in [
            surface.frame,
            surface.specifiers,
            surface.names,
            surface.aliases,
        ] {
            out.value(&hash);
        }
        out.list(&surface.parts);
        out.list(&surface.uses);
        out.list(&surface.imports);
        out.list(&surface.exports);
        out.list(&surface.calls);
        out.list(&surface.ignoring_this);
        out.list(&surface.inferred);
        out.list(&surface.exported_aliases);
        self.surface = Cow::Owned(out.0);
    }
}

#[derive(Default)]
pub(super) struct State<'a> {
    pub(super) config_path: &'a [u8],
    /// Hash of the root files, those of the referenced projects, and the text of the configuration file.
    pub(super) roots: u64,
    /// `Files::hash_of_disputed_synthetic_defaults`
    pub(super) disputed: u64,
    pub(super) has_bun_types_installed: bool,
    pub(super) queries: Vec<Query<'a>>,
    /// In program order.
    pub(super) files: Vec<File<'a>>,
    /// The checksum of the last block, if another may follow it.
    pub(super) tail: Option<u64>,
}

impl<'a> State<'a> {
    pub(super) fn encode(&self, key: u64) -> Vec<u8> {
        let size = |it: &File| {
            64 + it.path.len()
                + size_of_val(&*it.edges)
                + it.surface.len()
                + it.results.semantic.len()
        };
        let queries = self.queries.iter().map(|it| 16 + it.path.len());
        let mut out = Writer(Vec::with_capacity(
            self.files.iter().map(size).chain(queries).sum(),
        ));
        bun_sema::util::prefault(out.0.spare_capacity_mut());
        out.0.extend_from_slice(MAGIC);
        let block = out.start_block();
        out.list(self.config_path);
        out.value(&self.roots);
        out.value(&self.disputed);
        out.number(usize::from(self.has_bun_types_installed));
        out.number(self.queries.len());
        for query in &self.queries {
            out.list(&query.path);
            out.number(query.kind as usize);
            out.number(query.answer as usize);
            out.number(query.stamp as usize);
        }
        out.number(self.files.len());
        self.files.iter().for_each(|it| out.file(it));
        out.end_block(block, key)
    }

    /// The block to append for the files that `is_replaced`. `None`: it takes `encode`.
    pub(super) fn encode_update(&self, is_replaced: &[bool]) -> Option<Vec<u8>> {
        let previous = self.tail?;
        let mut out = Writer::default();
        let block = out.start_block();
        for (index, file) in self.files.iter().enumerate().filter(|it| is_replaced[it.0]) {
            out.number(index);
            out.file(file);
        }
        Some(out.end_block(block, previous))
    }

    /// `None` if `bytes` are damaged or were written with another key.
    pub(super) fn decode(bytes: &'a [u8], key: u64) -> Option<State<'a>> {
        let (mut blocks, mut checksum) = (Reader(bytes.strip_prefix(MAGIC)?), key);
        let mut from = blocks.block(&mut checksum)?;
        let has_room = blocks.0.len() < from.0.len() / 2;
        let config_path = from.bytes()?;
        let (roots, disputed) = (from.value()?, from.value()?);
        let has_bun_types_installed = from.number()? != 0;
        let queries = from.many(|from| {
            Some(Query {
                path: from.bytes()?.into(),
                kind: *QueryKind::ALL.get(from.number()?)?,
                answer: from.number()? as u64,
                stamp: from.number()? as u64,
            })
        })?;
        let mut files = from.many(Reader::file)?;
        while let Some(mut from) = blocks.block(&mut checksum) {
            while !from.0.is_empty() {
                let index = from.number()?;
                *files.get_mut(index)? = from.file()?;
            }
        }
        let is_in_range = |file: &File| {
            file.edges
                .iter()
                .all(|it| (it.target as usize) < files.len())
        };
        files.iter().all(is_in_range).then(|| State {
            config_path,
            roots,
            disputed,
            has_bun_types_installed,
            queries,
            files,
            tail: (has_room && blocks.0.is_empty()).then_some(checksum),
        })
    }
}

fn checksum_after(previous: u64, block: &[u8]) -> u64 {
    hash_of(&(previous, hash_of_bytes(block)))
}

/// They're all in one file.
pub(super) fn encode_diagnostics(diagnostics: &[Diagnostic]) -> Vec<u8> {
    let mut out = Writer::default();
    out.number(diagnostics.len());
    for it in diagnostics {
        out.diagnostic(it);
        out.number(it.related.len());
        for related in &it.related {
            out.list(&related.path);
            out.diagnostic(related);
        }
    }
    out.0
}

/// `bytes`: results of `encode_diagnostics`, one after the other.
pub(super) fn decode_diagnostics(path: &[u8], bytes: &[u8]) -> Option<Vec<Vec<Diagnostic>>> {
    let (mut from, mut lists) = (Reader(bytes), Vec::new());
    while !from.0.is_empty() {
        let list = from.many(|from| {
            let mut it = from.diagnostic(path)?;
            it.related = from.many(|from| from.bytes().and_then(|path| from.diagnostic(path)))?;
            Some(it)
        });
        lists.push(list.filter(|it| !it.is_empty())?);
    }
    Some(lists)
}

#[derive(Default)]
struct Writer(Vec<u8>);

impl Writer {
    fn number(&mut self, mut number: usize) {
        while number >= 0x80 {
            self.0.push(number as u8 | 0x80);
            number >>= 7;
        }
        self.0.push(number as u8);
    }

    fn value<T: NoUninit>(&mut self, value: &T) {
        self.0.extend_from_slice(bun_core::bytes_of(value));
    }

    fn list<T: NoUninit>(&mut self, list: &[T]) {
        let bytes = bun_core::slice_as_bytes(list);
        self.number(bytes.len());
        self.0.extend_from_slice(bytes);
    }

    /// Leaves room for the header of a block, and returns where it is. `end_block` fills it.
    fn start_block(&mut self) -> usize {
        let header = self.0.len();
        self.value(&[0u64; 2]);
        header
    }

    fn end_block(mut self, header: usize, previous: u64) -> Vec<u8> {
        let start = header + size_of::<[u64; 2]>();
        let block = &self.0[start..];
        let filled = [block.len() as u64, checksum_after(previous, block)];
        self.0[header..start].copy_from_slice(bun_core::bytes_of(&filled));
        self.0
    }

    fn file(&mut self, file: &File) {
        self.list(&file.path);
        self.value(&file.facts);
        self.list(&file.edges);
        self.list(&file.redirects);
        self.list(&file.surface);
        self.list(&file.variances);
        self.list(&file.results.semantic);
        self.list(&file.results.declaration);
        self.list(&file.results.related);
        self.list(&file.results.encounters);
        self.number(usize::from(file.results.declaration_file.is_some()));
        (file.results.declaration_file.iter()).for_each(|text| self.list(text));
    }

    fn diagnostic(&mut self, it: &Diagnostic) {
        let range = [
            it.start,
            it.end,
            it.line,
            it.column,
            it.end_line,
            it.end_column,
        ];
        let rest = [
            it.source_line,
            it.has_undefined_range.into(),
            it.category as u32,
        ];
        for number in [it.code].into_iter().chain(range).chain(rest) {
            self.number(number as usize);
        }
        self.list(&it.text);
        self.number(it.source.len());
        it.source.iter().for_each(|line| self.list(line));
        self.args(&it.args);
        // Each entry after its children, so neither side recurses.
        let (mut entries, mut pending) = (Vec::new(), Vec::from_iter(&it.message_chain));
        while let Some(entry) = pending.pop() {
            entries.push(entry);
            pending.extend(&entry.message_chain);
        }
        self.number(entries.len());
        for entry in entries.into_iter().rev() {
            self.number(entry.message_chain.len());
            self.number(entry.code as usize);
            self.args(&entry.args);
        }
    }

    fn args(&mut self, args: &[Box<[u8]>]) {
        self.number(args.len());
        args.iter().for_each(|it| self.list(it));
    }
}

struct Reader<'a>(&'a [u8]);

impl<'a> Reader<'a> {
    fn number(&mut self) -> Option<usize> {
        let mut number = 0;
        for shift in (0..usize::BITS).step_by(7) {
            let byte = *self.0.split_off_first()?;
            number |= usize::from(byte & 0x7F) << shift;
            if byte < 0x80 {
                return Some(number);
            }
        }
        None
    }

    fn u32(&mut self) -> Option<u32> {
        self.number()?.try_into().ok()
    }

    fn value<T: AnyBitPattern>(&mut self) -> Option<T> {
        bun_core::read_prefix(self.0.split_off(..size_of::<T>())?)
    }

    fn bytes(&mut self) -> Option<&'a [u8]> {
        let len = self.number()?;
        self.0.split_off(..len)
    }

    fn list<T: AnyBitPattern>(&mut self) -> Option<Vec<T>> {
        bun_core::vec_from_bytes(self.bytes()?)
    }

    fn many<T>(&mut self, mut one: impl FnMut(&mut Self) -> Option<T>) -> Option<Vec<T>> {
        let count = self.number()?;
        let mut all = Vec::with_capacity(count.min(self.0.len() / size_of::<T>()));
        for _ in 0..count {
            all.push(one(self)?);
        }
        Some(all)
    }

    /// Takes nothing unless the next block continues `checksum`.
    fn block(&mut self, checksum: &mut u64) -> Option<Reader<'a>> {
        let mut rest = Reader(self.0);
        let [len, expected]: [u64; 2] = rest.value()?;
        let block = rest.0.split_off(..len as usize)?;
        (checksum_after(*checksum, block) == expected).then(|| {
            (*self, *checksum) = (rest, expected);
            Reader(block)
        })
    }

    fn file(&mut self) -> Option<File<'a>> {
        Some(File {
            path: self.bytes()?.into(),
            facts: self.value()?,
            edges: Cow::Borrowed(bun_core::try_cast_slice(self.bytes()?)?),
            redirects: self.list()?,
            surface: self.bytes()?.into(),
            variances: self.list()?,
            results: Results {
                semantic: self.bytes()?.into(),
                declaration: self.bytes()?.into(),
                related: self.list()?,
                encounters: self.list()?,
                declaration_file: match self.number()? {
                    0 => None,
                    _ => Some(self.bytes()?.into()),
                },
            },
        })
    }

    fn surface(&mut self) -> Option<Surface> {
        let surface = Surface {
            detail: *[Detail::Opaque, Detail::Imports, Detail::Parts].get(self.number()?)?,
            declares_globals: self.number()? != 0,
            has_qualifiers: self.number()? != 0,
            frame: self.value()?,
            specifiers: self.value()?,
            names: self.value()?,
            aliases: self.value()?,
            parts: self.list()?,
            uses: self.list()?,
            imports: self.list()?,
            exports: self.list()?,
            calls: self.list()?,
            ignoring_this: self.list()?,
            inferred: self.list()?,
            exported_aliases: self.list()?,
        };
        let imported = (surface.imports.iter().chain(&surface.calls)).map(|it| it.part);
        let is_in_range = (surface.uses.iter().flat_map(|it| [it.from, it.to]))
            .chain(surface.exports.iter().map(|it| it.part))
            .chain(surface.exported_aliases.iter().copied())
            .chain(imported.filter(|&it| it != NO_PART))
            .all(|it| (it as usize) < surface.parts.len());
        is_in_range.then_some(surface)
    }

    fn args(&mut self) -> Option<Box<[Box<[u8]>]>> {
        Some(self.many(|from| Some(from.bytes()?.into()))?.into())
    }

    fn message_chain(&mut self) -> Option<Vec<MessageChain>> {
        let mut chain = Vec::new();
        for _ in 0..self.number()? {
            let message_chain = chain.split_off(chain.len().checked_sub(self.number()?)?);
            chain.push(MessageChain {
                code: self.u32()?,
                args: self.args()?,
                message_chain,
            });
        }
        Some(chain)
    }

    fn diagnostic(&mut self, path: &[u8]) -> Option<Diagnostic> {
        use Category::{Error, Message, Suggestion, Warning};
        let code = self.u32()?;
        Some(Diagnostic {
            path: path.to_vec(),
            code,
            start: self.u32()?,
            end: self.u32()?,
            line: self.u32()?,
            column: self.u32()?,
            end_line: self.u32()?,
            end_column: self.u32()?,
            source_line: self.u32()?,
            has_undefined_range: self.number()? != 0,
            category: *[Warning, Error, Suggestion, Message].get(self.number()?)?,
            text: self.list()?,
            source: self.many(Self::list)?,
            args: self.args()?,
            message_chain: self.message_chain()?,
            related: Vec::new(),
            project: 0,
            external_source: Box::default(),
            found_at: None,
            class: DiagnosticClass::of_code(code),
            subject: DiagnosticSubject::None,
            file: None,
        })
    }
}
