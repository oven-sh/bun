use crate::decl::{Direction, Turn, When};
use crate::inline::{B_HAS_WAITED, B_SERVES_HANDLER, B_WAITS, each_child};
use crate::ir::*;
use crate::program::{Failed, Host, Memory, Res, Sink};
use crate::target::{Arch, System, Target};
use crate::unit::{SF_ALWAYS_INLINE, Tu};
use crate::util::*;
use crate::{arm64, asm, library, object, x64};
use bun_sort::{SharedSort, SortByNumber};
use core::ops::Range;
use core::sync::atomic::AtomicBool;
use std::collections::{BTreeMap, BTreeSet};

pub(crate) const G_DEFINED: u16 = 1;
pub(crate) const G_INIT: u16 = 2;
pub(crate) const G_WEAK: u16 = 4;
pub(crate) const G_FUNC: u16 = 8;
pub(crate) const G_LOCAL: u16 = 16;
pub(crate) const G_WANTED: u16 = 32;
/// Holds numbers only, which are known and stay.
pub(crate) const G_CONSTANT: u16 = 64;
pub(crate) const G_IMPORT: u16 = 128;
pub(crate) const G_OPTIMIZED: u16 = 256;
/// Holds addresses of labels.
pub(crate) const G_LABELS: u16 = 512;
pub(crate) const G_PROVISIONAL: u16 = 1024;
pub(crate) const G_OF_OBJECT: u16 = 2048;
/// To a definition in another object file.
pub(crate) const G_YIELDS: u16 = 4096;

/// By data, or by code that has not been optimized.
pub(crate) const G_POINTED_TO: u16 = 8192;
/// It has been read, for it may be needed.
pub(crate) const G_CONSIDERED: u16 = 16384;
pub(crate) const G_HOLDS_ADDRESSES: u16 = 32768;

#[derive(Copy, Clone, Default, PartialEq, Eq)]
pub(crate) enum Called {
    #[default]
    AsUsual,
    /// Which a caller need not know.
    KeepingMore,
    Differently,
}
#[derive(Copy, Clone, PartialEq)]
pub(crate) enum NamedBy {
    Nobody,
    Unit(u32),
    /// All but one have been read to their end.
    Several,
}
impl NamedBy {
    pub(crate) fn and(self, other: NamedBy) -> NamedBy {
        match (self, other) {
            (NamedBy::Nobody, it) | (it, NamedBy::Nobody) => it,
            _ if self == other => self,
            _ => NamedBy::Several,
        }
    }
    pub(crate) fn but(self, unit: u32) -> NamedBy {
        match self == NamedBy::Unit(unit) {
            true => NamedBy::Nobody,
            false => self,
        }
    }
}
#[derive(Copy, Clone)]
pub(crate) struct GSym {
    name: u32,
    len: u32,
    pub(crate) addr: u64,
    pub(crate) fl: u16,
    /// To which its address leads.
    pub(crate) has_neighbours: bool,
    /// In place of an address, which an object file has given it. It is treated as an import that needs no host.
    pub(crate) is_number: bool,
    /// It has been defined without a value, and no code counts on its place.
    pub(crate) may_move: bool,
    pub(crate) returns_twice: bool,
    pub(crate) is_common: bool,
    pub(crate) is_constexpr: bool,
    /// By its definition.
    pub(crate) is_thread_local: bool,
    is_undefined_thread_local: bool,
    /// By something that belongs to the program. It is only noted if there are archives.
    pub(crate) is_used: bool,
    has_filled_slot: bool,
    pub(crate) is_named_by_code: bool,
    /// An address in its value.
    pub(crate) may_lack: bool,
    /// Not by a statement in a function.
    pub(crate) is_named_by_object: bool,
    /// Its value.
    pub(crate) is_known_to_initializers: bool,
    /// Not as weak.
    pub(crate) firmly_named_by: NamedBy,
    pub(crate) called: Called,
    pub(crate) size: u32,
    pub(crate) declared_size: u32,
    pub(crate) align: u32,
    pub(crate) slot: u32, // holds the address
    pub(crate) stub: u32, // jumps through the slot
    pub(crate) body: u32, // yet to be read
    pub(crate) fix: u32,  // the last of the displacements that wait for the address
    pub(crate) alias: u32,
    pub(crate) hash: u32,
}
impl GSym {
    /// Its value.
    pub(crate) fn is_known(&self, to_initializer: bool) -> bool {
        self.fl & G_CONSTANT != 0 || (to_initializer && self.is_known_to_initializers)
    }
}
const MB: u32 = 1 << 20;
/// An address that is this close to an area belongs to it.
pub(crate) const MARGIN: u32 = MB;
pub(crate) const AREAS: [u32; 11] = [
    MARGIN + 64,
    64 * MB,
    256 * MB,
    288 * MB,
    480 * MB,
    496 * MB,
    512 * MB,
    536 * MB,
    1256 * MB,
    1272 * MB,
    1280 * MB,
];
pub const BYTES_OF_PROGRAM: usize = 1536 << 20;
/// The parts of a program's memory that hold code.
pub const EXECUTABLE: [core::ops::Range<usize>; 2] = [
    AREAS[STUBS] as usize..AREAS[STUBS + 1] as usize,
    AREAS[CODE] as usize..BYTES_OF_PROGRAM,
];
/// Those that hold variables.
pub const VARIABLES: [core::ops::Range<usize>; 3] = [
    AREAS[DATA] as usize..AREAS[DATA + 1] as usize,
    AREAS[NESTED] as usize..AREAS[NESTED + 1] as usize,
    AREAS[BSS] as usize..AREAS[BSS + 1] as usize,
];
/// Those that hold constants.
pub const UNCHANGING: core::ops::Range<usize> = 0..AREAS[DATA] as usize;
pub const START_OF_SEALED: usize = AREAS[SEALED] as usize;
/// In the number with which code asks for a function.
const IS_MISSING: u32 = 1 << 31;
/// Ahead of the name of a symbol: not its address, but what leads to the copy of any thread.
pub const THREAD_LOCAL: &[u8] = b"thread-local ";
/// By alignment, unless more is asked for.
const LARGEST_TYPE: u32 = 64;
/// In the alignment of a thread-local variable.
pub const STARTS_AS_ZERO: u32 = 1 << 31;
/// In place of a place that is not to be written to after all.
pub(crate) const UNUSED: u32 = MARGIN + 8;
pub(crate) const DOES_NOT_FIT: &str =
    "an earlier definition is smaller or less aligned, which takes -fcommon";
const NO_MEMORY: &str = "there is not enough memory for the program";
/// Of a program that is not going to run where it is compiled. No symbol of the host lies near.
const BASE_ELSEWHERE: u64 = 1 << 62;
static AREA_OF_8_MB: [u8; BYTES_OF_PROGRAM >> 23] = {
    let (mut t, mut i, mut area) = ([0; BYTES_OF_PROGRAM >> 23], 0, 0);
    while i < t.len() {
        if area + 1 < AREAS.len() && AREAS[area + 1] as usize >> 23 == i {
            area += 1;
        }
        t[i] = area as u8;
        i += 1;
    }
    t
};
pub(crate) const LITERALS: usize = 0;
pub(crate) const CONSTANTS: usize = 1;
/// Constants with addresses in them.
pub(crate) const FIXED: usize = 2;
/// In their place while a program runs: literals with `%n`, which `printf` may refuse where they can be written to.
const SEALED: usize = FIXED;
/// What is longer is taken for data.
const MOST_BYTES_OF_FORMAT: u64 = 64 << 10;
pub(crate) const DATA: usize = 3;
/// What is defined within the initializer of an object whose size is yet to be found out.
pub(crate) const NESTED: usize = 4;
/// Where that is put together if it has no size either, and where the members of sets wait.
pub(crate) const ASIDE: usize = 5;
pub(crate) const STUBS: usize = 6;
pub(crate) const BSS: usize = 7;
pub(crate) const SLOTS: usize = 8;
/// As `SLOTS`, but written while the program runs.
pub(crate) const WORDS: usize = 9;
pub(crate) const CODE: usize = 10;
/// No area, but the place from which offsets count.
pub(crate) const ORIGIN: usize = AREAS.len();

/// What an object holds.
#[derive(Copy, Clone, PartialEq)]
pub(crate) enum Holds {
    Zeros,
    /// An initializer may follow.
    ZerosSoFar,
    Variables,
    Constants,
    ConstantAddresses,
    PartOfSet,
    Code,
}

/// How what has been written depends on the place of an area.
#[derive(Copy, Clone)]
pub(crate) enum Depends {
    Distance32,
    Distance64,
    Page21,
    Add32,
    Add64,
    Subtract32,
    Subtract64,
}

/// Stays in the cache.
const BYTES_OF_CODE_HELD_BACK: usize = 1 << 16;

/// What has yet to be written to the memory of the program. Zeros at its end may be left out.
#[derive(Default)]
pub(crate) struct Piece {
    pub(crate) at: u32,
    pub(crate) bytes: Vec<u8>,
}
impl Piece {
    /// False if there is not enough memory.
    fn flush(&mut self, top: u32, memory: &mut dyn Memory) -> bool {
        if self.at != top {
            if !memory.provide(self.at..top) {
                return false;
            }
            let size = self.bytes.len().min((top - self.at) as usize);
            memory.write(self.at, &self.bytes[..size]);
            self.at = top;
            self.bytes.clear();
        }
        true
    }
    #[cold]
    fn grow(&mut self, at: usize, bytes: &[u8]) {
        if bytes.iter().any(|&b| b > 0) {
            self.bytes
                .resize((at + bytes.len()).next_multiple_of(4096), 0);
        }
        let room = self.bytes.get_mut(at..).unwrap_or_default();
        let n = room.len().min(bytes.len());
        room[..n].copy_from_slice(&bytes[..n]);
    }
}

fn may_store_count(mut text: &[u8]) -> bool {
    while let Some(at) = bun_highway::narrow::index_of_char(text, b'%') {
        text = &text[at + 1..];
        let step = if text.starts_with(&[0; 3]) { 4 } else { 1 };
        let says_how = |c: u8| matches!(c, b'#' | b'$' | b'\'' | b'*'..=b'.' | b'0'..=b'9' | b'I');
        let says_size = |c: u8| {
            matches!(
                c | 32,
                b'f' | b'h' | b'j' | b'l' | b'q' | b't' | b'w' | b'z'
            )
        };
        let mut letters = text.iter().skip(step - 1).step_by(step);
        if letters.find(|&&c| !says_how(c) && !says_size(c)) == Some(&b'n') {
            return true;
        }
    }
    false
}

struct NoHost;
impl Host for NoHost {
    fn read_file(&self, _: &[u8], _: Sink<'_>) -> bool {
        false
    }
    fn is_same_file(&self, _: &[u8], _: &[u8]) -> bool {
        false
    }
    fn names_in(&self, _: &[u8]) -> Vec<Vec<u8>> {
        Vec::new()
    }
    fn symbol(&self, _: &[u8]) -> u64 {
        0
    }
    fn link_with(&self, _: &[u8], _: &[&[u8]]) -> bool {
        false
    }
}
impl Default for Box<dyn Host> {
    fn default() -> Self {
        Box::new(NoHost)
    }
}

pub(crate) type Noted = [u32; 3];

