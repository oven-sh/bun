//! What other compilers have made: object files, and archives of them.
mod archive;
mod assembled;
mod coff;
mod elf;
mod far;
mod macho;
mod relocation;
mod sets;
mod shared;

use crate::decl::{Section as Purpose, Turn, When};
use crate::link::*;
use crate::pp::directory_of;
use crate::target::{Arch, System, Target};
use crate::util::lossy;
use crate::{arm64, x64};
use archive::Archive;
pub(crate) use assembled::{Assembled, OwnSection, OwnSymbol, Surroundings, is_unique};
use bun_sort::{SharedSort, SortByNumber};
pub(crate) use relocation::Kind;
use relocation::Relocation;
pub(crate) use sets::Sets;
pub(crate) use shared::own_name;
use std::collections::BTreeSet;

/// Little-endian numbers that may lie beyond the end.
#[derive(Copy, Clone)]
struct Bytes<'a>(&'a [u8]);

impl<'a> Bytes<'a> {
    fn part(self, at: u64, len: u64) -> Option<&'a [u8]> {
        self.0.get(at as usize..)?.get(..len as usize)
    }
    fn array<const N: usize>(self, at: u64) -> Option<[u8; N]> {
        self.0.get(at as usize..)?.first_chunk().copied()
    }
    fn u8(self, at: u64) -> Option<u8> {
        self.0.get(at as usize).copied()
    }
    fn u16(self, at: u64) -> Option<u16> {
        self.array(at).map(u16::from_le_bytes)
    }
    fn u32(self, at: u64) -> Option<u32> {
        self.array(at).map(u32::from_le_bytes)
    }
    fn u64(self, at: u64) -> Option<u64> {
        self.array(at).map(u64::from_le_bytes)
    }
    fn string(self, at: u64) -> Option<&'a [u8]> {
        Some(up_to_zero(self.0.get(at as usize..)?))
    }
    fn records(self, at: u64, count: u64, size: u64) -> Option<impl Iterator<Item = Bytes<'a>>> {
        let all = self.part(at, count.checked_mul(size)?)?;
        Some(all.chunks_exact(size as usize).map(Bytes))
    }
}

fn up_to_zero(bytes: &[u8]) -> &[u8] {
    &bytes[..bun_highway::narrow::index_of_char(bytes, 0).unwrap_or(bytes.len())]
}

#[derive(Copy, Clone, PartialEq)]
pub(crate) enum Contents {
    Ignored,
    Code,
    Constants,
    Data,
    /// `RUNTIME_FUNCTION`s
    Functions,
    /// `.eh_frame`
    Frames,
    ForEachThread,
}

/// Of a symbol in ELF.
pub(crate) enum Version {
    Default,
    Other,
}

impl Version {
    /// With the name that is left.
    pub(crate) fn of(name: &[u8]) -> (&[u8], Version) {
        let (plain, rest) =
            name.split_at(bun_highway::narrow::index_of_char(name, b'@').unwrap_or(name.len()));
        match rest {
            [b'@', next, ..] if *next != b'@' => (plain, Version::Other),
            _ => (plain, Version::Default),
        }
    }
}

/// Of a symbol that is not to have the latest version.
pub fn name_and_version(symbol: &[u8]) -> Option<[&[u8]; 2]> {
    match Version::of(symbol) {
        (name, Version::Other) => Some([name, &symbol[name.len() + 1..]]),
        (_, Version::Default) => None,
    }
}

/// Of a symbol that a library for Windows may have without a name.
pub fn name_and_number_and_library(symbol: &[u8]) -> Option<(&[u8], u16, &[u8])> {
    let (name, rest) = symbol.split_at(bun_highway::narrow::index_of_char(symbol, b'#')?);
    let (number, library) =
        rest[1..].split_at(bun_highway::narrow::index_of_char(&rest[1..], b'#')?);
    Some((name, lossy(number).parse().ok()?, &library[1..]))
}

struct Section<'a> {
    name: Vec<u8>,
    contents: Contents,
    /// Zeros follow.
    bytes: &'a [u8],
    size: u64,
    align: u64,
    /// Of all that have this name, only the first object's are kept.
    group: Option<&'a [u8]>,
    relocations: Vec<Pending>,
}

#[derive(Copy, Clone)]
pub(crate) enum Place {
    Undefined,
    Common {
        size: u64,
        align: u32,
    },
    Absolute(u64),
    In {
        section: usize,
        offset: u64,
    },
    /// The symbol with this index, if nothing defines this one.
    OrElse(usize),
    /// The symbol with this index, which is a lower one.
    SameAs(usize, i64),
    SameAsInProgram(u32, i64),
    /// A symbol of the program, and what to add to its address.
    InProgram(u32, u32),
    /// These two are told by the function in which assembly lies.
    OfOperand(u32),
    OfLabel(u32),
}

#[derive(Copy, Clone, PartialEq)]
pub(crate) enum Binding {
    Local,
    Global,
    Weak,
}

struct Symbol<'a> {
    name: &'a [u8],
    binding: Binding,
    place: Place,
}

#[derive(Copy, Clone)]
pub(crate) struct Pending {
    pub(crate) offset: u64,
    pub(crate) kind: Kind,
    /// To a word that holds the address of the symbol.
    pub(crate) is_indirect: bool,
    pub(crate) symbol: usize,
    pub(crate) addend: i64,
}

