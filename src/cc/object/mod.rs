//! What other compilers have made: object files, and archives of them.
mod archive;
mod assembled;
mod coff;
mod elf;
mod far;
mod macho;
mod relocation;
mod sets;

use crate::decl::Section as Purpose;
use crate::link::*;
use crate::pp::directory_of;
use crate::target::{Arch, System, Target};
use crate::util::lossy;
use crate::{arm64, x64};
use archive::Archive;
pub(crate) use assembled::{Assembled, OwnSection, OwnSymbol, Surroundings};
use bun_sort::{SharedSort, SortByNumber};
pub(crate) use relocation::Kind;
use relocation::Relocation;
pub(crate) use sets::Sets;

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
    &bytes[..bun_highway::index_of_char(bytes, 0).unwrap_or(bytes.len())]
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
            name.split_at(bun_highway::index_of_char(name, b'@').unwrap_or(name.len()));
        match rest {
            [b'@', next, ..] if *next != b'@' => (plain, Version::Other),
            _ => (plain, Version::Default),
        }
    }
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
    ForEachThread,
}

#[derive(Default)]
pub(crate) struct State {
    /// Asked ahead of the host.
    archives: Vec<Archive>,
    /// Asked if the host has no answer.
    last_resort: Vec<Archive>,
    unopened: Vec<Vec<u8>>,
    has_any: bool,
    has_library_of_compiler: bool,
    groups: Vec<Vec<u8>>,
    /// Weak definitions in COFF.
    defaults: Vec<[u32; 2]>,
    alternates: Vec<[u32; 2]>,
    relocations: Vec<Relocation>,
    /// Where they lie, and their size.
    functions: Vec<[u32; 2]>,
    frames: Vec<u32>,
    handles_exceptions: bool,
    /// Places at which an instruction starts, in ascending order.
    starts_of_code: Vec<u32>,
    /// By symbol.
    ways_to_functions: Vec<u32>,
    /// That objects name, and the directories of the objects.
    pub(crate) libraries: Vec<[Vec<u8>; 2]>,
    /// The paths and the contents of those that wait for the end of the text, and their `units_ahead`.
    pub(crate) given: Vec<([Vec<u8>; 2], u32)>,
    /// The same for what has been assembled outside of functions.
    pub(crate) assembled: Vec<(Vec<u8>, Assembled, u32)>,
    /// The paths of files that are yet to be assembled.
    pub(crate) to_assemble: Vec<Vec<u8>>,
    /// That the program has named, with the hashes of their contents.
    pub(crate) files: Vec<(Vec<u8>, u32)>,
    /// How many translation units have been named ahead of the object.
    pub(crate) units_ahead: u32,
}