/// Finds the addresses that have been noted by their places.
#[derive(Default)]
pub(crate) struct Notes {
    part: Range<u32>,
    looked_at: Noted,
    until: Option<Noted>,
    /// The list, and the index in there.
    by_place: BTreeMap<u32, (u8, u32)>,
}

impl Notes {
    pub(crate) fn new(part: Range<u32>, since: Noted) -> Notes {
        Notes {
            part,
            looked_at: since,
            ..Notes::default()
        }
    }
    pub(crate) fn between(part: Range<u32>, [since, until]: [Noted; 2]) -> Notes {
        Notes {
            until: Some(until),
            ..Notes::new(part, since)
        }
    }
}

/// A weak definition, which counts if there is no other.
#[derive(Copy, Clone)]
pub(crate) struct Provisional {
    pub(crate) of: u32,
    pub(crate) stand_in: u32,
    pub(crate) tu: u32,
    pub(crate) sym: u32,
    pub(crate) position: u32,
}

/// What flags say.
#[derive(Copy, Clone, Default)]
pub(crate) struct Rules {
    /// The first definition counts.
    pub(crate) tolerates_doubles: bool,
    pub(crate) tolerates_missing: bool,
    pub(crate) drops_what_is_unused: bool,
}

/// It is meant for calls.
#[derive(Copy, Clone)]
pub(crate) struct InlineDefinition {
    pub(crate) of: u32,
    pub(crate) copy: u32,
    /// It does what the external one does.
    pub(crate) may_be_external: bool,
}

/// Of a function, or of those in a list.
#[derive(Copy, Clone)]
pub(crate) struct Call {
    pub(crate) turn: Turn,
    pub(crate) position: u32,
    pub(crate) of: u32,
}