#[derive(Default)]
struct Object<'a> {
    sections: Vec<Section<'a>>,
    symbols: Vec<Symbol<'a>>,
    libraries: Vec<Vec<u8>>,
    /// The first name stands for the second, if nothing defines it.
    alternates: Vec<[&'a [u8]; 2]>,
    known_as: &'a [(usize, u32)],
    /// Of what is common.
    alignments: Vec<(&'a [u8], u32)>,
    import: Import<'a>,
}

#[derive(Copy, Clone, Default)]
enum Import<'a> {
    #[default]
    Plain,
    /// The name by which its archive has a member that goes with it.
    LeadsTo(&'a [u8]),
    /// A name that the library may only know as this number.
    Numbered(&'a [u8], u16),
}

impl Object<'_> {
    /// With a value, and not weak.
    fn has_variable(&self, name: &[u8]) -> bool {
        self.symbols.iter().any(|it| {
            matches!(it.place, Place::In { section, .. }
                if self.sections.get(section).is_some_and(|it| it.contents != Contents::Code))
                && it.binding == Binding::Global
                && it.name == name
        })
    }
}

enum Unreadable {
    Damaged,
    ForAnotherPlatform,
    Unsupported(String),
}

trait OrDamaged<T> {
    fn sound(self) -> Result<T, Unreadable>;
}

impl<T> OrDamaged<T> for Option<T> {
    fn sound(self) -> Result<T, Unreadable> {
        self.ok_or(Unreadable::Damaged)
    }
}

fn unsupported_relocation<T>(number: u32) -> Result<T, Unreadable> {
    Err(Unreadable::Unsupported(format!("relocation {number}")))
}

fn far_from_its_section(name: &[u8]) -> Unreadable {
    Unreadable::Unsupported(format!("\"{}\" so far from its section", lossy(name)))
}

fn unsupported_thread_local<T>() -> Result<T, Unreadable> {
    Err(Unreadable::Unsupported("thread-local variables".into()))
}

pub(crate) enum FileKind {
    Object,
    Archive,
    SharedLibrary,
    Text,
}

pub(crate) fn kind_of(bytes: &[u8]) -> FileKind {
    const ET_REL: u8 = 1;
    const MH_OBJECT: u8 = 1;
    match *bytes {
        [0x7f, b'E', b'L', b'F', ..] if bytes.get(16) == Some(&ET_REL) => FileKind::Object,
        [0xcf, 0xfa, 0xed, 0xfe, ..] if bytes.get(12) == Some(&MH_OBJECT) => FileKind::Object,
        [0x64, 0x86 | 0xaa, ..] | [0, 0, 0xff, 0xff, ..] => FileKind::Object,
        [b'B', b'C', 0xc0, 0xde, ..] | [0xde, 0xc0, 0x17, 0x0b, ..] => FileKind::Object,
        [0xca, 0xfe, 0xba, 0xbe, ..] => match macho::any_part(bytes) {
            Some(part) if part[0] != 0xca => kind_of(part),
            _ => FileKind::Object,
        },
        [0x7f, b'E', b'L', b'F', ..] | [0xcf, 0xfa, 0xed, 0xfe, ..] | [b'M', b'Z', ..] => {
            FileKind::SharedLibrary
        }
        _ if bytes.starts_with(archive::MAGIC) => FileKind::Archive,
        _ if bytes.starts_with(archive::MAGIC_OF_THIN) => FileKind::Archive,
        _ => FileKind::Text,
    }
}

fn read(bytes: &[u8], target: Target) -> Result<Object<'_>, Unreadable> {
    if matches!(
        bytes,
        [b'B', b'C', 0xc0, 0xde, ..] | [0xde, 0xc0, 0x17, 0x0b, ..]
    ) {
        return Err(Unreadable::Unsupported("code for -flto".into()));
    }
    match target.system {
        System::LinuxGnu | System::LinuxMusl => elf::read(bytes, target.arch),
        System::MacOs => macho::read(bytes, target.arch),
        System::Windows => coff::read(bytes, target.arch),
    }
}

/// What a symbol of an object has become.
#[derive(Copy, Clone)]
enum Resolved {
    /// A symbol of the program, and what to add to its address.
    At(u32, i64),
    Number(u64),
    Dropped,
    NotLoaded,
    ForEachThread,
}

#[derive(Default)]
pub(crate) struct State {
    /// What they define in that way stays undefined.
    pub(crate) for_each_thread: BTreeSet<u32>,
    /// Asked ahead of the host.
    archives: Vec<Archive>,
    /// Asked if the host has no answer.
    last_resort: Vec<Archive>,
    unopened: Vec<Vec<u8>>,
    shared: Vec<shared::Shared>,
    has_any: bool,
    has_archives_of_compiler: bool,
    has_library_of_compiler: bool,
    groups: Vec<Vec<u8>>,
    /// Weak definitions in COFF.
    defaults: Vec<[u32; 2]>,
    pub(crate) alternates: Vec<[u32; 2]>,
    /// Unless the program names them.
    pub(crate) left_to_host: BTreeSet<u32>,
    pub(crate) are_calls_listed: bool,
    relocations: Vec<Relocation>,
    /// Where they lie, and their size.
    functions: Vec<[u32; 2]>,
    frames: Vec<u32>,
    handles_exceptions: bool,
    /// Places at which an instruction starts, in ascending order.
    starts_of_code: Vec<u32>,
    /// More of them.
    decoded: BTreeSet<u32>,
    pub(crate) has_chosen_among_weak: bool,
    /// From the archives that are added now.
    pub(crate) takes_all: bool,
    /// A name, and the same or another one with a version.
    versions: Vec<[u32; 2]>,
    /// By symbol.
    ways_to_functions: Vec<u32>,
    /// That objects name, and the directories of the objects.
    pub(crate) libraries: Vec<[Vec<u8>; 2]>,
    /// The paths and the contents of those that wait for the end of the text, and their positions.
    pub(crate) given: Vec<([Vec<u8>; 2], u32)>,
    /// The same for what has been assembled outside of functions.
    pub(crate) assembled: Vec<(Vec<u8>, Assembled, u32)>,
    /// The paths of files that are yet to be assembled.
    pub(crate) to_assemble: Vec<Vec<u8>>,
    /// That the program has named, with the hashes of their contents.
    pub(crate) files: Vec<(Vec<u8>, u32)>,
}

