//! Programs as an executable holds them: constants, code, data and room for zeros, one behind the other.
use crate::link::*;
use crate::program::{Diagnostic, Export, Host, Interface, Signature, ValueType};
use crate::relocatable::{Reader, Relocatable, VERSION, Words};
use crate::target::{Arch, System, Target};
use crate::util::{align_up, lossy};
use core::ops::Range;

const MAGIC: &[u8] = b"\0bun c \0";
/// The places of the tables follow.
pub const BYTES_OF_HEADER: usize = 64;
const BYTES_AHEAD_OF_TABLE: usize = (3 + AREAS.len()) * 4;
const MOST_BYTES: u64 = 1 << 31;
const SMALLEST_PAGE: u32 = 4096;

/// Where the parts begin, from the first byte of the constants. Only the zeros may be missing.
#[derive(Copy, Clone, Default)]
pub struct Layout {
    pub code: u32,
    pub data: u32,
    pub zeros: u32,
    pub end: u32,
    /// The first byte may be moved by multiples of that.
    pub alignment: u32,
    /// The lower half of that of the `Placement`.
    pub address: u32,
    /// The start and the end of the `RUNTIME_FUNCTION`s.
    pub functions: [u32; 2],
    programs: u32,
    names: u32,
}

impl Layout {
    /// None unless the code is for this machine.
    pub fn of(header: &[u8]) -> Option<Layout> {
        let mut from = Reader(header.strip_prefix(MAGIC)?);
        if [from.word()?, from.word()?] != [VERSION, hash(Target::HOST.name().as_bytes())] {
            return None;
        }
        let it = Layout {
            code: from.word()?,
            data: from.word()?,
            zeros: from.word()?,
            end: from.word()?,
            alignment: from.word()?,
            address: from.word()?,
            functions: [from.word()?, from.word()?],
            programs: from.word()?,
            names: from.word()?,
        };
        let [first, last] = it.functions;
        let is_sound = [first, last, it.code, it.data, it.zeros, it.end].is_sorted()
            && it.alignment.is_power_of_two();
        is_sound.then_some(it)
    }

    /// To the next address at which the first byte may lie.
    pub fn distance_from(&self, address: usize) -> usize {
        (self.address as usize).wrapping_sub(address) % self.alignment as usize
    }
}

pub struct Placement<'a> {
    /// Of the first byte. On Windows it counts from the start of the module.
    pub address: u64,
    /// The largest size of pages.
    pub page: u32,
    /// What ends with the `RUNTIME_FUNCTION`s that the module has so far.
    pub functions_ahead: &'a [u8],
}

pub struct Symbol<'a> {
    pub at: u32,
    pub size: u32,
    pub name: &'a [u8],
}

pub struct Segments<'a> {
    /// As far as `zeros`.
    pub bytes: Vec<u8>,
    pub layout: Layout,
    pub symbols: Vec<Symbol<'a>>,
}

struct Program<'a> {
    from: Relocatable<'a>,
    addresses: Vec<(u32, Words<'a>)>,
    /// By area: whether something is to be written to it when the program starts, and how far it cannot be left out.
    is_bound: [bool; AREAS.len()],
    used: [u32; AREAS.len()],
    /// By how much the areas move.
    by: [i64; ORIGIN + 1],
    table: u64,
    fixed: Range<u64>,
}

struct Import<'a> {
    at: u32,
    may_be_null: bool,
    name: &'a [u8],
}

fn imports<'a>(from: &mut Reader<'a>) -> Option<(Vec<&'a [u8]>, Vec<Import<'a>>)> {
    let libraries = (0..from.word()?).map(|_| from.bytes());
    let libraries = libraries.collect::<Option<_>>()?;
    let imports = (0..from.word()?).map(|_| {
        Some(Import {
            at: from.word()?,
            may_be_null: from.word()? != 0,
            name: from.bytes()?,
        })
    });
    Some((libraries, imports.collect::<Option<_>>()?))
}

const WAYS_TO_DEPEND: [Depends; 7] = {
    use Depends::*;
    [
        Distance32, Distance64, Page21, Add32, Add64, Subtract32, Subtract64,
    ]
};