impl State {
    pub(crate) fn may_define_more(&self) -> bool {
        self.has_any
            || !(self.archives.is_empty()
                && self.unopened.is_empty()
                && self.last_resort.is_empty())
    }
    /// Those have to run at the start, by when it has to be known which members are needed.
    pub(crate) fn may_add_constructors(&self) -> bool {
        self.archives.iter().any(Archive::has_constructors)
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

    fn add_object(&mut self, name: &[u8], path: &[u8], bytes: &[u8]) {
        self.objects.has_any = true;
        let result = read(bytes, self.target).and_then(|object| {
            self.place_object(&object, None)?;
            self.note_libraries_of(object, path);
            Ok(())
        });
        if let Err(problem) = result {
            self.explain(name, problem);
        }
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
    }

    fn note_libraries_of(&mut self, object: Object<'_>, path: &[u8]) {
        let named = object.libraries.into_iter();
        let with_directory = named.map(|it| [it, directory_of(path).to_vec()]);
        self.objects.libraries.extend(with_directory);
    }

    pub(crate) fn add_given_objects(&mut self) {
        for (path, it, units_ahead) in core::mem::take(&mut self.objects.assembled) {
            self.objects.units_ahead = units_ahead;
            self.place_assembled(&path, &it, None);
        }
        for ([path, bytes], units_ahead) in core::mem::take(&mut self.objects.given) {
            self.objects.units_ahead = units_ahead;
            self.add_object(&path, &path, &bytes);
        }
        self.link_with_what_objects_name();
    }

    fn open_archive(&mut self, path: &[u8], bytes: Vec<u8>) -> Option<Archive> {
        let archive = Archive::open(path, bytes, self.target, &mut |member| {
            let bytes = self.read_file(member)?;
            (self.objects.files).push((member.to_vec(), crate::link::hash(&bytes)));
            Some(bytes)
        });
        archive.map_err(|it| self.explain(path, it)).ok()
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
        let found = (archives.iter_mut()).find_map(|it| it.take_member_with(self.name(g)));
        let is_found = found.is_some();
        match found {
            Some((path, Some((name, bytes)))) => self.add_object(&name, path, bytes),
            Some((path, None)) => self.explain(path, Unreadable::Damaged),
            None => {}
        }
        self.place_common();
        *from(&mut self.objects) = archives;
        is_found
    }

    pub(crate) fn define_ahead_of_host(&mut self, g: u32) {
        if self.defines(g) || self.syms[g].is_number {
            return;
        }
        if let Some(&[_, to]) = self.objects.defaults.iter().find(|it| it[0] == g) {
            self.alias(g, to);
        } else if !self.may_be_null(g) && self.take_member(g, |it| &mut it.archives) {
            self.link_with_what_objects_name();
            self.define_ahead_of_host(g);
        }
    }

    fn is_about_unwinding(&self, g: u32) -> bool {
        let starts: [&[u8]; 3] = [b"_Unwind_", b"__register_frame", b"__deregister_frame"];
        self.target.is_linux() && starts.iter().any(|it| self.name(g).starts_with(it))
    }

    pub(crate) fn define_as_last_resort(&mut self, g: u32) -> bool {
        let has_more = !self.may_be_null(g)
            && (self.objects.has_any || self.is_about_unwinding(g))
            && !core::mem::replace(&mut self.objects.has_library_of_compiler, true)
            && self.link_with_library_of_compiler();
        for path in core::mem::take(&mut self.objects.unopened) {
            let archive = self.read_file(&path);
            let archive = archive.and_then(|bytes| self.open_archive(&path, bytes));
            self.objects.last_resort.extend(archive);
        }
        if let Some(&[_, to]) = self.objects.alternates.iter().find(|it| it[0] == g) {
            self.alias(g, to);
            return true;
        }
        if self.may_be_null(g) || self.take_member(g, |it| &mut it.last_resort) {
            return !self.may_be_null(g);
        }
        let inline = self.inline_definitions.iter().find(|it| it[0] == g);
        match inline.filter(|it| self.knows_what_is_missing() && self.defines(it[1])) {
            Some(&[_, to]) => self.alias(g, to),
            None => return has_more,
        }
        true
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

    pub(crate) fn define_as_bridge_from_windows(&mut self, g: u32, to: u32) {
        self.syms[to].fl |= G_POINTED_TO;
        self.want(to);
        let (word, align) = (self.word_with_address(to, 0), self.syms[g].align);
        let at = x64::write_bridge_from_windows(self, word, align);
        self.define_at(g, at, true);
    }

    fn place_section(&mut self, section: &Section<'_>) -> Result<u32, Unreadable> {
        const LARGEST_ALIGNMENT: u64 = 1 << 21;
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
        let set = match purpose {
            Purpose::OfSet(set) if self.has_room_in_sets(section.size, align) => Some(set),
            _ => None,
        };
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
            self.add_to_set(set, at, section.size as u32, align as u32);
        }
        let list = match purpose {
            Purpose::Other | Purpose::OfCode | Purpose::OfSet(_) => None,
            Purpose::OfConstructors(priority) => Some((priority, 0)),
            Purpose::OfDestructors(priority) => Some((priority, 1)),
            Purpose::OfCallbacksForThreads(order) => Some((order, 2)),
        };
        if let Some((priority, list)) = list {
            let g = self.local(b"", false);
            self.define_at(g, at, false);
            self.syms[g].size = section.size as u32;
            let lists = [
                &mut self.ctors,
                &mut self.dtors,
                &mut self.callbacks_for_threads,
            ];
            lists[list].push((priority, g));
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
                return Ok(Resolved::At(g, offset as i64));
            }
            Place::SameAs(other, more) => {
                let what = match ahead[other] {
                    Resolved::At(to, offset) => Resolved::At(to, offset.wrapping_add(more)),
                    what => what,
                };
                if !is_local {
                    let g = self.global(symbol.name, false);
                    self.define_as(g, what, false);
                }
                return Ok(what);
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
                    || bun_highway::memmem(symbol.name, b"_personality").is_some();
                match (place, or_else) {
                    (Place::Common { size, align }, _) => self.common.push((g, size, align.max(1))),
                    (_, Some(other)) if !is_weak => {
                        let to = self.global(other.name, false);
                        self.objects.defaults.push([g, to]);
                    }
                    _ if !is_weak => self.syms[g].fl &= !G_WEAK,
                    _ if g == first_unused => self.syms[g].fl |= G_WEAK,
                    _ => {}
                }
                return Ok(Resolved::At(g, 0));
            }
        };
        let within = object.sections.get(section).sound()?;
        if within.contents == Contents::ForEachThread {
            return Ok(Resolved::ForEachThread);
        }
        if offset > within.size {
            return Err(Unreadable::Damaged);
        }
        let is_code = within.contents == Contents::Code;
        let at = places[section].map(|start| start + offset as u32);
        if is_code {
            self.objects.starts_of_code.extend(at);
        }
        if is_local {
            return Ok(match at {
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
        let is_ahead = |it: &Provisional| it.of == g && it.tu < self.objects.units_ahead;
        let comes_late = yields && fl & G_PROVISIONAL != 0 && self.provisional.iter().any(is_ahead);
        if let Some(at) = at.filter(|_| !comes_late) {
            if !self.defines(g) || (fl & G_YIELDS != 0 && !yields && !self.sealed) {
                // What the host has given is in use.
                if fl & G_IMPORT == 0 {
                    self.define_at(g, at, is_code);
                    self.syms[g].fl |= if yields { G_YIELDS } else { 0 };
                }
            } else if !yields && fl & (G_YIELDS | G_INIT) == G_INIT {
                self.fail(format!("\"{}\" is defined twice", lossy(symbol.name)));
            }
        }
        Ok(Resolved::At(g, 0))
    }

    fn note_use_from_outside(&mut self, g: u32) {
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
            Resolved::At(to, 0) => self.alias(g, to),
            Resolved::At(mut to, offset) => {
                if let Some(&[_, other]) = self.objects.defaults.iter().find(|it| it[0] == to) {
                    to = other;
                }
                to = self.aliased(to);
                if self.syms[to].fl & (G_DEFINED | G_FUNC) == G_DEFINED {
                    let at = (self.syms[to].addr - self.base).wrapping_add_signed(offset);
                    self.define_at(g, at as u32, false);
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
        let known_groups = self.objects.groups.len();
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
            resolved.push(self.resolve(object, &places, &resolved, it)?);
        }
        for &(symbol, g) in object.known_as {
            let is_code = matches!(object.symbols[symbol].place, Place::In { section, .. }
                if object.sections[section].contents == Contents::Code);
            self.define_as(self.aliased(g), resolved[symbol], is_code);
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
                Resolved::Dropped => {}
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
                    let from = if kind == Kind::OffsetInTable {
                        0
                    } else {
                        table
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
                        self.objects.relocations.push(Relocation {
                            at,
                            kind,
                            symbol,
                            addend: it.addend.wrapping_add(more),
                        });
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
    }

    /// Adds constructors and destructors that tell the library that unwinds the stack.
    pub(crate) fn register_frames_of_objects(&mut self) {
        if !self.objects.handles_exceptions || self.objects.frames.is_empty() {
            return;
        }
        let names: [&[u8]; 2] = [b"__register_frame", b"__deregister_frame"];
        for (i, name) in names.into_iter().enumerate() {
            let function = self.global(name, true);
            let slot = self.slot(function);
            for j in 0..self.objects.frames.len() {
                let frames = self.objects.frames[j];
                let at = match self.target.arch {
                    Arch::X64 => x64::write_jump_with_argument(self, frames, slot),
                    Arch::Arm64 => arm64::write_jump_with_argument(self, frames, slot),
                };
                let g = self.local(b"", true);
                self.define_at(g, at, true);
                [&mut self.ctors, &mut self.dtors][i].insert(0, (0, g));
            }
        }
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