impl State {
    pub(crate) fn may_define_more(&self) -> bool {
        self.has_any
            || !(self.archives.is_empty()
                && self.unopened.is_empty()
                && self.last_resort.is_empty())
    }
    pub(crate) fn has_members_to_take(&self) -> bool {
        self.archives.iter().any(|it| !it.only_names_libraries)
    }
    pub(crate) fn offer(&self, name: &[u8]) -> bool {
        (self.archives.iter()).any(|it| it.member_with(name).is_some())
    }
}

impl Link {
    fn explain(&mut self, name: &[u8], problem: Unreadable) {
        let name = lossy(name);
        self.fail(match problem {
            Unreadable::Damaged => format!("\"{name}\" is damaged"),
            Unreadable::ForAnotherPlatform => {
                format!("\"{name}\" is not for {}", self.target.name())
            }
            Unreadable::Unsupported(what) => format!("unsupported: {what} in \"{name}\""),
        });
    }

    /// Returns to what it leads.
    fn add_object(&mut self, name: &[u8], path: &[u8], bytes: &[u8]) -> Option<Vec<u8>> {
        self.objects.has_any = true;
        let result = read(bytes, self.target).and_then(|object| {
            self.place_object(&object, None)?;
            let next = match object.import {
                Import::LeadsTo(name) => Some(name.to_vec()),
                Import::Plain | Import::Numbered(..) => None,
            };
            self.note_libraries_of(object, path);
            Ok(next)
        });
        result.map_err(|it| self.explain(name, it)).ok()?
    }

    pub(crate) fn follow_directives(&mut self, text: &[u8], path: &[u8]) {
        let mut object = Object::default();
        coff::read_directives(text, &mut object);
        self.note_alternates_of(&object);
        self.note_libraries_of(object, path);
        self.link_with_what_objects_name();
    }

    fn note_alternates_of(&mut self, object: &Object<'_>) {
        for [name, to] in &object.alternates {
            let pair = [name, to].map(|it| self.global(it, false));
            self.objects.alternates.push(pair);
        }
        if let (Import::Numbered(name, number), [library]) = (object.import, &object.libraries[..])
        {
            let with_number = [name, format!("#{number}#").as_bytes(), library].concat();
            let pair = [name, &with_number].map(|it| self.global(it, false));
            self.objects.alternates.push(pair);
        }
    }

    pub(crate) fn note_version(&mut self, [name, with_version]: &[Vec<u8>; 2]) {
        let pair = [name, with_version].map(|it| self.global(it, false));
        self.objects.versions.push(pair);
    }

    fn note_libraries_of(&mut self, object: Object<'_>, path: &[u8]) {
        let named = object.libraries.into_iter();
        let with_directory = named.map(|it| [it, directory_of(path).to_vec()]);
        self.objects.libraries.extend(with_directory);
    }

    pub(crate) fn add_given_objects(&mut self) {
        let before = self.position;
        let mut assembled = core::mem::take(&mut self.objects.assembled);
        assembled.reverse();
        let given = core::mem::take(&mut self.objects.given).into_iter();
        for next in given.map(Some).chain([None]) {
            let end = next.as_ref().map_or(u32::MAX, |it| it.1);
            while let Some((path, it, position)) = assembled.pop_if(|it| it.2 < end) {
                self.position = position;
                self.place_assembled(&path, &it, None);
            }
            if let Some(([path, bytes], position)) = next {
                self.position = position;
                self.add_object(&path, &path, &bytes);
            }
        }
        self.position = before;
        self.link_with_what_objects_name();
    }

    fn open_archive(&mut self, path: &[u8], bytes: Vec<u8>) -> Option<Archive> {
        let archive = Archive::open(path, bytes, self.target, &mut |member| {
            let bytes = self.read_file(member)?;
            (self.objects.files).push((member.to_vec(), crate::link::hash(&bytes)));
            Some(bytes)
        });
        let mut archive = archive.map_err(|it| self.explain(path, it)).ok()?;
        (archive.position, archive.is_whole) = (self.next_position(), self.objects.takes_all);
        Some(archive)
    }

    pub(crate) fn add_archive(&mut self, path: &[u8], bytes: Vec<u8>) {
        let archive = self.open_archive(path, bytes);
        self.objects.archives.extend(archive);
    }

    pub(crate) fn add_archive_as_last_resort(&mut self, path: Vec<u8>) {
        self.objects.unopened.push(path);
    }

    /// Returns whether one has it. It may have told no more than the library that defines it.
    fn take_member(&mut self, g: u32, from: fn(&mut State) -> &mut Vec<Archive>) -> bool {
        let mut archives = core::mem::take(from(&mut self.objects));
        let found = archives.iter_mut().find_map(|it| {
            let member = it
                .member_with(self.name(g))
                .filter(|&at| !it.is_taken(at))?;
            (!self.is_in_shared_library_ahead_of(it.position, self.name(g))).then_some((it, member))
        });
        let is_found = found.is_some();
        if let Some((archive, member)) = found {
            self.add_member(archive, member);
        }
        self.place_common();
        *from(&mut self.objects) = archives;
        is_found
    }