fn bytes_of(how: Depends) -> u32 {
    match how {
        Depends::Distance64 | Depends::Add64 | Depends::Subtract64 => 8,
        _ => 4,
    }
}

impl<'a> Program<'a> {
    fn read(bytes: &'a [u8]) -> Option<Program<'a>> {
        let from = Relocatable::read(bytes)?;
        let mut table = Reader(from.table);
        let addresses = table.groups()?;
        let (mut is_bound, mut used) = (
            [false; AREAS.len()],
            from.areas.map(|it| it.bytes.len() as u32),
        );
        let mut keep = |at: u32, size: u32| {
            let area = from.area_with(at, size)?;
            used[area] = used[area].max(at - AREAS[area] + size);
            Some(area)
        };
        for &(tag, places) in &from.dependent {
            let size = bytes_of(*WAYS_TO_DEPEND.get(tag as usize & 0xff)?);
            places.all().try_for_each(|at| keep(at, size).map(drop))?;
        }
        for at in addresses.iter().flat_map(|it| it.1.all()) {
            is_bound[keep(at, 8)?] = true;
        }
        for it in imports(&mut table)?.1 {
            is_bound[from.area_with(it.at, 8)?] = true;
        }
        (!is_bound[STUBS] && !is_bound[CODE]).then_some(Program {
            from,
            addresses,
            is_bound,
            used,
            by: [0; ORIGIN + 1],
            table: 0,
            fixed: 0..0,
        })
    }

    fn moved(&self, at: u32) -> Option<i64> {
        Some(at as i64 + self.by[area_near(at as i64)?])
    }

    fn adjust(&self, out: &mut [u8], how: Depends, area: usize, at: u32) -> Option<()> {
        let (by, there) = (*self.by.get(area)?, area_of(at));
        let (closer, offset) = (by - self.by[there], by - self.by[ORIGIN]);
        let place = &mut out[(at as i64 + self.by[there]) as usize..];
        let change = match how {
            Depends::Distance32 | Depends::Distance64 | Depends::Page21 => closer,
            Depends::Add32 | Depends::Add64 => offset,
            Depends::Subtract32 | Depends::Subtract64 => -offset,
        };
        if bytes_of(how) == 8 {
            let word = place.first_chunk_mut()?;
            *word = i64::from_le_bytes(*word).wrapping_add(change).to_le_bytes();
            return Some(());
        }
        let word = place.first_chunk_mut()?;
        let old = u32::from_le_bytes(*word);
        let new = match how {
            Depends::Distance32 => i32::try_from(old as i32 as i64 + change).ok()? as u32,
            Depends::Page21 => {
                let pages =
                    (old >> 29 & 3 | old >> 3 & 0x1f_fffc).wrapping_add((change >> 12) as u32);
                old & 0x9f00_001f | (pages & 3) << 29 | (pages >> 2 & 0x7_ffff) << 5
            }
            _ => old.wrapping_add(change as u32),
        };
        *word = new.to_le_bytes();
        Some(())
    }

    fn write(&self, out: &mut [u8]) -> Option<()> {
        for (area, it) in self.from.areas.iter().enumerate() {
            if !it.bytes.is_empty() {
                let at = (AREAS[area] as i64 + self.by[area]) as usize;
                out[at..][..it.bytes.len()].copy_from_slice(it.bytes);
            }
        }
        for &(tag, places) in &self.from.dependent {
            let (how, area) = (WAYS_TO_DEPEND[tag as usize & 0xff], tag as usize >> 8);
            (places.all()).try_for_each(|at| self.adjust(out, how, area, at))?;
        }
        for &(area, places) in &self.addresses {
            let by = *self.by.get(area as usize)?;
            for at in places.all() {
                let word = out[(at as i64 + self.by[area_of(at)]) as usize..].first_chunk_mut()?;
                *word = i64::from_le_bytes(*word).wrapping_add(by).to_le_bytes();
            }
        }
        let ahead = [
            self.fixed.start,
            self.fixed.end,
            self.from.table.len() as u64,
        ];
        let ahead = ahead.map(|it| it as u32).into_iter();
        let end = write_words(
            out,
            self.table,
            ahead.chain(self.by[..ORIGIN].iter().map(|&by| by as u32)),
        );
        out[end..][..self.from.table.len()].copy_from_slice(self.from.table);
        Some(())
    }

    fn functions(&self) -> Option<Vec<u32>> {
        let is_packed = |i: usize, word: u32| {
            self.from.target.arch == Arch::Arm64 && i % 2 == 1 && word & 3 != 0
        };
        let words = self.from.functions.all().enumerate();
        words
            .map(|(i, word)| match is_packed(i, word) {
                true => Some(word),
                false => Some((self.moved(word)? - self.by[ORIGIN]) as u32),
            })
            .collect()
    }
}

/// Returns the end.
fn write_words(out: &mut [u8], at: u64, words: impl Iterator<Item = u32>) -> usize {
    let mut at = at as usize;
    for word in words {
        out[at..at + 4].copy_from_slice(&word.to_le_bytes());
        at += 4;
    }
    at
}

struct Cursor {
    at: u64,
    address: u64,
    alignment: u32,
}

impl Cursor {
    fn take(&mut self, size: usize) -> u64 {
        let at = align_up(self.at, 4);
        self.at = at + size as u64;
        at
    }