#[derive(Default)]
pub(crate) struct Link {
    pub(crate) host: Box<dyn Host>,
    pub(crate) has_read_stream: AtomicBool,
    pub(crate) target: Target,
    pub(crate) spares_red_zone: bool,
    memory: Option<Box<dyn Memory>>,
    pub(crate) base: u64,
    pub(crate) top: [u32; AREAS.len()],
    /// The area in which the last object of unknown size has been begun.
    pub(crate) growing: usize,
    notes_of_objects: BTreeMap<u32, [Noted; 2]>,
    pub(crate) alignments: [u32; AREAS.len()],
    /// By area. All that lies ahead of them may be in use.
    pub(crate) pieces: [Piece; AREAS.len()],
    /// The objects in `BSS` that have an initializer, and their ends.
    pub(crate) large: Vec<(Piece, u32)>,
    /// The first that has happened. From then on what is linked is of no use.
    pub(crate) error: Option<String>,
    /// A place in the text, or zero.
    pub(crate) origin_of_error: u32,
    names: Vec<u8>,
    pub(crate) syms: UVec<GSym>,
    table: UVec<u32>,
    pub(crate) absolute: UVec<u32>,
    pub(crate) reach: Option<Box<crate::reach::Reach>>,
    /// As `absolute`, with the area to which they belong, for they lie far from it.
    pub(crate) astray: Vec<[u32; 2]>,
    /// How and on which area, and the place.
    pub(crate) dependent: Vec<[u32; 2]>,
    pub(crate) pending: UVec<[u32; 2]>,
    pub(crate) labels: UVec<[u32; 3]>,
    pub(crate) wanted: UVec<u32>,
    /// Functions that are needed unless they are inlined.
    pub(crate) considered: Vec<u32>,
    pub(crate) stubbed: UVec<u32>,
    /// By ascending symbol.
    thread_locals: Vec<[u32; 2]>,
    thread_locals_without_size: Vec<[u32; 2]>,
    pub(crate) spares_thread_locals: bool,
    undefined_thread_locals: Vec<[u32; 2]>,
    /// The word that is to tell where the copies are, and the symbol.
    pub(crate) thread_locals_of_libraries: Vec<[u32; 2]>,
    pub(crate) sets: object::Sets,
    pub(crate) provisional: Vec<Provisional>,
    pub(crate) inline_definitions: Vec<InlineDefinition>,
    /// With the size and the alignment.
    common: Vec<(u32, u64, u32)>,
    /// The hash, the place and the size.
    strings: UVec<[u32; 3]>,
    table_of_strings: UVec<u32>,
    /// The entry of the table that the last string has taken, if it was new.
    new_string: Option<u32>,
    /// By `When`.
    pub(crate) calls: [Vec<Call>; 3],
    /// Among the files of the program: of the one that is being worked on, and of the last one.
    pub(crate) position: u32,
    last_position: u32,
    /// The words of the `RUNTIME_FUNCTION`s of which Windows has yet to be told.
    pub(crate) functions: Vec<u32>,
    /// To that of functions with `__try`, and to that of the entry point.
    ways_to_handlers: [u32; 2],
    /// The shared ones, as the program names them.
    pub(crate) libraries: Vec<Vec<u8>>,
    pub(crate) objects: object::State,
    pub(crate) statements: Vec<asm::Statement>,
    pub(crate) patterns: asm::Patterns,
    pub(crate) encoder: asm::Encoder,
    /// Of the function that is being generated: the node, and where its code lies.
    pub(crate) statements_placed: Vec<[u32; 2]>,
    pub(crate) search: library::Search,
    pub(crate) rules: Rules,
    missing_libraries: String,
    pub(crate) strbuf: Vec<u8>,
    spare: Vec<u8>,
    pub(crate) sealed: bool,
    /// It is too late for another attempt.
    pub(crate) is_linked: bool,
    /// The word, and the instruction of the baseline that reads it.
    loads_of_addresses: Vec<[u32; 2]>,
    /// From where to where in `pending`, and the variable.
    in_doubt: Vec<[u32; 3]>,
    /// The place, and the variable that may lack an address.
    pointers_to_doubted: Vec<[u32; 2]>,
    /// The first variable has the address of the second.
    leads_to_doubted: Vec<[u32; 2]>,
    /// The variable, and the instruction of the baseline that comes ahead of the use.
    pub(crate) uses_of_doubted: Vec<[u32; 2]>,
    /// By variable: the missing symbol.
    lacks: BTreeMap<u32, u32>,
    given_away: Vec<u32>,
    /// Of those that have been called ahead of any definition.
    is_unknown_to_host: BTreeMap<u32, bool>,
    pub(crate) imports: UVec<[u32; 2]>,
    pub(crate) first_call: u32,
    pub(crate) counter_ran_out: u32,
}
pub(crate) fn could_not_load(library: &[u8]) -> String {
    format!("; could not load the library \"{}\"", lossy(library))
}
pub(crate) fn hash(s: &[u8]) -> u32 {
    let mut h = s.len() as u64;
    let (words, rest) = s.as_chunks::<8>();
    for &w in words {
        h = (h ^ u64::from_le_bytes(w))
            .wrapping_mul(0x9e3779b97f4a7c15)
            .rotate_left(29);
    }
    for &b in rest {
        h = (h ^ b as u64).wrapping_mul(0x100000001b3);
    }
    (h ^ h >> 32) as u32
}
#[inline(always)]
pub(crate) fn area_of(at: u32) -> usize {
    (AREA_OF_8_MB[at as usize >> 23] as usize).min(CODE)
}
pub(crate) fn area_near(at: i64) -> Option<usize> {
    let is_inside = (1..(BYTES_OF_PROGRAM - MARGIN as usize) as i64).contains(&at);
    is_inside.then(|| area_of(at as u32 + MARGIN))
}
impl Link {
    pub(crate) fn new(
        host: Box<dyn Host>,
        target: Target,
        memory: Option<Box<dyn Memory>>,
    ) -> Link {
        let mut l = Link {
            host,
            target,
            base: memory.as_ref().map_or(BASE_ELSEWHERE, |it| it.base()),
            memory,
            top: AREAS,
            alignments: AREAS.map(|_| 64),
            pieces: AREAS.map(|at| Piece {
                at,
                bytes: Vec::new(),
            }),
            names: Vec::with_capacity(4096),
            absolute: UVec::new(1024),
            strings: UVec::with_first(256, [0; 3]),
            ..Link::default()
        };
        l.table.fill(1024, 0);
        l.table_of_strings.fill(1024, 0);
        l.local(b"", false);
        l.syms[0].addr = l.base;
        l.syms[0].fl = G_DEFINED;
        l
    }
    /// What there is to know about a program that runs. All has been written to its memory.
    pub(crate) fn snapshot(&self) -> Link {
        Link {
            target: self.target,
            memory: self.memory.as_ref().map(|it| it.share()),
            base: self.base,
            top: self.top,
            pieces: self.top.map(|at| Piece {
                at,
                bytes: Vec::new(),
            }),
            #[cfg(debug_assertions)]
            names: self.names.clone(),
            syms: self.syms.clone(),
            patterns: self.patterns.clone(),
            ..Link::default()
        }
    }
    #[cold]
    pub(crate) fn fail(&mut self, message: String) {
        self.error.get_or_insert(message);
    }
    /// An object in `BSS` is about to be initialized.
    pub(crate) fn back(&mut self, at: u32, size: u32) {
        if area_of(at) == BSS && self.piece(at).is_none() {
            let (bytes, place) = (Vec::new(), self.large.partition_point(|it| it.0.at < at));
            self.large.insert(place, (Piece { at, bytes }, at + size));
        }
    }
    fn large_at(&self, at: u32) -> Option<usize> {
        let last = self
            .large
            .partition_point(|it| it.0.at <= at)
            .checked_sub(1)?;
        (at < self.large[last].1).then_some(last)
    }
    #[inline(always)]
    fn piece(&mut self, at: u32) -> Option<&mut Piece> {
        let area = area_of(at);
        if area == BSS {
            return self.large_at(at).map(|it| &mut self.large[it].0);
        }
        Some(&mut self.pieces[area]).filter(|piece| at >= piece.at)
    }
    #[inline(always)]
    pub(crate) fn write(&mut self, at: u32, bytes: &[u8]) {
        let Some(piece) = self.piece(at) else {
            return self.write_to_memory(at, bytes);
        };
        let at = (at - piece.at) as usize;
        match piece.bytes.get_mut(at..at + bytes.len()) {
            Some(room) => room.copy_from_slice(bytes),
            None => piece.grow(at, bytes),
        }
    }
    #[cold]
    fn write_to_memory(&mut self, at: u32, bytes: &[u8]) {
        if let Some(memory) = &mut self.memory
            && self.error.is_none()
        {
            memory.write(at, bytes);
        }
    }
    pub(crate) fn read(&self, at: u32, into: &mut [u8]) {
        let piece = match area_of(at) {
            BSS => self.large_at(at).map(|it| &self.large[it].0),
            area => Some(&self.pieces[area]).filter(|piece| at >= piece.at),
        };
        if let Some(piece) = piece {
            let known = piece
                .bytes
                .get((at - piece.at) as usize..)
                .unwrap_or_default();
            let n = known.len().min(into.len());
            into[..n].copy_from_slice(&known[..n]);
            into[n..].fill(0);
        } else if let Some(memory) = &self.memory {
            memory.read(at, into);
        } else {
            into.fill(0);
        }
    }
    pub(crate) fn read_array<const N: usize>(&self, at: u32) -> [u8; N] {
        let mut bytes = [0; N];
        self.read(at, &mut bytes);
        bytes
    }
    pub(crate) fn copy(&mut self, from: u32, to: u32, size: usize) {
        let mut bytes = core::mem::take(&mut self.spare);
        bytes.resize(size, 0);
        self.read(from, &mut bytes);
        self.write(to, &bytes);
        self.spare = bytes;
    }
    pub(crate) fn add_to_word(&mut self, at: u32, value: u64) {
        let word = u64::from_le_bytes(self.read_array(at));
        self.write(at, &word.wrapping_add(value).to_le_bytes());
    }
    /// A word that running code may look at.
    pub(crate) fn store(&mut self, at: u32, word: u64) {
        if at >= self.pieces[SLOTS].at {
            self.write(at, &word.to_le_bytes());
        } else if let Some(memory) = &mut self.memory {
            memory.store(at, word);
        }
    }
    fn flush(&mut self) {
        let Some(memory) = &mut self.memory else {
            return;
        };
        let to_seal = self.pieces[SEALED].at..self.top[SEALED];
        for (piece, top) in self.pieces.iter_mut().zip(self.top) {
            if !piece.flush(top, &mut **memory) {
                return self.fail(NO_MEMORY.into());
            }
            piece.bytes.shrink_to(BYTES_OF_CODE_HELD_BACK);
        }
        if !to_seal.is_empty() {
            self.top[SEALED] = memory.seal(to_seal);
            self.pieces[SEALED].at = self.top[SEALED];
        }
        for (piece, end) in self.large.drain(..) {
            let size = piece.bytes.len().min((end - piece.at) as usize);
            memory.write(piece.at, &piece.bytes[..size]);
        }
        if !self.functions.is_empty() && !memory.add_functions(&self.functions) {
            return self.fail(NO_MEMORY.into());
        }
        self.functions.clear();
        self.absolute.clear();
        self.notes_of_objects.clear();
        self.imports.clear();
        self.new_string = None;
    }
    /// Fills in a chain of instructions that wait for an address.
    fn patch(&mut self, at: u32, target: u32) {
        match self.target.arch {
            Arch::X64 => x64::patch(self, at, target),
            Arch::Arm64 => arm64::patch(self, at, target),
        }
    }
    pub(crate) fn way_into_compiler(&mut self, context: u64, to: u64, is_first_call: bool) -> u32 {
        match self.target.arch {
            Arch::X64 => x64::write_way_into_compiler(self, context, to, is_first_call),
            Arch::Arm64 => arm64::write_way_into_compiler(self, context, to),
        }
    }
    /// Distances below the stack pointer. Windows cannot unwind that way, so the stack has to overflow ahead of it.
    pub(crate) fn places_to_touch(&self) -> &'static [u32] {
        match self.target.system {
            System::Windows if cfg!(debug_assertions) => &[8, 4096, 8192, 12288],
            System::Windows => &[8, 3072],
            _ => &[],
        }
    }
    pub(crate) fn write_addresses_of_labels(&mut self, place_of: impl Fn(u32) -> u32) {
        for i in 0..self.labels.n() {
            let [at, label, other] = self.labels[i];
            let (value, size) = if other == 0 {
                self.absolute.push(at);
                (self.base + place_of(label) as u64, 8)
            } else {
                let distance = place_of(label).wrapping_sub(place_of(other & 0xff_ffff));
                (distance as i32 as u64, (other >> 24) as usize)
            };
            let mut addend = [0; 8];
            self.read(at, &mut addend[..size]);
            let sum = value.wrapping_add(u64::from_le_bytes(addend));
            self.write(at, &sum.to_le_bytes()[..size]);
        }
        self.labels.clear();
    }
    /// What follows the description of a frame: the handler and its `SCOPE_TABLE`. Empty if there is nothing to handle.
    pub(crate) fn handler_for(
        &mut self,
        tries: &[[u32; 4]],
        is_entry_point: bool,
        place_of: &dyn Fn(u32) -> u32,
    ) -> Vec<u8> {
        if tries.is_empty() && !is_entry_point {
            return Vec::new();
        }
        let kind = is_entry_point as usize;
        if self.ways_to_handlers[kind] == 0 {
            let names: [&[u8]; 2] = [b"__C_specific_handler", b"__bun_cc_handler_of_main"];
            let handler = self.global(names[kind], true);
            self.ways_to_handlers[kind] = self.write_jump_to(handler, STUBS);
        }
        let labels = tries.as_flattened().iter();
        let places = labels.map(|&l| if l == 0 { 0 } else { place_of(l) });
        let head = [self.ways_to_handlers[kind], tries.len() as u32];
        head.into_iter()
            .chain(places)
            .flat_map(u32::to_le_bytes)
            .collect()
    }
    /// Of what `handler_for` has made.
    pub(crate) fn note_handler(&mut self, at: u32, handler: &[u8]) {
        for (i, &word) in handler.as_chunks().0.iter().enumerate() {
            let place = u32::from_le_bytes(word);
            if i != 1 && place != 0 {
                self.note(at + i as u32 * 4, Depends::Add32, area_of(place));
            }
        }
    }
    pub(crate) fn note(&mut self, at: u32, how: Depends, area: usize) {
        use Depends::*;
        let is_distance = matches!(how, Distance32 | Distance64 | Page21);
        if !self.runs_here() && !(is_distance && area == area_of(at)) {
            self.dependent.push([how as u32 | (area as u32) << 8, at]);
        }
    }
    pub(crate) fn note_distance(&mut self, at: u32, how: Depends, to: u32) {
        self.note(at, how, area_of(to + MARGIN));
    }
    /// To which an address belongs that is written as a symbol and an addend.
    pub(crate) fn area_meant(&self, g: u32, offset_of_symbol: u64, addend: i64) -> usize {
        match (g, offset_of_symbol) {
            (0, _) => area_near(addend).unwrap_or(ORIGIN),
            (_, 0) => ORIGIN,
            _ => area_of(offset_of_symbol as u32 + MARGIN),
        }
    }
    /// None if it cannot be told from the place that it belongs to the symbol, which lies in the program.
    #[inline(always)]
    pub(crate) fn place_beside(&self, g: u32, addend: i64) -> Option<u32> {
        let at = self.syms[g].addr.wrapping_sub(self.base);
        let place = addend.wrapping_add(at as i64);
        let area = area_near(place)?;
        let is_near = at != 0 && area == area_of(at as u32 + MARGIN) && area != ASIDE;
        (g == 0 || is_near).then_some(place as u32)
    }
    #[cold]
    pub(crate) fn symbol_at(&mut self, place: u32) -> u32 {
        let g = self.local(b"", false);
        self.syms[g].addr = self.base + place as u64;
        self.syms[g].fl |= G_DEFINED | G_POINTED_TO;
        g
    }
    fn area_unless_it_runs_here(&self, area: usize, otherwise: usize) -> usize {
        if self.runs_here() { otherwise } else { area }
    }
    pub(crate) fn words_to_write(&mut self, size: u64) -> u32 {
        self.bump(self.area_unless_it_runs_here(WORDS, SLOTS), size, 8)
    }
    pub(crate) fn runs_here(&self) -> bool {
        self.memory.is_some()
    }
    pub(crate) fn read_file(&self, path: &[u8]) -> Option<Vec<u8>> {
        self.read_file_of_at_most(path, usize::MAX)
    }
    pub(crate) fn read_file_of_at_most(&self, path: &[u8], most: usize) -> Option<Vec<u8>> {
        let mut bytes = Vec::new();
        let into = Sink::new(&mut bytes, &self.has_read_stream).of_at_most(most);
        let is_there = self.host.read_file(path, into);
        is_there.then_some(bytes)
    }
    /// False if it cannot be loaded. It may not be needed.
    pub(crate) fn link_with_shared(&mut self, library: &[u8], directories: &[&[u8]]) -> bool {
        self.libraries.push(library.to_vec());
        let is_missing = self.runs_here() && !self.host.link_with(library, directories);
        if is_missing {
            self.missing_libraries += &could_not_load(library);
        }
        !is_missing
    }
    pub(crate) fn note_code_of(&mut self, g: u32) {
        if self.error.is_some() {
            return;
        }
        let fix = core::mem::take(&mut self.syms[g].fix);
        self.patch(fix, (self.syms[g].addr - self.base) as u32);
        if let Some(memory) = &mut self.memory
            && self.pieces[CODE].bytes.len() > BYTES_OF_CODE_HELD_BACK
            && !self.pieces[CODE].flush(self.top[CODE], &mut **memory)
        {
            self.fail(NO_MEMORY.into());
        }
    }
    #[inline(always)]
    fn end_of(&self, area: usize) -> u64 {
        let end_of_code = match self.target.arch {
            Arch::X64 => EXECUTABLE[1].end as u32,
            Arch::Arm64 => AREAS[CODE] + arm64::REACH_OF_CALL,
        };
        (AREAS.get(area + 1).copied().unwrap_or(end_of_code) - 2 * MARGIN) as u64
    }
    /// To the end of the area.
    pub(crate) fn room_at(&self, address: u64) -> i64 {
        let at = address - self.base;
        self.end_of(area_of(at as u32)) as i64 - at as i64
    }
    /// The first place from `at` on whose address is a multiple.
    pub(crate) fn align_code(&mut self, at: u32, align: u32) -> u32 {
        self.alignments[CODE] = self.alignments[CODE].max(align);
        (align_up(self.base + at as u64, align as u64) - self.base) as u32
    }
    pub(crate) fn end_function(&mut self, end: usize) {
        self.bump(CODE, end as u64 - self.top[CODE] as u64, 1);
    }
    /// The words that hold the number of a thread-local variable, its size, its alignment and the way to the copies of a library.
    /// An alias has no alignment, and for a size the distance to those of what it stands for.
    pub(crate) fn description_of_thread_local(&mut self, g: u32) -> u32 {
        let at = match self.thread_locals.binary_search_by_key(&g, |it| it[0]) {
            Ok(at) => return self.thread_locals[at][1],
            Err(at) => at,
        };
        let words = self.words_to_write(24);
        self.thread_locals.insert(at, [g, words]);
        self.thread_locals_without_size.push([g, words]);
        words
    }
    fn is_firm_thread_local(&self, g: u32) -> bool {
        self.syms[g].is_undefined_thread_local && !self.may_be_null(g)
    }
    /// What leads to the copies of a thread-local variable of a library, or zero if that shows when the program is loaded.
    fn way_to_copies_of(&self, g: u32) -> Option<u64> {
        if self.target.follows_microsoft() || self.objects.for_each_thread.contains(&g) {
            return None;
        } else if !self.knows_what_is_missing() || (!self.runs_here() && self.may_be_null(g)) {
            return Some(0);
        }
        let way = self.host.symbol(&[THREAD_LOCAL, self.name(g)].concat());
        (way != 0).then_some(way)
    }
    fn write_sizes_of_thread_locals(&mut self) {
        while let Some([g, words]) = self.thread_locals_without_size.pop() {
            self.go_by_version(g);
            let (to, it) = (self.aliased(g), self.syms[g]);
            if !self.defines(g) {
                self.undefined_thread_locals.push([g, words]);
            }
            self.syms[g].is_undefined_thread_local = !self.defines(g) && !self.may_be_null(g);
            if self.syms[g].is_undefined_thread_local {
                if !self.spares_thread_locals
                    && !self.is_linked
                    && (self.runs_here() || self.way_to_copies_of(to).is_none())
                {
                    let name = lossy(self.name(g));
                    self.fail(format!("undefined thread-local variable \"{name}\""));
                }
                continue;
            }
            let [size, align] = match to == g {
                true if self.defines(g) => [it.size, it.align.max(1)],
                true => [
                    it.declared_size,
                    it.align.max(LARGEST_TYPE) | STARTS_AS_ZERO,
                ],
                false => [self.description_of_thread_local(to).wrapping_sub(words), 0],
            };
            self.store(words + 8, size as u64 | (align as u64) << 32);
        }
    }
    /// Only C can define them, or a library.
    fn look_again_for_thread_locals(&mut self) {
        for [g, words] in core::mem::take(&mut self.undefined_thread_locals) {
            let to = self.aliased(g);
            let is_imported = !self.defines(to) && self.syms[to].fl & G_IMPORT != 0;
            if is_imported
                && (self.syms[to].addr != 0 || !self.runs_here())
                && let Some(way) = self.way_to_copies_of(to)
            {
                self.store(words + 16, way * self.runs_here() as u64);
                self.thread_locals_of_libraries.push([words + 16, to]);
                self.syms[g].is_undefined_thread_local = false;
                continue;
            } else if !self.syms[g].is_undefined_thread_local {
                let may_come = !is_imported && !self.defines(to);
                (self.undefined_thread_locals).extend(may_come.then_some([g, words]));
                continue;
            }
            let is_amiss = match self.defines(to) {
                true => !self.syms[to].is_thread_local,
                false => is_imported && !self.may_be_null(g) && !self.is_spared(to),
            };
            if is_amiss {
                self.fail_for_want_of(g);
            }
            self.thread_locals_without_size.push([g, words]);
        }
        self.write_sizes_of_thread_locals();
    }
    pub(crate) fn name(&self, g: u32) -> &[u8] {
        &self.names[self.syms[g].name as usize..][..self.syms[g].len as usize]
    }
    /// A snapshot has no names.
    pub(crate) fn may_be_named(&self, g: u32, name: &[u8]) -> bool {
        self.syms[g].hash == hash(name)
    }
    pub(crate) fn named_code(&self) -> impl Iterator<Item = u32> {
        (1..self.syms.n()).filter(|&g| {
            let (s, name) = (&self.syms[g], self.name(g));
            s.fl & (G_DEFINED | G_FUNC) == G_DEFINED | G_FUNC
                && s.alias == 0
                && (AREAS[CODE] as u64..=self.top[CODE] as u64)
                    .contains(&s.addr.wrapping_sub(self.base))
                && !name.is_empty()
                && name.iter().all(u8::is_ascii_graphic)
        })
    }
    pub(crate) fn local(&mut self, name: &[u8], is_fn: bool) -> u32 {
        self.names.extend_from_slice(name);
        self.syms.add(GSym {
            name: (self.names.len() - name.len()) as u32,
            addr: 0,
            len: name.len() as u32,
            fl: G_LOCAL | if is_fn { G_FUNC } else { 0 },
            has_neighbours: false,
            is_number: false,
            may_move: false,
            returns_twice: false,
            is_common: false,
            is_constexpr: false,
            is_thread_local: false,
            is_undefined_thread_local: false,
            is_used: false,
            has_filled_slot: false,
            is_named_by_code: false,
            may_lack: false,
            is_named_by_object: false,
            is_known_to_initializers: false,
            firmly_named_by: NamedBy::Nobody,
            declared_size: 0,
            called: Called::AsUsual,
            size: 0,
            align: 0,
            slot: 0,
            stub: 0,
            body: 0,
            fix: 0,
            alias: 0,
            hash: 0,
        })
    }
    /// Where the symbol is, or would be.
    fn place_in_table(&self, name: &[u8], hash: u32) -> u32 {
        let mask = self.table.n() - 1;
        let mut i = hash & mask;
        loop {
            let g = self.table[i];
            if g == 0 || (self.syms[g].hash == hash && self.name(g) == name) {
                return i;
            }
            i = (i + 1) & mask;
        }
    }
    /// Zero if nothing has named it.
    pub(crate) fn find_global(&self, name: &[u8], hash: u32) -> u32 {
        self.table[self.place_in_table(name, hash)]
    }
    pub(crate) fn has_global(&self, name: &[u8]) -> bool {
        self.find_global(name, hash(name)) != 0
    }
    pub(crate) fn global(&mut self, name: &[u8], is_fn: bool) -> u32 {
        let h = hash(name);
        let (i, mut mask) = (self.place_in_table(name, h), self.table.n() - 1);
        if self.table[i] != 0 {
            return self.table[i];
        }
        let g = self.local(name, is_fn);
        self.syms[g].fl &= !G_LOCAL;
        self.syms[g].hash = h;
        self.table[i] = g;
        if g * 2 > mask {
            mask = mask * 4 + 3;
            self.table.fill(mask as usize + 1, 0);
            for g in 1..=g {
                if self.syms[g].fl & G_LOCAL == 0 {
                    let mut i = self.syms[g].hash & mask;
                    while self.table[i] != 0 {
                        i = (i + 1) & mask;
                    }
                    self.table[i] = g;
                }
            }
        }
        g
    }
    pub(crate) fn free_name_of(&mut self, g: u32) {
        let place = self.place_in_table(self.name(g), self.syms[g].hash);
        self.table[place] = self.local(b"", false);
        self.syms[g].fl |= G_LOCAL;
    }
    /// What has been noted of the symbol goes along, and its former name is free again.
    pub(crate) fn rename(&mut self, g: u32, name: &[u8], has_storage: bool) -> u32 {
        let (first_unused, was) = (self.syms.n(), self.syms[g]);
        let other = self.global(name, was.fl & G_FUNC != 0);
        let is_settled = |it: u32| self.syms[it].alias != 0 || self.defines(it);
        let is_defined = has_storage || is_settled(g);
        if other == g || (is_defined && is_settled(other)) {
            return g;
        }
        let place = self.place_in_table(self.name(g), was.hash);
        let (mut kept, mut gone) = (other, g);
        if is_defined || other >= first_unused {
            (kept, gone) = (g, other);
            let new = self.syms[other];
            let its_place = self.place_in_table(name, new.hash);
            self.table[its_place] = g;
            let it = &mut self.syms[g];
            (it.name, it.len, it.hash) = (new.name, new.len, new.hash);
            self.is_unknown_to_host.remove(&g);
        }
        self.table[place] = self.local(b"", false);
        let (was @ GSym { fl, align, .. }, it) = (self.syms[gone], &mut self.syms[kept]);
        it.firmly_named_by = it.firmly_named_by.and(was.firmly_named_by);
        it.is_named_by_code |= was.is_named_by_code;
        (self.syms[gone].fl, self.syms[gone].alias) = (fl | G_LOCAL, kept);
        let may_be_missing = !is_defined && !self.defines(kept);
        self.syms[kept].fl |= fl & (G_POINTED_TO | (may_be_missing as u16 * G_WEAK));
        self.syms[kept].align = self.syms[kept].align.max(align);
        if fl & G_WANTED != 0 {
            self.want(kept);
        }
        kept
    }
    #[inline(always)]
    pub(crate) fn bump(&mut self, area: usize, size: u64, align: u64) -> u32 {
        let at = align_up(self.base + self.top[area] as u64, align) - self.base;
        if at.saturating_add(size) > self.end_of(area) {
            self.fail("the program is too large".into());
            return self.top[area] - 1;
        }
        self.top[area] = (at + size) as u32;
        self.alignments[area] = self.alignments[area].max(align as u32);
        at as u32
    }
    pub(crate) fn literal_space(&mut self, size: u64, align: u64) -> u32 {
        self.bump(LITERALS, size, align)
    }
    pub(crate) fn literal(&mut self, bytes: &[u8], align: u64) -> u32 {
        let at = self.bump(LITERALS, bytes.len() as u64, align);
        self.write(at, bytes);
        at
    }
    pub(crate) fn holds_literals(&self, at: u32, size: u32) -> bool {
        at >= AREAS[LITERALS] && at.saturating_add(size) <= self.end_of_literals_at(at)
    }
    pub(crate) fn end_of_literals_at(&self, at: u32) -> u32 {
        self.top[[LITERALS, SEALED][(at >= AREAS[SEALED] && self.runs_here()) as usize]]
    }
    /// Stays where it is, however often a body is read.
    pub(crate) fn string(&mut self, bytes: &[u8], align: u64) -> u32 {
        if self.strings.n() * 2 > self.table_of_strings.n() {
            let mask = self.table_of_strings.n() * 4 - 1;
            self.table_of_strings.fill(mask as usize + 1, 0);
            for s in 1..self.strings.n() {
                let mut i = self.strings[s][0] & mask;
                while self.table_of_strings[i] != 0 {
                    i = (i + 1) & mask;
                }
                self.table_of_strings[i] = s;
            }
        }
        let (h, mask) = (hash(bytes), self.table_of_strings.n() - 1);
        let mut i = h & mask;
        while self.table_of_strings[i] != 0 {
            let [known, at, size] = self.strings[self.table_of_strings[i]];
            if known == h
                && (at as u64).is_multiple_of(align)
                && size as usize == bytes.len()
                && self.holds(at, bytes)
            {
                self.new_string = None;
                return at;
            }
            i = (i + 1) & mask;
        }
        let size = bytes.len() as u64;
        let is_sealed = size <= MOST_BYTES_OF_FORMAT
            && may_store_count(bytes)
            && self.top[SEALED] as u64 + size + align <= self.end_of(SEALED)
            && (self.memory.as_ref()).is_some_and(|it| it.can_be_sealed());
        let at = self.bump([LITERALS, SEALED][is_sealed as usize], size, align);
        self.write(at, bytes);
        self.table_of_strings[i] = self.strings.add([h, at, size as u32]);
        self.new_string = Some(i);
        at
    }
    fn holds(&mut self, at: u32, bytes: &[u8]) -> bool {
        let mut known = core::mem::take(&mut self.spare);
        known.resize(bytes.len(), 0);
        self.read(at, &mut known);
        self.spare = known;
        self.spare == bytes
    }
    fn zero(&mut self, at: u32, size: usize) {
        if let Some(piece) = self.piece(at) {
            let known = piece.bytes.iter_mut().skip((at - piece.at) as usize);
            known.take(size).for_each(|byte| *byte = 0);
        }
    }
    #[cold]
    pub(crate) fn drop_string(&mut self, at: u32, size: u32) {
        let area = area_of(at);
        if at + size == self.top[area]
            && self.strings[self.strings.n() - 1][1] == at
            && let Some(entry) = self.new_string.take()
        {
            self.table_of_strings[entry] = 0;
            self.strings.pop();
            self.zero(at, size as usize);
            self.top[area] = at;
        }
    }
    pub(crate) fn place(&mut self, g: u32, size: u64, align: u64, depth: u32, holds: Holds) {
        let area = match holds {
            Holds::PartOfSet => ASIDE,
            Holds::Code => {
                let piece = &mut self.pieces[CODE];
                piece.bytes.truncate((self.top[CODE] - piece.at) as usize);
                CODE
            }
            _ if depth != 0 => {
                let fits = size + align <= self.end_of(NESTED) - self.top[NESTED] as u64;
                [BSS, NESTED][(fits || self.growing == BSS) as usize]
            }
            Holds::Constants if self.runs_here() && size < MB as u64 => CONSTANTS,
            _ if self.runs_here() => [DATA, BSS][(size >= 4096) as usize],
            Holds::Zeros => BSS,
            Holds::ZerosSoFar if size >= 4096 => BSS,
            Holds::Variables if size + align > self.end_of(DATA) - self.top[DATA] as u64 => BSS,
            Holds::ZerosSoFar | Holds::Variables => DATA,
            Holds::Constants => CONSTANTS,
            Holds::ConstantAddresses => FIXED,
        };
        self.place_in(area, g, size, align);
    }
    fn place_in(&mut self, area: usize, g: u32, size: u64, align: u64) -> u32 {
        let at = self.bump(area, size, align.max(1));
        let s = &mut self.syms[g];
        s.addr = self.base + at as u64;
        s.size = size as u32;
        s.fl = s.fl & !(G_WEAK | G_FUNC) | G_DEFINED;
        at
    }
    pub(crate) fn place_aside(&mut self, g: u32) {
        self.place_in(ASIDE, g, 0, 8);
    }
    /// An object is written up to there.
    #[inline(always)]
    pub(crate) fn note_end(&mut self, at: u32, size: i64) {
        if (AREAS[ASIDE]..AREAS[ASIDE + 1]).contains(&at) {
            self.top[ASIDE] = self.top[ASIDE].max(at + size.max(0) as u32);
        }
    }
    pub(crate) fn fetch_from_aside(&mut self, g: u32, size: u32, align: u64, notes: &mut Notes) {
        let from = (self.syms[g].addr - self.base) as u32;
        self.place(g, size.max(1) as u64, align, 1, Holds::Variables);
        let to = (self.syms[g].addr - self.base) as u32;
        self.back(to, size);
        self.syms[g].size = size;
        if self.error.is_none() {
            self.copy(from, to, size as usize);
            for (place, note) in self.notes_in(from, size as usize, notes) {
                *self.place_of_note(note) = place - from + to;
            }
        }
        self.zero(from, size as usize);
        self.top[ASIDE] = from;
    }
    pub(crate) fn leave_no_gap(&mut self, part: core::ops::Range<u32>) {
        if let Some(memory) = &mut self.memory {
            memory.let_gaps_be_read(part);
        }
    }
    pub(crate) fn empty_aside(&mut self) {
        self.pieces[ASIDE].bytes = Vec::new();
        self.top[ASIDE] = AREAS[ASIDE];
    }
    /// False if an earlier definition has given it a place that does not do.
    pub(crate) fn place_unless_placed(
        &mut self,
        g: u32,
        size: u64,
        align: u64,
        depth: u32,
        holds: Holds,
    ) -> bool {
        let s = self.syms[g];
        if s.fl & G_DEFINED != 0 {
            return s.size as u64 >= size && s.addr.is_multiple_of(align.max(1));
        }
        self.place(g, size, align, depth, holds);
        true
    }
    /// Of an object that has just been placed and initialized.
    pub(crate) fn take_no_room_for_zeros(&mut self, g: u32, align: u64, since: Noted) {
        let (at, size) = ((self.syms[g].addr - self.base) as u32, self.syms[g].size);
        if self.runs_here() || at + size != self.top[DATA] || since != self.noted() {
            return;
        }
        let known = self.pieces[DATA].bytes.get((at - AREAS[DATA]) as usize..);
        if bun_highway::narrow::index_of_not_char(known.unwrap_or_default(), 0).is_none() {
            self.top[DATA] = at;
            self.place(g, size as u64, align, 0, Holds::Zeros);
        }
    }
    pub(crate) fn next_position(&mut self) -> u32 {
        self.last_position += 1;
        self.last_position
    }
    pub(crate) fn note_call(&mut self, turn: Turn, of: u32) {
        let position = self.position;
        self.calls[turn.when as usize].push(Call { turn, position, of });
    }
    pub(crate) fn calls_in_order(&self, when: When) -> Vec<Call> {
        let all = &self.calls[when as usize];
        let mut order: Vec<usize> = (0..all.len())
            .filter(|&i| self.defines(all[i].of))
            .collect();
        order.shared_sort_by_key(|&i| {
            let Call { turn, position, .. } = all[i];
            let (position, i) = match turn.direction {
                Direction::AsListed => (position, i),
                Direction::BackwardsInEachFile => (position, !i),
                Direction::Backwards => (!position, !i),
            };
            match self.target.system {
                System::MacOs => (position, turn.order, i),
                _ => (turn.order, position, i),
            }
        });
        order.into_iter().map(|i| all[i]).collect()
    }
    pub(crate) fn add_provisional(&mut self, of: u32, stand_in: u32, tu: u32, sym: u32) {
        self.provisional.push(Provisional {
            of,
            stand_in,
            tu,
            sym,
            position: self.position,
        });
    }
    /// Its size, and the function for which the C library uses that of the executable in place of its own.
    pub(crate) fn variable_of_library(&self, g: u32) -> Option<(i64, &'static [u8])> {
        Some(match (self.target.is_linux().then(|| self.name(g)))? {
            b"optarg" => (8, b"getopt"),
            b"opterr" | b"optind" | b"optopt" => (4, b"getopt"),
            b"getdate_err" => (4, b"getdate"),
            b"__progname" | b"__progname_full" => (8, b"_start"),
            _ if self.target.system == System::LinuxMusl => return None,
            b"argp_err_exit_status" => (4, b"argp_parse"),
            b"argp_program_bug_address"
            | b"argp_program_version"
            | b"argp_program_version_hook" => (8, b"argp_parse"),
            b"error_message_count" | b"error_one_per_line" => (4, b"error"),
            b"error_print_progname" => (8, b"error"),
            b"obstack_alloc_failed_handler" => (8, b"_obstack_begin"),
            b"obstack_exit_failure" => (4, b"_obstack_begin"),
            b"re_syntax_options" => (8, b"re_compile_pattern"),
            _ => return None,
        })
    }
    /// Nothing but the name leads to this definition of it.
    pub(crate) fn may_be_left_to_library(&self, g: u32, defined: u32) -> bool {
        let mut others = (1..self.syms.n()).filter(|&it| it != g && self.syms[it].alias != 0);
        let is_plain = |it: &GSym| !it.is_named_by_object && it.align <= self.syms[defined].size;
        defined != 0
            && is_plain(&self.syms[g])
            && is_plain(&self.syms[defined])
            && !others.any(|it| self.aliased(it) == defined)
            && (self.target != Target::HOST || self.ask_host_for(g) != 0)
    }
    /// A constructor gives it the value that the program has defined, if any.
    pub(crate) fn leave_to_library(&mut self, g: u32, value: u32) {
        self.syms[g].addr = self.ask_host_for(g);
        self.syms[g].fl |= G_IMPORT;
        if value == 0 || self.name(g).starts_with(b"__progname") {
            return;
        }
        self.note_use(0, value);
        let value = self.syms[self.aliased(value)];
        let (slot, place) = (self.slot(g), (value.addr - self.base) as u32);
        let copy = match self.target.arch {
            Arch::X64 => x64::write_copy_through(self, slot, place, value.size),
            Arch::Arm64 => arm64::write_copy_through(self, slot, place, value.size),
        };
        self.call_outermost(When::AtStart, copy);
    }
    pub(crate) fn add_common(&mut self, g: u32, size: u64, align: u32) {
        self.syms[g].is_common = true;
        self.common.push((g, size, align));
    }
    /// The largest of the definitions without an initializer counts, if there is no other.
    pub(crate) fn place_common(&mut self) {
        let mut all = core::mem::take(&mut self.common);
        all.iter_mut().for_each(|it| it.0 = self.aliased(it.0));
        all.sort_numbers();
        for same in all.chunk_by(|a, b| a.0 == b.0) {
            let (g, size, _) = same[same.len() - 1];
            let align = same
                .iter()
                .fold(self.syms[g].align, |all, it| all.max(it.2));
            if !self.defines(g) || (self.syms[g].fl & G_YIELDS != 0 && !self.sealed) {
                self.syms[g].fl &= !(G_YIELDS | G_OF_OBJECT | G_OPTIMIZED);
                self.place(g, size, align as u64, 0, Holds::Zeros);
            }
        }
    }
    pub(crate) fn extend(&mut self, g: u32, size: u64) {
        self.syms[g].size = size as u32;
        let at = (self.syms[g].addr - self.base) as u32;
        self.top[area_of(at)] = at;
        self.bump(area_of(at), size.max(1), 1);
    }
    pub(crate) fn aliased(&self, mut g: u32) -> u32 {
        while self.syms[g].alias != 0 {
            g = self.syms[g].alias;
        }
        g
    }
    pub(crate) fn defines(&self, g: u32) -> bool {
        let s = &self.syms[self.aliased(g)];
        s.fl & G_DEFINED != 0 || s.body != 0
    }
    pub(crate) fn alias(&mut self, g: u32, to: u32) {
        if self.aliased(to) == g {
            return self.fail(format!("\"{}\" is an alias of itself", lossy(self.name(g))));
        }
        self.syms[g].alias = to;
        self.note_use(g, to);
        self.syms[to].fl |= G_POINTED_TO;
        self.want(g);
        self.want(to);
    }
    pub(crate) fn set_body(&mut self, g: u32, body: u32, soft: bool) {
        let s = &mut self.syms[g];
        if soft && (s.fl & G_DEFINED != 0 || s.body != 0) {
            return;
        }
        s.body = body;
        s.fl = s.fl & !G_WEAK | G_FUNC;
    }
    pub(crate) fn is_there(&self, g: u32, offset: u64, bytes: u64) -> bool {
        let s = &self.syms[g];
        offset.saturating_add(bytes) <= s.size.max(s.declared_size) as u64 && s.fl & G_WEAK == 0
    }
    #[cold]
    pub(crate) fn may_be_null(&self, g: u32) -> bool {
        self.syms[g].fl & G_WEAK != 0
    }
    pub(crate) fn is_worth_a_search(&self, g: u32) -> bool {
        !self.may_be_null(g) || self.syms[g].firmly_named_by != NamedBy::Nobody
    }
    #[inline(always)]
    pub(crate) fn address(&self, g: u32) -> u64 {
        self.syms[g].addr
    }
    /// Notes that the address has to be found by the time of linking.
    #[inline(always)]
    pub(crate) fn want(&mut self, g: u32) {
        if self.syms[g].fl & G_WANTED == 0 {
            self.syms[g].fl |= G_WANTED;
            self.wanted.push(g);
        }
    }
    pub(crate) fn slot(&mut self, g: u32) -> u32 {
        if self.syms[g].slot == 0 {
            self.syms[g].slot = self.bump(SLOTS, 16, 8);
            self.want(g);
        }
        self.syms[g].slot
    }
    fn write_jump_to(&mut self, g: u32, area: usize) -> u32 {
        let slot = self.slot(g);
        self.write_jump_through(area, slot)
    }
    /// The function to which a word in a list of constructors or destructors leads.
    pub(crate) fn function_listed_at(&mut self, at: u32) -> Option<u64> {
        let listed = u64::from_le_bytes(self.read_array(at));
        if area_near(listed.wrapping_sub(self.base) as i64).is_some() {
            return Some(listed);
        } else if self.runs_here() {
            return Some(listed).filter(|it| ![0, u64::MAX].contains(it));
        }
        let &[_, g] = self.imports.all().iter().find(|it| it[0] == at)?;
        (!self.may_be_null(g)).then(|| self.base + self.write_jump_to(g, CODE) as u64)
    }
    pub(crate) fn write_jump_through(&mut self, area: usize, slot: u32) -> u32 {
        match self.target.arch {
            Arch::X64 => x64::write_jump_through(self, area, slot),
            Arch::Arm64 => arm64::write_jump_through(self, area, slot),
        }
    }
    /// The slot through which a function is called. At first it leads to the compiler.
    pub(crate) fn call_slot(&mut self, g: u32) -> u32 {
        if self.syms[g].stub == 0 {
            self.stub(g);
        }
        self.syms[g].slot
    }
    pub(crate) fn stub(&mut self, g: u32) -> u32 {
        if self.syms[g].stub != 0 {
            return self.syms[g].stub;
        }
        let slot = self.bump(SLOTS, 16, 8);
        let at = match self.target.arch {
            Arch::X64 => x64::write_stub(self, slot, g),
            Arch::Arm64 => arm64::write_stub(self, slot, g),
        };
        let s = &mut self.syms[g];
        (s.slot, s.stub) = (slot, at);
        self.stubbed.push(g);
        at
    }
    fn stub_among_code(&mut self, g: u32) {
        let slot = self.call_slot(g);
        self.bump(CODE, 0, self.syms[g].align.max(16) as u64);
        self.syms[g].stub = self.write_jump_through(CODE, slot);
    }
    pub(crate) fn pointer(&mut self, at: u32, g: u32, addend: i64) {
        self.syms[g].fl |= G_POINTED_TO;
        self.note_use_in_initializer(g);
        let s = self.syms[g];
        if s.may_lack {
            self.pointers_to_doubted.push([at, g]);
        }
        let known = s.addr != 0
            && s.fl & G_IMPORT == 0
            && !s.may_move
            && match self.runs_here() {
                true => s.fl & G_FUNC == 0 && area_of((s.addr - self.base) as u32) != ASIDE,
                false => self.place_beside(g, addend).is_some(),
            };
        let value = addend.wrapping_add(if known { s.addr as i64 } else { 0 });
        self.write(at, &value.to_le_bytes());
        if known {
            self.absolute.push(at);
        } else {
            self.pending.push([at, g]);
            self.want(g);
        }
    }
    /// How many addresses have been noted, which spares a look at those of other objects.
    pub(crate) fn noted(&self) -> Noted {
        [self.absolute.n(), self.pending.n(), self.labels.n()]
    }
    /// The place of one that has been noted in these bytes, and the symbol that is yet to be added. `u32::MAX` stands for a label.
    #[cold]
    pub(crate) fn address_among(&self, g: u32, at: u32, size: u32) -> Option<(u32, u32)> {
        let [since, until] = self.notes_of(g);
        let known = (self.absolute.slice(since[0], until[0]).iter()).map(|&place| (place, 0));
        let pending = (self.pending.slice(since[1], until[1]).iter()).map(|it| (it[0], it[1]));
        let labels = self.labels.all().iter().map(|it| (it[0], u32::MAX));
        (known.chain(pending).chain(labels)).find(|it| it.0 < at + size && at < it.0 + 8)
    }
    /// For an object that has just been initialized.
    pub(crate) fn remember_notes(&mut self, g: u32, since: Noted) {
        self.notes_of_objects.insert(g, [since, self.noted()]);
    }
    /// From where to where in the lists they are to be found.
    pub(crate) fn notes_of(&self, g: u32) -> [Noted; 2] {
        let [since, until] = match self.notes_of_objects.get(&g) {
            Some(&known) => known,
            None => [Noted::default(), self.noted()],
        };
        [
            [since[0], since[1], 0],
            [until[0], until[1], self.labels.n()],
        ]
    }
    fn place_of_note(&mut self, (list, index): (u8, u32)) -> &mut u32 {
        match list {
            0 => &mut self.absolute[index],
            1 => &mut self.pending[index][0],
            _ => &mut self.labels[index][0],
        }
    }
    fn notes_in(&mut self, at: u32, size: usize, notes: &mut Notes) -> Vec<(u32, (u8, u32))> {
        let until = notes.until.unwrap_or_else(|| self.noted());
        let looked_at = core::mem::replace(&mut notes.looked_at, until);
        for (list, (first, end)) in (0..).zip(looked_at.into_iter().zip(notes.looked_at)) {
            for index in first..end {
                let place = *self.place_of_note((list, index));
                if notes.part.contains(&place) {
                    notes.by_place.insert(place, (list, index));
                }
            }
        }
        let inside = notes.by_place.range(at..at + size as u32);
        inside.map(|(&place, &note)| (place, note)).collect()
    }
    pub(crate) fn replicate(&mut self, from: u32, to: u32, size: usize, notes: &mut Notes) {
        self.copy(from, to, size);
        for (place, (list, index)) in self.notes_in(from, size, notes) {
            let at = place - from + to;
            match list {
                0 => self.absolute.push(at),
                1 => self.pending.push([at, self.pending[index][1]]),
                _ => {
                    let [_, label, other] = self.labels[index];
                    self.labels.push([at, label, other]);
                }
            }
        }
    }
    pub(crate) fn clear(&mut self, at: u32, size: usize, notes: &mut Notes) {
        self.zero(at, size);
        for (place, note) in self.notes_in(at, size, notes) {
            notes.by_place.remove(&place);
            *self.place_of_note(note) = UNUSED;
        }
    }
    pub(crate) fn forget_value_of(&mut self, g: u32) {
        let (at, size) = ((self.syms[g].addr - self.base) as u32, self.syms[g].size);
        let mut notes = Notes::new(at..at + size, Noted::default());
        self.clear(at, size as usize, &mut notes);
    }
    fn ask_host_for(&self, g: u32) -> u64 {
        // What another platform has shows when the program is loaded.
        match self.target == Target::HOST {
            true => self.host.symbol(self.name(g)),
            false => 0,
        }
    }
    pub(crate) fn may_yet_define(&mut self, g: u32) -> bool {
        if self.sealed || self.syms[g].fl & G_LOCAL != 0 {
            return !self.sealed;
        }
        let known = self.is_unknown_to_host.get(&g).copied();
        let is_unknown = known.unwrap_or_else(|| self.ask_host_for(g) == 0);
        self.is_unknown_to_host.insert(g, is_unknown);
        is_unknown
    }
    pub(crate) fn needs_no_host(&self, g: u32) -> bool {
        self.defines(g) || self.syms[g].alias != 0 || self.syms[g].is_number
    }
    fn note_import(&mut self, at: u32, g: u32) {
        let g = self.aliased(g);
        if !self.syms[g].is_number {
            self.imports.push([at, g]);
        }
    }
    /// Returns what the host has, unless objects define it.
    pub(crate) fn search_for(&mut self, g: u32) -> Option<u64> {
        if self.target.follows_microsoft() {
            self.define_if_word_for_objects(g);
        }
        if self.objects.may_define_more() {
            self.define_ahead_of_host(g);
        }
        self.define_if_linker_does(g);
        self.go_by_version(g);
        if !self.knows_what_is_missing() && !self.needs_no_host(g) {
            self.fall_back_on_inline_definition(g, |it| it.may_be_external);
        }
        if self.needs_no_host(g) {
            return None;
        }
        let a = self.ask_host_for(g);
        if a != 0 && self.is_firm_thread_local(g) && self.way_to_copies_of(g).is_none() {
            return Some(0);
        } else if a == 0 && self.define_as_last_resort(g) {
            self.link_with_what_objects_name();
            return (!self.needs_no_host(g)).then(|| self.ask_host_for(g));
        }
        Some(a)
    }
    pub(crate) fn is_missing(&mut self, g: u32) -> bool {
        let g = self.aliased(g);
        !self.defines(g) && self.syms[g].addr == 0 && self.search_for(g) == Some(0)
    }
    /// What a library has shows when it is loaded too, which is to run it.
    pub(crate) fn knows_what_is_missing(&self) -> bool {
        self.target == Target::HOST && (self.runs_here() || self.libraries.is_empty())
    }
    pub(crate) fn import(&mut self, g: u32) -> u64 {
        let Some(a) = self.search_for(g) else {
            return self.final_address(g);
        };
        let is_out_of_reach = a == 0
            && self.is_firm_thread_local(g)
            && (self.knows_what_is_missing() || self.way_to_copies_of(g).is_none());
        self.syms[g].fl |= (self.rules.tolerates_missing && !is_out_of_reach) as u16 * G_WEAK;
        if a == 0
            && (self.knows_what_is_missing() || is_out_of_reach)
            && self.syms[g].fl & G_WEAK == 0
        {
            match &mut self.reach {
                Some(it) => it.missing.push(g),
                None => self.fail_for_want_of(g),
            }
        } else if self.syms[g].called == Called::Differently {
            self.refuse_convention_of(g);
        }
        self.syms[g].fl |= G_IMPORT;
        self.syms[g].addr = a;
        a
    }
    pub(crate) fn fail_for_want_of(&mut self, g: u32) {
        let (name, missing) = (lossy(self.name(g)), &self.missing_libraries);
        let kind = match self.is_firm_thread_local(g) {
            true => ", which is thread-local",
            false => "",
        };
        self.fail(format!("undefined symbol \"{name}\"{kind}{missing}"));
    }
    /// It makes no difference among functions that are compiled here.
    pub(crate) fn refuse_convention_of(&mut self, g: u32) {
        let name = lossy(self.name(g));
        self.fail(format!(
            "unsupported: the calling convention of \"{name}\", which other code counts on"
        ));
    }
    /// To find out may add code, which has to wait for the end of the function that is being generated.
    pub(crate) fn has_address_to_come(&self, g: u32) -> bool {
        !self.sealed || (!self.defines(g) && self.syms[self.aliased(g)].fl & G_IMPORT == 0)
    }
    /// A missing address, unless something keeps track of what is needed.
    #[inline(always)]
    pub(crate) fn reports_at_use(&self) -> bool {
        self.is_linked && self.reach.is_none()
    }
    /// Returns the word from which the instruction at `load` gets it.
    pub(crate) fn word_for_address_to_come(&mut self, g: u32, load: u32) -> u32 {
        let word = self.bump(SLOTS, 8, 8);
        self.pending.push([word, g]);
        if self.reports_at_use() {
            self.loads_of_addresses.push([word, load]);
        }
        word
    }
    /// Whether the code that the baseline makes for an arm of a choice may end the program.
    #[inline(always)]
    pub(crate) fn may_end_in_arm(&self, d: &Node, nodes: &[Node], extra: &UVec<u32>) -> bool {
        self.reports_at_use()
            && (self.may_end_in(d.b, nodes, extra) || self.may_end_in(d.c, nodes, extra))
    }
    fn may_end_in(&self, n: u32, nodes: &[Node], extra: &UVec<u32>) -> bool {
        let d = &nodes[n as usize];
        let mut may = d.op == GADDR && (self.has_address_to_come(d.a) || self.syms[d.a].may_lack);
        if d.need() == 1 {
            each_child!(d, extra, |c| may |= self.may_end_in(c, nodes, extra));
        }
        may
    }
    /// The code from there on is going to be made again.
    pub(crate) fn forget_code_from(&mut self, start: u32) {
        let all = self.loads_of_addresses.iter_mut().rev();
        all.take_while(|it| it[1] >= start)
            .for_each(|it| it[1] = u32::MAX);
        while self.uses_of_doubted.pop_if(|it| it[1] >= start).is_some() {}
    }
    /// Of a variable that only code can name.
    #[cold]
    pub(crate) fn doubt_addresses_in(&mut self, variable: u32, since: Noted) {
        let GSym { addr, size, .. } = self.syms[variable];
        let start = (addr - self.base) as u32;
        let is_inside = |at: u32| at.wrapping_sub(start) < size;
        for i in since[1]..self.pending.n() {
            let [at, g] = self.pending[i];
            let g = self.aliased(g);
            if is_inside(at) && self.syms[g].fl & (G_IMPORT | G_WEAK) == 0 && !self.defines(g) {
                match self.in_doubt.last_mut() {
                    Some([_, end, of]) if (*end, *of) == (i, variable) => *end += 1,
                    _ => self.in_doubt.push([i, i + 1, variable]),
                }
                self.syms[variable].may_lack = true;
            }
        }
        while let Some([_, g]) = self.pointers_to_doubted.pop_if(|it| is_inside(it[0])) {
            self.leads_to_doubted.push([variable, g]);
            self.syms[variable].may_lack = true;
        }
    }
    /// To what does not ask whether it lacks an address.
    pub(crate) fn give_away(&mut self, g: u32) {
        self.given_away.extend(self.syms[g].may_lack.then_some(g));
    }
    /// The symbol for want of which there is no address, or no use for it.
    pub(crate) fn missing_for(&mut self, g: u32) -> Option<u32> {
        let to = self.aliased(g);
        let is_firm = !self.rules.tolerates_missing
            && !self.may_be_null(to)
            && (self.syms[to].fl & G_IMPORT == 0 || self.is_spared(to));
        (self.lacks.get(&g).copied()).or_else(|| (is_firm && self.is_missing(g)).then_some(g))
    }
    fn divert_to_compiler(&mut self, from: u32, missing: u32) -> bool {
        match self.target.arch {
            Arch::X64 => x64::divert_to_compiler(self, from, missing | IS_MISSING),
            Arch::Arm64 => arm64::divert_to_compiler(self, from, missing | IS_MISSING),
        }
    }
    /// A program that is running may never get there.
    #[inline(always)]
    fn leave_to_be_reported(&mut self, pending: u32) -> bool {
        let [word, g] = self.pending[pending];
        let at = self.in_doubt.partition_point(|it| it[1] <= pending);
        if let Some(&[first, _, variable]) = self.in_doubt.get(at)
            && first <= pending
        {
            let known = self.lacks.get(&variable).copied().filter(|&it| it == g);
            let missing = known.or_else(|| self.missing_for(g));
            self.lacks.extend(missing.map(|it| (variable, it)));
            return missing.is_some();
        }
        let Ok(at) = (self.loads_of_addresses).binary_search_by_key(&word, |it| it[0]) else {
            return false;
        };
        let load = self.loads_of_addresses[at][1];
        (self.missing_for(g))
            .is_some_and(|it| load == u32::MAX || self.divert_to_compiler(load, it))
    }
    fn settle_doubts(&mut self) {
        let leads = core::mem::take(&mut self.leads_to_doubted);
        for &[variable, g] in &leads {
            let missing = self.lacks.get(&g).copied();
            self.lacks.extend(missing.map(|it| (variable, it)));
        }
        for [g, at] in core::mem::take(&mut self.uses_of_doubted) {
            let missing = self.lacks.get(&g).copied();
            if missing.is_some_and(|it| !self.divert_to_compiler(at, it)) {
                self.given_away.push(g);
            }
        }
        let pointed_to = self.pointers_to_doubted.drain(..).map(|it| it[1]);
        self.given_away.extend(pointed_to);
        for g in core::mem::take(&mut self.given_away) {
            if let Some(&missing) = self.lacks.get(&g) {
                self.fail_for_want_of(missing);
            }
        }
        let doubted = self.in_doubt.drain(..).map(|it| it[2]);
        for g in doubted.chain(leads.iter().map(|it| it[0])) {
            self.syms[g].may_lack = self.lacks.contains_key(&g);
        }
    }
    /// The address that a program sees.
    pub(crate) fn final_address(&mut self, g: u32) -> u64 {
        let g = self.aliased(g);
        let s = self.syms[g];
        if self.runs_here()
            && s.fl & (G_FUNC | G_OF_OBJECT) == G_FUNC
            && (s.body != 0 || s.fl & G_DEFINED != 0)
        {
            return self.base + self.stub(g) as u64;
        }
        if s.addr != 0 || s.fl & G_IMPORT != 0 {
            self.give_away(g);
            s.addr
        } else if self.defines(g) {
            self.fail(format!("undefined symbol \"{}\"", lossy(self.name(g))));
            0
        } else {
            self.import(g)
        }
    }
    /// From now on any thread may run the code.
    pub(crate) fn publish(&mut self, g: u32, code: u64) {
        self.store(self.syms[g].slot, code);
    }
    fn fill_in_what_waits_for(&mut self, g: u32) {
        let s = self.syms[g];
        if s.stub != 0 || ((s.slot == 0 || s.has_filled_slot) && s.fix == 0) {
            return;
        }
        let a = self.final_address(g);
        let foreign = a.wrapping_sub(self.base) >= BYTES_OF_PROGRAM as u64;
        if s.fix != 0 {
            let mut target = (a - if foreign { a } else { self.base }) as u32;
            if foreign {
                target = self.write_jump_to(g, CODE);
            }
            self.patch(s.fix, target);
            self.syms[g].fix = 0;
        }
        let slot = self.syms[g].slot;
        if slot != 0
            && self.syms[g].stub == 0
            && !core::mem::replace(&mut self.syms[g].has_filled_slot, true)
        {
            self.store(slot, a);
            if foreign {
                self.note_import(slot, g)
            } else {
                self.note_address(slot, g, a)
            }
        }
    }
    /// Of a word to which the address of a symbol has been added.
    fn note_address(&mut self, at: u32, g: u32, address: u64) {
        if !self.runs_here() {
            let place = u64::from_le_bytes(self.read_array(at)).wrapping_sub(self.base) as i64;
            let area = self.area_meant(g, address - self.base, place);
            if area_near(place) != Some(area) {
                return self.astray.push([at, area as u32]);
            }
        }
        self.absolute.push(at)
    }
    /// Code that runs elsewhere is never written to.
    pub(crate) fn refuse_addresses_in_code(&mut self) {
        let words = self.astray.iter().chain(self.imports.all()).map(|it| it[0]);
        let mut words = words.chain(self.absolute.all().iter().copied());
        if words.any(|at| area_of(at) == CODE) {
            self.fail("there is an address in the code of an object file or in assembly. It has to be position-independent".into());
        }
    }
    /// Fills in every address.
    fn finish(&mut self) {
        self.write_sizes_of_thread_locals();
        let (mut wanted, mut pending) = (0, 0);
        // An address may come with a member of an archive, which wants more.
        while wanted < self.wanted.n() || pending < self.pending.n() || self.has_to_relocate() {
            self.relocate_objects();
            while wanted < self.wanted.n() {
                self.fill_in_what_waits_for(self.wanted[wanted]);
                wanted += 1;
            }
            while pending < self.pending.n() {
                let [at, g] = self.pending[pending];
                pending += 1;
                if at == UNUSED || self.leave_to_be_reported(pending - 1) {
                    continue;
                }
                let a = self.final_address(g);
                self.add_to_word(at, a);
                if a.wrapping_sub(self.base) >= BYTES_OF_PROGRAM as u64 {
                    self.note_import(at, g)
                } else {
                    self.note_address(at, g, a)
                }
            }
        }
        self.describe_functions_of_objects();
        self.require_what_is_needed();
        self.look_again_for_thread_locals();
        self.pending.clear();
        self.loads_of_addresses.clear();
        self.settle_doubts();
        self.notes_of_objects.clear();
        for &g in self.wanted.all() {
            self.syms[g].fl &= !G_WANTED;
        }
        self.wanted.clear();
        self.sealed = true;
        if self.error.is_none() {
            self.flush();
        }
    }
}