    fn add_member(&mut self, archive: &mut Archive, member: usize) {
        let before = core::mem::replace(&mut self.position, archive.position);
        let mut next = Some(member);
        while let Some(member) = next.take().filter(|&it| !archive.is_taken(it)) {
            match archive.take(member) {
                (path, Some((name, bytes))) => {
                    let name = self.add_object(&name, path, bytes);
                    next = name.and_then(|it| archive.member_with(&it));
                }
                (path, None) => self.explain(path, Unreadable::Damaged),
            }
        }
        self.position = before;
    }

    fn needs_member(&self, archive: &Archive, entry: usize) -> bool {
        let (name, hash) = archive.name_of(entry);
        let (g, member) = (self.find_global(name, hash), archive.member_of(entry));
        let s = &self.syms[g];
        if g == 0 || self.needs_no_host(g) || archive.is_taken(member) {
            return false;
        } else if !s.is_common {
            return s.is_used
                && s.fl & (G_PROVISIONAL | G_IMPORT) == 0
                && self.is_worth_a_search(g)
                && !self.objects.defaults.iter().any(|it| it[0] == g)
                && !self.is_in_shared_library_ahead_of(archive.position, name);
        }
        let member = archive
            .contents_of(member)
            .filter(|_| self.target.is_linux());
        let member = member.and_then(|it| read(it, self.target).ok());
        member.is_some_and(|it| it.has_variable(name))
    }

    /// That of GNU ld, which goes through an archive until it has no more to offer.
    pub(crate) fn take_members_in_order(&mut self) {
        for &[g, to] in &self.objects.defaults {
            self.syms[to].is_used |= self.syms[g].is_used && !self.defines(g);
        }
        let (mut i, mut without_any) = (0, 0);
        while without_any < self.objects.archives.len() && self.error.is_none() {
            let mut archives = core::mem::take(&mut self.objects.archives);
            let (archive, mut has_taken) = (&mut archives[i], false);
            self.read_shared_libraries_ahead_of(archive.position);
            if core::mem::take(&mut archive.is_whole) {
                (archive.members().into_iter()).for_each(|it| self.add_member(archive, it));
                has_taken = true;
            }
            for entry in archive.entries_in_order() {
                if !archive.only_names_libraries && self.needs_member(archive, entry) {
                    self.add_member(archive, archive.member_of(entry));
                    has_taken = true;
                }
            }
            self.objects.archives = archives;
            self.link_with_what_objects_name();
            if has_taken {
                without_any = 0;
            } else {
                without_any += 1;
                i = (i + 1) % self.objects.archives.len();
            }
        }
    }

    pub(crate) fn define_ahead_of_host(&mut self, g: u32) {
        if self.defines(g) || self.syms[g].is_number || self.syms[g].fl & G_IMPORT != 0 {
            return;
        }
        if let Some(&[_, to]) = self.objects.defaults.iter().find(|it| it[0] == g) {
            return self.alias(g, to);
        }
        let calls = |l: &Link| l.calls.each_ref().map(Vec::len);
        let before = calls(self);
        if self.is_worth_a_search(g)
            && (self.syms[g].is_used || !self.objects.left_to_host.contains(&g))
            && self.take_member(g, |it| &mut it.archives)
        {
            if self.objects.are_calls_listed && calls(self) != before {
                let name = lossy(self.name(g));
                self.fail(format!(
                    "unsupported: \"{name}\" has constructors, and has turned out late to be needed"
                ));
            }
            self.link_with_what_objects_name();
            self.define_ahead_of_host(g);
        }
    }

    fn is_about_unwinding(&self, g: u32) -> bool {
        let starts: [&[u8]; 3] = [b"_Unwind_", b"__register_frame", b"__deregister_frame"];
        self.target.is_linux() && starts.iter().any(|it| self.name(g).starts_with(it))
    }

    pub(crate) fn define_as_last_resort(&mut self, g: u32) -> bool {
        let may_help = self.objects.has_any || self.is_about_unwinding(g);
        if self.is_worth_a_search(g)
            && (may_help || (self.target.is_linux() && self.knows_what_is_missing()))
            && !core::mem::replace(&mut self.objects.has_archives_of_compiler, true)
        {
            self.add_archives_of_compiler();
        }
        let has_more = self.is_worth_a_search(g)
            && may_help
            && self.target.is_linux()
            && !core::mem::replace(&mut self.objects.has_library_of_compiler, true);
        if has_more {
            self.link_with_shared(b":libgcc_s.so.1", &[]);
        }
        for path in core::mem::take(&mut self.objects.unopened) {
            let archive = self.read_file(&path);
            let archive = archive.and_then(|bytes| self.open_archive(&path, bytes));
            self.objects.last_resort.extend(archive);
        }
        if let Some(&[_, to]) = self.objects.alternates.iter().find(|it| it[0] == g) {
            self.alias(g, to);
            return true;
        }
        if !self.is_worth_a_search(g) {
            return false;
        }
        self.take_member(g, |it| &mut it.last_resort)
            || (self.knows_what_is_missing() && self.fall_back_on_inline_definition(g, |_| true))
            || has_more
            || self.link_with_rest_of_c_library(g)
    }