    fn turn(&mut self, page: u32) -> u64 {
        self.at = align_up(self.at, page as u64);
        self.at
    }

    fn place(&mut self, program: &mut Program<'_>, area: usize) {
        let it = program.from.areas[area];
        // An instruction has the place within the page.
        let alignment = match program.from.target.arch {
            Arch::X64 => it.alignment,
            Arch::Arm64 => it.alignment.max(SMALLEST_PAGE),
        };
        let left = (AREAS[area] as u64).wrapping_sub(self.address + self.at);
        let at = self.at + left % alignment as u64;
        program.by[area] = at as i64 - AREAS[area] as i64;
        if it.size != 0 {
            self.at = at + it.size as u64;
            self.alignment = self.alignment.max(alignment);
        }
    }
}

pub fn damaged() -> Diagnostic {
    let message = "the compiled C code is damaged, or for another platform or version of Bun";
    String::from(message).into()
}

pub fn place<'a>(
    relocatables: &[&'a [u8]],
    placement: &Placement<'_>,
) -> Result<Segments<'a>, Diagnostic> {
    let all = relocatables.iter().map(|it| Program::read(it));
    let mut all: Vec<Program<'a>> = all.collect::<Option<_>>().ok_or_else(damaged)?;
    let target = all.first().ok_or_else(damaged)?.from.target;
    if all.iter().any(|it| it.from.target != target) {
        return Err(damaged());
    }
    let &Placement { address, page, .. } = placement;
    let mut cursor = Cursor {
        at: (BYTES_OF_HEADER + all.len() * 4) as u64,
        address,
        alignment: SMALLEST_PAGE,
    };
    for it in &mut all {
        it.table = cursor.take(BYTES_AHEAD_OF_TABLE + it.from.table.len());
        for area in [LITERALS, CONSTANTS] {
            if !it.is_bound[area] {
                cursor.place(it, area);
            }
        }
    }
    let named = all.iter().flat_map(|it| &it.from.symbols);
    let names = cursor.take(4 + named.map(|it| 12 + it.2.len()).sum::<usize>());
    let words_of_functions: usize = all.iter().map(|it| it.from.functions.0.len()).sum();
    let functions = cursor.take(placement.functions_ahead.len() + words_of_functions * 4);
    let functions = functions..cursor.at;
    let code = cursor.turn(page);
    for it in &mut all {
        cursor.place(it, STUBS);
        cursor.place(it, CODE);
    }
    cursor.at = cursor.at.max(code + 1);
    let data = cursor.turn(page);
    for it in &mut all {
        it.fixed.start = cursor.at;
        for area in [LITERALS, CONSTANTS, FIXED, SLOTS] {
            if it.is_bound[area] || matches!(area, FIXED | SLOTS) {
                cursor.place(it, area);
            }
        }
        it.fixed.end = cursor.turn(page);
    }
    for it in &mut all {
        for area in [WORDS, DATA, NESTED] {
            cursor.place(it, area);
        }
    }
    cursor.at = cursor.at.max(data + 1);
    let mut used = cursor.at;
    for is_used in [true, false] {
        for it in all.iter_mut().filter(|it| (it.used[BSS] != 0) == is_used) {
            cursor.place(it, BSS);
            if is_used {
                used = (AREAS[BSS] as i64 + it.by[BSS]) as u64 + it.used[BSS] as u64;
            }
        }
    }
    let (zeros, end) = (align_up(used, page as u64), cursor.turn(page));
    let follows_module = target.system == System::Windows;
    if end + if follows_module { address } else { 0 } >= MOST_BYTES {
        return Err(String::from("the compiled C code is too large").into());
    }