impl Tu {
    #[inline(always)]
    pub(crate) fn check_linking(&mut self) -> Res {
        let Some(error) = self.g.link.error.take() else {
            return Ok(());
        };
        if self.g.link.origin_of_error != 0 {
            return self.err_in_assembly(self.g.link.origin_of_error, &error);
        }
        self.g.error = error.into();
        Err(Failed)
    }
    pub(crate) fn finish_linking(&mut self) -> Res {
        self.g.link.finish();
        self.check_linking()
    }
    /// So that those of a set lie side by side. Each comes with the bounds.
    pub(crate) fn gather_functions(&mut self, mut all: Vec<[u32; 3]>) -> Res {
        for set in all.chunk_by(|a, b| a[0] == b[0]) {
            let (l, [start, end, _]) = (&mut self.g.link, set[0]);
            if !self.g.lazy {
                l.fail(format!("undefined symbol \"{}\"", lossy(l.name(start))));
            } else if let Some(it) = set.iter().find(|it| l.syms[it[2]].fl & G_DEFINED != 0) {
                l.refuse_section_to(it[2]);
            }
            l.expect_bound(start);
            l.expect_bound(end);
            self.check_linking()?;
        }
        if all.is_empty() || self.g.optimizes_ahead() {
            self.g.link.sets.to_gather = all;
            return Ok(());
        }
        let mut roots = self.called_from_outside();
        roots.extend(self.g.link.wanted.all());
        let used = self.leave_to_optimizer_what_names_missing_symbols(&roots)?;
        for it in &mut all {
            it[2] *= used.contains(&self.g.link.syms[it[2]].body) as u32;
        }
        self.place_between_bounds(&all, &mut |tu, g| {
            tu.compile_if_skipped(g)?;
            let l = &mut tu.g.link;
            if l.syms[g].fl & G_DEFINED != 0 {
                l.publish(g, l.syms[g].addr);
            } else {
                let size = (1 << 16) + tu.g.bodies[l.syms[g].body].bytes as u64 * 32;
                let room = l.bump(CODE, size, l.syms[g].align.max(64) as u64);
                l.sets.room_left.insert(g, (room, size));
            }
            tu.check_linking()
        })
    }
    pub(crate) fn place_between_bounds(
        &mut self,
        all: &[[u32; 3]],
        place: &mut dyn FnMut(&mut Tu, u32) -> Res,
    ) -> Res {
        self.g.link.sets.gathers_code = true;
        for set in all.chunk_by(|a, b| a[0] == b[0]) {
            let (l, [start, end, _]) = (&mut self.g.link, set[0]);
            let functions = set.iter().map(|it| it[2]).filter(|&it| it != 0);
            let align = functions
                .clone()
                .fold(64, |all, it| l.syms[it].align.max(all));
            let at = l.bump(CODE, 0, align as u64);
            l.place_expected_bound(start, at);
            if l.runs_here() {
                functions.clone().for_each(|it| l.stub_among_code(it));
            }
            for g in functions {
                self.g.link.note_use(0, g);
                place(self, g)?;
            }
            let l = &mut self.g.link;
            let at = l.bump(CODE, 1, 1);
            l.place_expected_bound(end, at);
        }
        self.g.link.sets.gathers_code = false;
        Ok(())
    }
    pub(crate) fn compile_if_skipped(&mut self, g: u32) -> Res {
        let s = self.g.link.syms[g];
        let b = self.g.bodies[s.body];
        if s.body != 0 && s.fl & G_DEFINED == 0 && b.state & B_WAITS == 0 {
            self.turn_into(b.tu);
            self.compile_late(g)?;
        }
        Ok(())
    }
    fn compile_for_call(&mut self, g: u32) -> Res {
        self.compile_if_skipped(g)?;
        let state = &mut self.g.bodies[self.g.link.syms[g].body].state;
        if *state & B_WAITS != 0 {
            *state &= !B_WAITS;
            if self.g.lazy && self.has_address_of_what_is_missing() {
                self.compile_what_has_asm_from_macros(|it| &mut it.to_check)?;
            }
            let missing = self.optimize_ahead_of_first_call(g)?;
            let result = self.compile_if_skipped(g);
            if let (Err(Failed), Some(it)) = (&result, missing) {
                self.g.link.origin_of_error = 0;
                self.g.link.fail_for_want_of(it);
                self.check_linking()?;
            }
            result?;
        }
        Ok(())
    }
    /// Makes the slot of a function lead to its code.
    pub(crate) fn settle(&mut self, g: u32) -> Res<u64> {
        if g & IS_MISSING != 0 {
            self.g.link.fail_for_want_of(g & !IS_MISSING);
            self.check_linking()?;
        }
        let to = self.g.link.aliased(g);
        self.compile_for_call(to)?;
        if self.g.lazy && self.g.link.is_missing(to) {
            self.compile_what_has_asm_from_macros(|it| &mut it.to_check)?;
            if self.g.link.is_missing(to) {
                self.compile_what_has_asm_from_macros(|it| &mut it.stay_uncalled)?;
            }
        }
        let l = &mut self.g.link;
        if l.syms[to].addr == 0 {
            l.import(to);
        }
        self.finish_linking()?;
        let to = self.g.link.aliased(to);
        self.compile_for_call(to)?;
        self.finish_linking()?;
        let a = self.g.link.syms[to].addr;
        self.g.link.publish(g, a);
        Ok(a)
    }
    pub(crate) fn compile_what_is_used(&mut self) -> Res {
        if self.g.optimizes_ahead() {
            return self.optimize_what_is_used();
        }
        self.finish_linking()?;
        while let Some(g) = self.g.link.next_on_way_to_what_is_missing() {
            self.g.link.stub(g);
            self.settle(g)?;
        }
        let mut i = 0;
        while i < self.g.link.stubbed.n() {
            let g = self.g.link.stubbed[i];
            let s = &self.g.link.syms[g];
            if s.fl & G_DEFINED != 0
                && (s.alias, self.g.bodies[s.body].state & B_WAITS) == (0, 0)
                && s.addr != 0
            {
                self.g.link.publish(g, s.addr);
            } else {
                self.settle(g)?;
            }
            i += 1;
        }
        Ok(())
    }
    /// Ahead of all that depends on what they define.
    pub(crate) fn take_members_for_what_is_used(
        &mut self,
        mut all: Vec<u32>,
        is_read: &mut BTreeSet<u32>,
    ) -> Res {
        if !self.g.link.objects.has_members_to_take() {
            return Ok(());
        }
        let l = &mut self.g.link;
        all.extend(l.provisional.iter().map(|it| it.stand_in));
        let [mut wanted, mut stubbed, mut pending] = [0; 3];
        loop {
            let l = &mut self.g.link;
            let news = |seen: &mut u32, n| core::mem::replace(seen, n)..n;
            all.extend(news(&mut wanted, l.wanted.n()).map(|i| l.wanted[i]));
            all.extend(news(&mut stubbed, l.stubbed.n()).map(|i| l.stubbed[i]));
            all.extend(news(&mut pending, l.pending.n()).map(|i| l.pending[i][1]));
            let Some(g) = all.pop() else {
                break;
            };
            let g = l.aliased(g);
            l.syms[g].is_used = true;
            let (s, b) = (l.syms[g], self.g.bodies[l.syms[g].body]);
            if !l.defines(g) {
                let in_reserve = l.inline_definitions.iter().filter(|it| it.of == g);
                all.extend(in_reserve.map(|it| it.copy));
            } else if s.body == 0 || s.fl & G_DEFINED != 0 || !is_read.insert(s.body) {
            } else if self.unit(b.tu).syms[b.sym].fl & SF_ALWAYS_INLINE != 0 {
                all.extend(self.symbols_mentioned_in(&b)?);
            } else {
                self.check_body(s.body)?;
                all.extend(self.ir.symbols_used());
                let (l, nodes) = (&mut self.g.link, self.ir.nodes.all());
                for (op, most, name) in [
                    (COPY, MOST_COPIED_IN_PLACE, b"memcpy"),
                    (ZERO, MOST_FILLED_IN_PLACE, b"memset"),
                ] {
                    if nodes.iter().any(|d| d.op == op && d.c > most) {
                        all.push(l.global(name, true));
                    }
                }
            }
        }
        self.g.link.take_members_in_order();
        let called_unasked = self.library();
        self.g.link.objects.left_to_host.extend(called_unasked);
        self.check_linking()
    }
    /// And those that lead there, among all that is reached from these functions and from variables. Returns the bodies reached.
    pub(crate) fn leave_to_optimizer_what_names_missing_symbols(
        &mut self,
        roots: &[u32],
    ) -> Res<BTreeSet<u32>> {
        let (mut all, mut i) = (roots.to_vec(), 0);
        let (mut is_read, mut callers, mut left) = (BTreeSet::new(), Vec::new(), Vec::new());
        let mut pending = 0;
        let node = |l: &Link, g: u32| match l.aliased(g) {
            g if l.syms[g].fl & G_FUNC == 0 => !g,
            g => l.syms[g].body,
        };
        while let Some(&g) = all.get(i) {
            i += 1;
            let l = &self.g.link;
            all.extend(
                l.pending
                    .slice(pending, l.pending.n())
                    .iter()
                    .map(|it| it[1]),
            );
            pending = l.pending.n();
            let s = l.syms[l.aliased(g)];
            if s.body == 0 || s.fl & G_DEFINED != 0 || !is_read.insert(s.body) {
                continue;
            }
            let flags = self.check_body(s.body)?;
            let can_be_left = flags & FN_NO_TIER == 0;
            if can_be_left && self.lacks_constants(flags) {
                left.push(s.body);
            }
            all.push(g);
            let l = &mut self.g.link;
            for it in self.ir.symbols_used().into_iter().filter(|&it| it != 0) {
                if can_be_left && l.is_missing(it) && !l.may_be_null(it) {
                    left.push(s.body);
                } else if can_be_left {
                    callers.push([node(l, it), s.body]);
                }
                all.push(it);
            }
        }
        let l = &mut self.g.link;
        for [by, of] in l.named_by_variables() {
            if of != 0 && l.is_missing(of) && !l.may_be_null(of) {
                left.push(!by);
            } else {
                callers.push([node(l, of), !by]);
            }
        }
        callers.sort_numbers();
        let (mut variables, mut turn) = (BTreeSet::new(), 0);
        while let Some(&body) = left.get(turn) {
            turn += 1;
            let is_new = if body < self.g.bodies.n() {
                let state = &mut self.g.bodies[body].state;
                let is_new = *state & B_HAS_WAITED == 0;
                *state |= is_new as u8 * (B_WAITS | B_HAS_WAITED);
                is_new
            } else {
                variables.insert(body)
            };
            if is_new {
                self.g.link.give_turn(body, turn as u32);
                let rest = &callers[callers.partition_point(|it| it[0] < body)..];
                left.extend(rest.iter().take_while(|it| it[0] == body).map(|it| it[1]));
            }
        }
        Ok(is_read)
    }
    /// What is missing is left to its first call.
    fn settle_if_found(&mut self, g: u32) -> Res {
        if !self.g.link.is_missing(g) {
            self.g.link.stub(g);
            self.settle(g)?;
        }
        Ok(())
    }
    pub(crate) fn compile_what_is_left(&mut self) -> Res {
        let mut library = self.library().into_iter().filter(|&it| it != 0);
        library.try_for_each(|g| self.settle_if_found(g))?;
        let mut i = 0;
        while i < self.g.link.stubbed.n() {
            self.settle_if_found(self.g.link.stubbed[i])?;
            i += 1;
        }
        self.g.lazy = false;
        Ok(())
    }
    /// False if there is a call through a pointer.
    fn note_functions_in(&self, n: u32, all: &mut Vec<u32>) -> bool {
        let (d, l) = (self.nd(n), &self.g.link);
        let mut is_known = d.op != CALL || d.x & CALL_DIRECT != 0;
        // No code has been made for what leads to the others.
        let has_stub = |g: u32| l.syms[g].stub | l.syms[l.aliased(g)].stub != 0;
        if is_known && matches!(d.op, CALL | GADDR) && has_stub(d.a) {
            all.push(d.a);
        }
        each_child!(d, self.ir.extra, |c| is_known &=
            self.note_functions_in(c, all));
        is_known
    }
    /// False if there is no telling what it calls.
    pub(crate) fn compile_what_handler_calls(&mut self, address: u64) -> Res<bool> {
        let l = &self.g.link;
        let is_there = |g: &&u32| l.base + l.syms[**g].stub as u64 == address;
        let Some(&handler) = l.stubbed.all().iter().find(is_there) else {
            return Ok(address.wrapping_sub(l.base) >= BYTES_OF_PROGRAM as u64);
        };
        let state = self.g.bodies[l.syms[l.aliased(handler)].body].state;
        if state & B_SERVES_HANDLER != 0 {
            return Ok(true);
        }
        let library = self.library().into_iter().filter(|&it| it != 0);
        let (mut all, mut i) = (Vec::from_iter(library.chain([handler])), 0);
        while let Some(&g) = all.get(i) {
            i += 1;
            self.settle_if_found(g)?;
            let l = &self.g.link;
            let body = l.syms[l.aliased(g)].body;
            let state = self.g.bodies[body].state;
            if (body == 0 && l.defines(g)) || state & B_HAS_WAITED != 0 {
                return Ok(false);
            } else if body == 0 || state & B_SERVES_HANDLER != 0 {
                continue;
            }
            self.g.bodies[body].state |= B_SERVES_HANDLER;
            if !self.g.lazy {
                continue;
            }
            if self.check_body(body)? & FN_ASM != 0 {
                return Ok(false);
            }
            let is_known = self.ir.stmts.all().iter().all(|s| match s.op {
                S_NOP | S_LABEL | S_JMP | S_SCOPE => true,
                op => {
                    self.note_functions_in(s.a, &mut all)
                        && (op != S_RET2 || self.note_functions_in(s.b, &mut all))
                }
            });
            if !is_known {
                return Ok(false);
            }
        }
        Ok(true)
    }
}