    /// The program's own definitions have none.
    pub(crate) fn go_by_version(&mut self, g: u32) {
        if self.needs_no_host(g) || !self.target.is_linux() {
            return;
        }
        if let Some(&[_, to]) = self.objects.versions.iter().find(|it| it[0] == g) {
            self.syms[to].fl |= self.syms[g].fl & (G_FUNC | G_WEAK);
            self.alias(g, to);
        } else if let (plain, Version::Other) = Version::of(self.name(g)) {
            let plain = self.find_global(plain, crate::link::hash(plain));
            if plain != 0 && self.defines(plain) {
                self.alias(g, plain);
            }
        }
    }

    pub(crate) fn is_archive_for_another_platform(&self, bytes: &[u8]) -> bool {
        let is_foreign = |it| matches!(read(it, self.target), Err(Unreadable::ForAnotherPlatform));
        let mut all = archive::all_but_tables(bytes).peekable();
        bytes.starts_with(archive::MAGIC) && all.peek().is_some() && all.all(is_foreign)
    }

    pub(crate) fn fall_back_on_inline_definition(
        &mut self,
        g: u32,
        will_do: fn(&InlineDefinition) -> bool,
    ) -> bool {
        let mut all = self.inline_definitions.iter();
        let found = all.find(|it| it.of == g && will_do(it) && self.defines(it.copy));
        found
            .map(|it| it.copy)
            .map(|to| self.alias(g, to))
            .is_some()
    }

    /// `__imp_f` holds the address of `f`. The others are copies of what does not change once the process has started.
    pub(crate) fn define_if_word_for_objects(&mut self, g: u32) {
        let (name, may_be_zero) = match self.name(g) {
            name @ (b"__favor"
            | b"__guard_check_icall_fptr"
            | b"__guard_dispatch_icall_fptr"
            | b"__isa_available"
            | b"__security_cookie") => ([b"__bun_cc_value_of", name].concat(), G_WEAK),
            name => match name.strip_prefix(b"__imp_") {
                Some(name) => (name.to_vec(), 0),
                None => return,
            },
        };
        if !self.defines(g) {
            let of = self.global(&name, false);
            let word = match may_be_zero {
                0 => self.bump(SLOTS, 8, 8),
                _ => self.words_to_write(8),
            };
            self.syms[of].fl |= may_be_zero;
            self.pending.push([word, of]);
            self.want(of);
            self.note_use(0, of);
            self.define_at(g, word, false);
        }
    }

    fn define_at(&mut self, g: u32, at: u32, is_code: bool) {
        let s = &mut self.syms[g];
        s.addr = self.base + at as u64;
        s.fl = s.fl & !(G_WEAK | G_YIELDS | G_FUNC)
            | G_DEFINED
            | G_INIT
            | G_OF_OBJECT
            | if is_code { G_FUNC | G_OPTIMIZED } else { 0 };
    }

    #[cold]
    pub(crate) fn define_as_bridge_from_windows(&mut self, g: u32, to: u32) {
        self.syms[to].fl |= G_POINTED_TO;
        self.want(to);
        self.note_use(0, to);
        let (word, align) = (self.word_with_address(to, 0), self.syms[g].align);
        let at = x64::write_bridge_from_windows(self, word, align);
        self.define_at(g, at, true);
    }

    fn place_part_of_call(&mut self, section: &Section<'_>, align: u64, turn: Turn) -> u32 {
        // sub rsp, 8; add rsp, 8; ret
        let of_x64: [&[u8]; 2] = [b"\x48\x83\xec\x08", b"\x48\x83\xc4\x08\xc3"];
        // stp x29, x30, [sp, #-16]!; ldp x29, x30, [sp], #16; ret
        let of_arm64: [&[u8]; 2] = [b"\xfd\x7b\xbf\xa9", b"\xfd\x7b\xc1\xa8\xc0\x03\x5f\xd6"];
        let [start, end] = match self.target.arch {
            Arch::X64 => of_x64,
            Arch::Arm64 => of_arm64,
        };
        let ahead = align.max(4);
        let size = section.size.saturating_add(ahead + end.len() as u64);
        let at = self.bump(CODE, size, ahead) + ahead as u32;
        if self.error.is_none() {
            self.write(at - 4, &[start, section.bytes, end].concat());
            let g = self.local(b"", true);
            self.define_at(g, at - 4, true);
            self.note_call(turn, g);
        }
        at
    }

    fn place_section(&mut self, section: &Section<'_>) -> Result<u32, Unreadable> {
        const LARGEST_ALIGNMENT: u64 = 1 << 28;
        let align = section.align.max(1);
        if !align.is_power_of_two() || align > LARGEST_ALIGNMENT {
            return Err(Unreadable::Damaged);
        }
        let has_addresses = || {
            section
                .relocations
                .iter()
                .any(|it| it.kind == Kind::Address64)
        };
        let purpose = self.section_of_object(&section.name, section.contents);
        let is_code = section.contents == Contents::Code;
        let set = match purpose {
            Purpose::OfSet(set) if self.has_room_in_sets(section.size, align) => Some(set),
            Purpose::PartOfCall(turn) if is_code && section.bytes.len() as u64 == section.size => {
                return Ok(self.place_part_of_call(section, align, turn));
            }
            _ => None,
        };
        if set.is_none() {
            self.note_if_left_out(&section.name, section.contents);
        }
        let area = match section.contents {
            _ if set.is_some() => ASIDE,
            Contents::Code => CODE,
            Contents::Constants | Contents::Frames if !self.runs_here() && has_addresses() => FIXED,
            Contents::Constants | Contents::Functions | Contents::Frames => LITERALS,
            _ if !self.runs_here() && section.name.starts_with(b".data.rel.ro") => FIXED,
            _ if section.bytes.is_empty() && section.relocations.is_empty() => BSS,
            _ => DATA,
        };
        let at = self.bump(area, section.size, align);
        if self.error.is_some() {
            return Ok(at);
        }
        self.write(at, section.bytes);
        if let Some(set) = set {
            self.add_to_set(set, at, section.size as u32, align as u32, is_code);
        }
        if let Purpose::OfCalls(turn) = purpose {
            let g = self.local(b"", false);
            self.define_at(g, at, false);
            self.syms[g].size = section.size as u32;
            self.note_call(turn, g);
        }
        if section.contents == Contents::Functions {
            self.objects.functions.push([at, section.size as u32]);
        } else if section.contents == Contents::Frames {
            self.bump(area, 4, 1);
            self.objects.frames.push(at);
        }
        Ok(at)
    }