    let mut bytes = vec![0; zeros as usize];
    let ahead = placement.functions_ahead;
    bytes[functions.start as usize..][..ahead.len()].copy_from_slice(ahead);
    let mut next_function = functions.start + ahead.len() as u64;
    let mut symbols = Vec::new();
    for it in &mut all {
        it.by[ORIGIN] = match target.arch {
            _ if follows_module => -(address as i64),
            Arch::X64 => it.table as i64,
            Arch::Arm64 => (it.table - it.table % SMALLEST_PAGE as u64) as i64,
        };
        it.write(&mut bytes).ok_or_else(damaged)?;
        let words = it.functions().ok_or_else(damaged)?;
        next_function = write_words(&mut bytes, next_function, words.into_iter()) as u64;
        symbols.extend(it.from.symbols.iter().map(|&(at, size, name)| Symbol {
            at: (at as i64 + it.by[CODE]) as u32,
            size,
            name,
        }));
    }
    let mut at = write_words(&mut bytes, names, core::iter::once(symbols.len() as u32));
    for it in &symbols {
        let ahead = [it.at, it.size, it.name.len() as u32];
        at = write_words(&mut bytes, at as u64, ahead.into_iter());
        bytes[at..][..it.name.len()].copy_from_slice(it.name);
        at += it.name.len();
    }
    let tables = all.iter().map(|it| it.table as u32);
    write_words(&mut bytes, BYTES_OF_HEADER as u64, tables);
    let layout = Layout {
        code: code as u32,
        data: data as u32,
        zeros: zeros as u32,
        end: end as u32,
        alignment: cursor.alignment,
        address: address as u32,
        functions: [functions.start as u32, functions.end as u32],
        programs: all.len() as u32,
        names: names as u32,
    };
    let header = [
        VERSION,
        hash(target.name().as_bytes()),
        layout.code,
        layout.data,
        layout.zeros,
        layout.end,
        layout.alignment,
        layout.address,
        layout.functions[0],
        layout.functions[1],
        layout.programs,
        layout.names,
        // Tells the file from others.
        hash(&bytes),
    ];
    bytes[..MAGIC.len()].copy_from_slice(MAGIC);
    write_words(&mut bytes, MAGIC.len() as u64, header.into_iter());
    Ok(Segments {
        bytes,
        layout,
        symbols,
    })
}

/// The name of the function whose code lies there.
pub fn function_at(constants: &[u8], at: u32) -> Option<&[u8]> {
    let mut from = Reader(constants.get(Layout::of(constants)?.names as usize..)?);
    let all = (0..from.word()?).map_while(|_| Some((from.word()?, from.word()?, from.bytes()?)));
    let mut found = all.filter(|&(start, size, _)| at.wrapping_sub(start) < size);
    Some(found.next()?.2)
}

/// Segments in the memory in which they run.
pub trait Loaded {
    fn base(&self) -> u64;
    fn constants(&self) -> &[u8];
    /// It lies in the data.
    fn add_to_word(&self, at: u32, value: u64);
    /// Whole pages of the data are not to be written any more.
    fn seal(&self, part: Range<u32>);
}

fn value_type(word: u32) -> ValueType {
    use ValueType::*;
    #[rustfmt::skip]
    const ALL: [ValueType; Other as usize] = [
        Void, Bool, I8, U8, I16, U16, I32, U32, I64, U64, F32, F64, Pointer, String, NapiEnv, NapiValue, NapiCallbackInfo,
    ];
    ALL.get(word as usize).copied().unwrap_or(Other)
}