    fn resolve(
        &mut self,
        object: &Object<'_>,
        places: &[Option<u32>],
        ahead: &[Resolved],
        symbol: &Symbol<'_>,
    ) -> Result<Resolved, Unreadable> {
        let (is_local, is_weak) = (
            symbol.binding == Binding::Local,
            symbol.binding == Binding::Weak,
        );
        let (section, offset) = match symbol.place {
            Place::Absolute(number) => {
                if !is_local {
                    let g = self.global(symbol.name, false);
                    self.define_as(g, Resolved::Number(number), false);
                }
                return Ok(Resolved::Number(number));
            }
            Place::Undefined if is_local => return Ok(Resolved::Dropped),
            Place::Undefined if symbol.name == b"__ImageBase" => {
                return Ok(Resolved::At(self.symbol_at(0), 0));
            }
            Place::InProgram(g, offset) => {
                self.note_use_from_outside(g);
                self.syms[g].is_used = true;
                return Ok(Resolved::At(g, offset as i64));
            }
            Place::SameAs(other, more) => {
                let what = match ahead[other] {
                    Resolved::At(to, offset) => Resolved::At(to, offset.wrapping_add(more)),
                    what => what,
                };
                return Ok(self.equate(symbol, what));
            }
            Place::SameAsInProgram(g, more) => {
                self.note_use_from_outside(g);
                return Ok(self.equate(symbol, Resolved::At(g, more)));
            }
            Place::In { section, offset } => (section, offset),
            place => {
                let first_unused = self.syms.n();
                let g = self.global(symbol.name, false);
                self.note_use_from_outside(g);
                let or_else = match place {
                    Place::OrElse(other) => Some(object.symbols.get(other).sound()?),
                    _ => None,
                };
                let is_weak = or_else.map_or(is_weak, |it| matches!(it.place, Place::Absolute(0)));
                self.objects.handles_exceptions |= symbol.name.starts_with(b"_Unwind_")
                    || bun_highway::narrow::memmem(symbol.name, b"_personality").is_some();
                match (place, or_else) {
                    (Place::Common { size, align }, _) => self.add_common(g, size, align.max(1)),
                    (_, Some(other)) if !is_weak => {
                        let to = self.global(other.name, false);
                        self.objects.defaults.push([g, to]);
                    }
                    _ if !is_weak => {
                        let s = &mut self.syms[g];
                        (s.fl, s.firmly_named_by) = (s.fl & !G_WEAK, NamedBy::Several);
                    }
                    _ if g == first_unused => self.syms[g].fl |= G_WEAK,
                    _ => {}
                }
                self.syms[g].is_used = true;
                return Ok(Resolved::At(g, 0));
            }
        };
        let within = object.sections.get(section).sound()?;
        if within.contents == Contents::ForEachThread {
            let g = self.global(symbol.name, false);
            self.objects.for_each_thread.insert(g);
            return Ok(Resolved::ForEachThread);
        }
        let is_code = within.contents == Contents::Code;
        let at = places[section].map(|start| start.wrapping_add(offset as u32));
        if offset > within.size {
            let is_near = offset.wrapping_add(MARGIN as u64) < within.size + 2 * MARGIN as u64;
            if !is_near || places[section].is_some_and(|it| area_of(it) == ASIDE) {
                return Err(far_from_its_section(symbol.name));
            }
        } else if is_code {
            self.objects.starts_of_code.extend(at);
        }
        if is_local {
            return Ok(match at {
                None if within.contents == Contents::Ignored => Resolved::NotLoaded,
                Some(at) if area_of(at) == ASIDE => Resolved::At(self.symbol_at(at), 0),
                Some(at) => Resolved::At(0, at as i64),
                None => Resolved::Dropped,
            });
        }
        let g = self.global(symbol.name, is_code);
        if self.syms[g].called == Called::Differently {
            self.refuse_convention_of(g);
        }
        let yields = is_weak || within.group.is_some();
        let fl = self.syms[g].fl;
        let is_ahead = |it: &Provisional| it.of == g && it.position <= self.position;
        let comes_late = yields && fl & G_PROVISIONAL != 0 && self.provisional.iter().any(is_ahead);
        if let Some(at) = at.filter(|_| !comes_late) {
            if !self.defines(g) || (fl & G_YIELDS != 0 && !yields && !self.sealed) {
                // What the host has given is in use.
                if fl & G_IMPORT == 0 {
                    self.define_at(g, at, is_code);
                    self.syms[g].fl |= if yields { G_YIELDS } else { 0 };
                }
            } else if !yields && fl & (G_YIELDS | G_INIT) == G_INIT && !self.rules.tolerates_doubles
            {
                self.fail(format!("\"{}\" is defined twice", lossy(symbol.name)));
            }
        }
        Ok(Resolved::At(g, 0))
    }

    fn equate(&mut self, symbol: &Symbol<'_>, what: Resolved) -> Resolved {
        if symbol.binding == Binding::Local {
            return what;
        }
        let g = self.global(symbol.name, false);
        match what {
            _ if symbol.binding == Binding::Global => self.define_as(g, what, false),
            Resolved::At(to @ 1.., 0) if !self.objects.has_chosen_among_weak => {
                self.syms[g].fl |= G_PROVISIONAL;
                self.add_provisional(g, to, u32::MAX, 0);
                return Resolved::At(g, 0);
            }
            _ => self.define_as(g, what, false),
        }
        what
    }

    fn note_use_from_outside(&mut self, g: u32) {
        self.give_away(g);
        let s = &mut self.syms[g];
        s.may_move = false;
        if s.called != Called::AsUsual && s.fl & G_OF_OBJECT == 0 && self.defines(g) {
            self.refuse_convention_of(g);
        }
    }

    /// Unless something else defines it.
    fn define_as(&mut self, g: u32, what: Resolved, is_code: bool) {
        match what {
            _ if self.defines(g) || self.syms[g].fl & G_IMPORT != 0 => {}
            Resolved::At(0, at) => {
                self.define_at(g, at as u32, is_code);
                self.syms[g].fl |= G_YIELDS;
            }
            Resolved::At(to, 0) if to == g => {}
            Resolved::At(to, 0) => self.alias(g, to),
            Resolved::At(mut to, offset) => {
                if let Some(&[_, other]) = self.objects.defaults.iter().find(|it| it[0] == to) {
                    to = other;
                }
                to = self.aliased(to);
                if self.syms[to].fl & (G_DEFINED | G_FUNC) == G_DEFINED {
                    let from = (self.syms[to].addr - self.base) as i64;
                    let at = from.wrapping_add(offset);
                    let is_inside = (offset as u64) <= self.syms[to].size as u64;
                    if area_near(at) != area_near(from)
                        || (area_near(at) == Some(ASIDE) && !is_inside)
                    {
                        let name = self.name(g).to_vec();
                        return self.explain(b"asm", far_from_its_section(&name));
                    }
                    self.define_at(g, at as u32, false);
                    self.note_use(0, to);
                    self.syms[to].has_neighbours = true;
                }
            }
            Resolved::Number(number) => {
                let s = &mut self.syms[g];
                (s.addr, s.fl, s.is_number) = (number, s.fl | G_IMPORT, true);
            }
            _ => {}
        }
    }