fn exports(from: &mut Reader<'_>, address: &dyn Fn(u32) -> Option<usize>) -> Option<Interface> {
    let mut functions = || -> Option<Vec<usize>> { from.words()?.all().map(address).collect() };
    let mut interface = Interface {
        constructors: functions()?,
        destructors: functions()?,
        callbacks_for_threads: functions()?,
        exports: Vec::new(),
    };
    for _ in 0..from.word()? {
        interface.exports.push(Export {
            name: from.bytes()?.to_vec(),
            address: address(from.word()?)?,
            entry: match from.word()? {
                0 => None,
                at => Some(address(at)?),
            },
            signature: Signature {
                is_variadic: from.word()? != 0,
                result: value_type(from.word()?),
                parameters: from.words()?.all().map(value_type).collect(),
            },
        });
    }
    Some(interface)
}

pub struct Outline<'a> {
    pub libraries: Vec<&'a [u8]>,
    pub imports: Vec<&'a [u8]>,
    /// Without addresses.
    pub interface: Interface,
}

impl Outline<'_> {
    pub fn of(relocatable: &[u8]) -> Option<Outline<'_>> {
        let mut from = Reader(Relocatable::read(relocatable)?.table);
        from.groups()?;
        let (libraries, imports) = imports(&mut from)?;
        Some(Outline {
            libraries,
            imports: imports.iter().map(|it| it.name).collect(),
            interface: exports(&mut from, &|_| Some(0))?,
        })
    }
}

/// Fills in the addresses, which is done once. Libraries are looked for in `directory` first. Nothing has changed if it fails.
pub fn bind(
    host: &dyn Host,
    memory: &dyn Loaded,
    program: u32,
    directory: &[u8],
) -> Result<Interface, Diagnostic> {
    let mut undefined = None;
    fill(host, memory, program, directory, &mut undefined)
        .ok_or_else(|| undefined.map_or_else(damaged, Diagnostic::from))
}

fn fill(
    host: &dyn Host,
    memory: &dyn Loaded,
    program: u32,
    directory: &[u8],
    undefined: &mut Option<String>,
) -> Option<Interface> {
    let (constants, base) = (memory.constants(), memory.base());
    let layout = Layout::of(constants).filter(|it| program < it.programs)?;
    let table = Reader(constants.get(BYTES_OF_HEADER + program as usize * 4..)?).word()?;
    let mut from = Reader(constants.get(table as usize..)?);
    let (fixed, size) = (from.word()?..from.word()?, from.word()?);
    let (mut by, data) = ([0; AREAS.len()], layout.data..layout.end);
    for it in &mut by {
        *it = from.word()?;
    }
    let moved = |at: u32| area_near(at as i64).map(|_| at.wrapping_add(by[area_of(at)]));
    let word_at = |at: u32| moved(at).filter(|at| data.contains(at) && data.end - at >= 8);
    let mut from = Reader(from.take(size as usize)?);

    let addresses = from.groups()?;
    let addresses = || addresses.iter().flat_map(|it| it.1.all()).map(word_at);
    let (libraries, imports) = imports(&mut from)?;
    let interface = exports(&mut from, &|at| Some(base as usize + moved(at)? as usize))?;
    if fixed.start < data.start || fixed.end > data.end || addresses().any(|it| it.is_none()) {
        return None;
    }
    let mut missing = String::new();
    for library in libraries {
        if !host.link_with(library, &[directory]) {
            missing += &could_not_load(library);
        }
    }
    let mut found = Vec::with_capacity(imports.len());
    for it in imports {
        let address = host.symbol(it.name);
        if address == 0 && !it.may_be_null {
            let (name, kind) = match it.name.strip_prefix(THREAD_LOCAL) {
                Some(name) => (lossy(name), ", which is thread-local"),
                None => (lossy(it.name), ""),
            };
            *undefined = Some(format!("undefined symbol \"{name}\"{kind}{missing}"));
            return None;
        }
        found.push((word_at(it.at)?, address));
    }
    addresses()
        .flatten()
        .for_each(|at| memory.add_to_word(at, base));
    for (at, address) in found {
        memory.add_to_word(at, address);
    }
    if !fixed.is_empty() {
        memory.seal(fixed);
    }
    Some(interface)
}