    /// The first section may have its place.
    fn place_object(
        &mut self,
        object: &Object<'_>,
        mut first: Option<u32>,
    ) -> Result<(), Unreadable> {
        let (known_groups, is_statement) = (self.objects.groups.len(), first.is_some());
        let first_start = self.objects.starts_of_code.len();
        let mut places = Vec::with_capacity(object.sections.len());
        for section in &object.sections {
            let is_known = |all: &[Vec<u8>], it: &[u8]| {
                all.binary_search_by(|known| known[..].cmp(it)).is_ok()
            };
            let is_kept = !matches!(
                section.contents,
                Contents::Ignored | Contents::ForEachThread
            ) && section
                .group
                .is_none_or(|it| !is_known(&self.objects.groups[..known_groups], it));
            if is_kept && let Some(group) = section.group {
                self.objects.groups.push(group.to_vec());
            }
            let place = match first.take() {
                None => is_kept.then(|| self.place_section(section)).transpose()?,
                known => known,
            };
            if section.contents == Contents::Code {
                self.objects.starts_of_code.extend(place);
            }
            places.push(place);
        }
        if known_groups != self.objects.groups.len() {
            self.objects.groups.shared_sort();
        }
        if self.error.is_some() {
            return Ok(());
        }

        let mut resolved = Vec::with_capacity(object.symbols.len());
        for it in &object.symbols {
            let what = self.resolve(object, &places, &resolved, it)?;
            if let Resolved::At(g @ 1.., _) = what {
                self.syms[g].is_named_by_object |= !is_statement;
            }
            resolved.push(what);
        }
        for &(symbol, g) in object.known_as {
            let is_code = matches!(object.symbols[symbol].place, Place::In { section, .. }
                if object.sections[section].contents == Contents::Code);
            self.define_as(self.aliased(g), resolved[symbol], is_code);
            if let Resolved::ForEachThread = resolved[symbol] {
                self.objects.for_each_thread.insert(self.aliased(g));
            }
        }
        let starts = &mut self.objects.starts_of_code;
        starts[first_start..].sort_numbers();
        if !starts[first_start.saturating_sub(1)..].is_sorted() {
            starts.sort_numbers();
        }
        self.note_alternates_of(object);

        let kept = || {
            let all = object.sections.iter().zip(&places);
            all.filter_map(|(section, &place)| Some((section, place?)))
        };
        let all = || kept().flat_map(|it| &it.0.relocations);
        let mut with_word: Vec<usize> = (all().filter(|it| it.is_indirect))
            .map(|it| it.symbol)
            .collect();
        with_word.sort_numbers();
        with_word.dedup();
        let starts_a_page = all().any(|it| it.kind == Kind::OffsetInTable);
        let align = if starts_a_page { 4096 } else { 8 };
        let table = self.bump(SLOTS, with_word.len() as u64 * 8, align);
        for (i, &symbol) in with_word.iter().enumerate() {
            let word = table + i as u32 * 8;
            match *resolved.get(symbol).sound()? {
                Resolved::At(g, addend) => self.pointer_for_object(word, g, addend),
                Resolved::Number(number) => self.write(word, &number.to_le_bytes()),
                Resolved::Dropped | Resolved::NotLoaded => {}
                Resolved::ForEachThread => return unsupported_thread_local(),
            }
        }

        for (section, start) in kept() {
            for it in &section.relocations {
                if it.offset.saturating_add(it.kind.bytes()) > section.size {
                    return Err(Unreadable::Damaged);
                }
                let (at, mut kind) = (start + it.offset as u32, it.kind);
                let mut to = *resolved.get(it.symbol).sound()?;
                if it.is_indirect {
                    let index = with_word.partition_point(|&other| other < it.symbol) as i64;
                    let from = match kind {
                        Kind::OffsetInTable | Kind::PlaceInTable32 | Kind::PlaceInTable64 => 0,
                        _ => table,
                    };
                    to = Resolved::At(0, from as i64 + index * 8);
                } else if object.symbols[it.symbol].name == b"_GLOBAL_OFFSET_TABLE_" {
                    to = Resolved::At(0, table as i64);
                }
                if kind == Kind::Distance32 && section.contents == Contents::Code {
                    kind = Kind::Operand32;
                }
                if let Resolved::At(0, place) = to
                    && area_near(place) != area_near(place.wrapping_add(it.addend))
                {
                    to = Resolved::At(self.symbol_at(place as u32), 0);
                }
                match to {
                    Resolved::At(g, more) if kind == Kind::Address64 => {
                        self.pointer_for_object(at, g, it.addend.wrapping_add(more));
                    }
                    Resolved::At(symbol, more) => {
                        self.want(symbol);
                        self.note_use(0, symbol);
                        let it = Relocation {
                            at,
                            kind,
                            symbol,
                            addend: it.addend.wrapping_add(more),
                        };
                        if kind == Kind::FromTable64 {
                            self.write(at, &[0; 8]);
                            self.relocate_later(at, Kind::Subtract64, 0, table as i64);
                        }
                        let is_short =
                            matches!(kind, Kind::Branch19 | Kind::Branch14 | Kind::Near21);
                        if !is_short
                            || area_of(at) != CODE
                            || self.needs_no_detour(it)
                            || !self.make_short_detour(it)
                        {
                            self.objects.relocations.push(it);
                        }
                    }
                    Resolved::Number(number)
                        if matches!(kind, Kind::Address32 | Kind::Address64) =>
                    {
                        let bytes = number.wrapping_add(it.addend as u64).to_le_bytes();
                        self.write(at, &bytes[..kind.bytes() as usize]);
                    }
                    Resolved::Number(_) => {
                        return Err(Unreadable::Unsupported("absolute symbols".into()));
                    }
                    Resolved::Dropped => {}
                    Resolved::NotLoaded => {
                        let what = "an address in a section that is not loaded";
                        return Err(Unreadable::Unsupported(what.into()));
                    }
                    Resolved::ForEachThread => return unsupported_thread_local(),
                }
            }
        }
        Ok(())
    }

    /// Another object may yet take the place of a definition.
    fn pointer_for_object(&mut self, at: u32, g: u32, addend: i64) {
        if g == 0 {
            return self.pointer(at, g, addend);
        }
        self.write(at, &addend.to_le_bytes());
        self.pending.push([at, g]);
        self.want(g);
        self.note_use(0, g);
    }

    /// Adds constructors and destructors that tell the library that unwinds the stack.
    pub(crate) fn register_frames_of_objects(&mut self) {
        let is_needed = self.objects.handles_exceptions;
        if (!is_needed && self.libraries.is_empty()) || self.objects.frames.is_empty() {
            return;
        }
        let names: [&[u8]; 2] = [b"__register_frame", b"__deregister_frame"];
        for (i, name) in names.into_iter().enumerate() {
            let first_unused = self.syms.n();
            let function = self.global(name, true);
            self.syms[function].fl |= (!is_needed && function == first_unused) as u16 * G_WEAK;
            let slot = self.slot(function);
            for j in 0..self.objects.frames.len() {
                let frames = self.objects.frames[j];
                let at = match self.target.arch {
                    Arch::X64 => x64::write_jump_with_argument(self, frames, slot),
                    Arch::Arm64 => arm64::write_jump_with_argument(self, frames, slot),
                };
                self.call_outermost([When::AtStart, When::AtEnd][i], at);
            }
        }
    }

    pub(crate) fn call_outermost(&mut self, when: When, code: u32) {
        let (turn, position, of) = (Turn::new(when, 0), 0, self.local(b"", true));
        self.define_at(of, code, true);
        self.calls[when as usize].push(Call { turn, position, of });
    }

    /// Once all has been relocated.
    pub(crate) fn describe_functions_of_objects(&mut self) {
        if self.objects.functions.is_empty() {
            return;
        }
        for [at, size] in core::mem::take(&mut self.objects.functions) {
            for word in (at..at + size / 4 * 4).step_by(4) {
                let word = u32::from_le_bytes(self.read_array(word));
                self.functions.push(word);
            }
        }
        let words_of_each = if self.target.arch == Arch::X64 { 3 } else { 2 };
        let mut all: Vec<&[u32]> = self.functions.chunks_exact(words_of_each).collect();
        all.shared_sort_unstable();
        self.functions = all.concat();
    }
}
