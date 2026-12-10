//! An assembler for the language of GNU `as`, with what Apple and LLVM have added to it.
mod arm64;
mod constraint;
mod directive;
mod expr;
mod late;
mod layout;
mod macros;
mod pattern;
mod statement;
mod text;
mod unit;
mod unwind;
mod x64;

use crate::link::hash;
use crate::object::{Binding, Contents, Kind};
use crate::target::{Arch, System, Target};
use crate::util::lossy;
use expr::{Operator, Value};
use text::{Lower, Text, is_in_name, length_of_character, length_of_string};

pub(crate) use pattern::{Bound, Encoder, Manner, OF_OPTIMIZER};
pub(crate) use pattern::{
    HAS_TO_BE_CONSTANT, MEANING, MEANS_EXTRACT, MEANS_FIRST, MEANS_FUNCTION, MEANS_INSERT,
    MEANS_JOIN, MEANS_SPLAT, MEANS_SUM, Patterns, SHIFT_OF_SIZE,
};
pub(crate) use statement::Statement;
pub(crate) use unit::{State, is_assembly};

type Res<T = ()> = Result<T, String>;
/// For `.include` and `.incbin`.
type Reader<'a> = &'a mut dyn FnMut(&[u8]) -> Option<Vec<u8>>;

/// Starts the name of what the compiler fills in. A letter and a number follow.
const GIVEN: u8 = 0xfe;
/// Followed by the index of an operand of the node, and the modifier.
pub(crate) const HOLE: u8 = 0xff;
const MOST_BYTES: usize = 1 << 30;

/// These two bytes can only be meant to be in a string.
fn without_marks(text: Vec<u8>) -> Vec<u8> {
    if [GIVEN, HOLE]
        .iter()
        .all(|&c| bun_highway::index_of_char(&text, c).is_none())
    {
        return text;
    }
    let escaped = text.iter().map(|c| match *c {
        GIVEN => b"\\376",
        HOLE => b"\\377",
        _ => core::slice::from_ref(c),
    });
    escaped.flatten().copied().collect()
}

#[derive(Copy, Clone)]
struct Place {
    section: u32,
    /// How many of those of the section lie ahead.
    gaps: u32,
    /// Without them.
    offset: u32,
}

#[derive(Copy, Clone)]
enum Meaning {
    Unknown,
    Label(Place),
    Equal(Value),
    Computed(Operator, Value, Value),
    Common { size: u64, align: u32 },
}

struct Symbol {
    name: [u32; 2],
    meaning: Meaning,
    binding: Binding,
}

/// Something whose size depends on where labels come to lie.
struct Gap {
    offset: u32,
    size: u32,
    /// Of all up to and including this one.
    total: u64,
    filling: Filling,
    origin: u32,
}

#[derive(Copy, Clone)]
enum Filling {
    Alignment { to: u32, most: u32, with: Pattern },
    Jump { condition: Option<u8>, to: Value },
    Repeated { count: Value, with: Pattern },
    Leb128 { value: Value, is_signed: bool },
}

#[derive(Copy, Clone)]
enum Pattern {
    NoOperation,
    Number { value: u64, size: u8 },
}

struct Section {
    name: Vec<u8>,
    subsection: i16,
    /// The one with this name that came first.
    first: u32,
    contents: Contents,
    /// `bytes` stays empty.
    holds_zeros: bool,
    group: Vec<u8>,
    bytes: Vec<u8>,
    zeros: u32,
    align: u32,
    gaps: Vec<Gap>,
    /// Within `first`.
    start: u64,
    /// For `ldr x0, =value`: the label, the value and the size.
    literals: Vec<(u32, Value, u8)>,
}

#[derive(Copy, Clone, PartialEq)]
enum Field {
    Bytes(u8),
    /// From the end of the instruction, which has so many bytes around the start of the field.
    Operand32 {
        ahead: u8,
        behind: u8,
    },
    /// Of a `mov`, which an address turns into a `lea`.
    NumberOrAddress,
    Branch32,
    Branch8,
    OfInstruction(Kind),
}

struct Blank {
    at: Place,
    field: Field,
    value: Value,
    origin: u32,
}

struct Condition {
    is_on: bool,
    /// Or nothing of it is to be.
    has_been_on: bool,
}

/// What all assembly in a translation unit shares.
#[derive(Default)]
struct Shared {
    macros: Vec<macros::Macro>,
    expansions: u32,
    alternate_macros: bool,
    numbers: Vec<(Vec<u8>, i64)>,
    x64: x64::State,
    arm64: arm64::State,
}

impl Shared {
    fn is_untouched(&self) -> bool {
        self.macros.is_empty()
            && self.numbers.is_empty()
            && !(self.alternate_macros || self.x64.is_intel || self.arm64.has_aliases())
    }

    fn with_tables_of(mut other: Shared) -> Shared {
        other.x64.is_intel = false;
        other.arm64.forget_aliases();
        Shared {
            x64: other.x64,
            arm64: other.arm64,
            ..Shared::default()
        }
    }
}

#[derive(Copy, Clone, PartialEq)]
enum Within {
    File,
    /// Of C, outside of functions.
    Unit,
    Function,
}

struct Assembler {
    target: Target,
    shared: Shared,
    within: Within,
    /// Of what is being read, or has failed, as the caller counts.
    origin: u32,
    names: Vec<u8>,
    symbols: Vec<Symbol>,
    table: Vec<u32>,
    /// The number, the last label that has it and the next one.
    numbered: Vec<[u32; 3]>,
    declared_local: Vec<u32>,
    sections: Vec<Section>,
    current: u32,
    previous: u32,
    pushed: Vec<[u32; 2]>,
    blanks: Vec<Blank>,
    late: Vec<arm64::Late>,
    conditions: Vec<Condition>,
    collected: Option<macros::Collected>,
    frames: unwind::Frames,
    libraries: Vec<Vec<u8>>,
    versions: Vec<[Vec<u8>; 2]>,
    alternates: Vec<[Vec<u8>; 2]>,
    is_in_comment: bool,
    leaves_macro: bool,
    is_over: bool,
    is_laid_out: bool,
    levels: u32,
    bytes_expanded: usize,
}

impl Assembler {
    fn new(target: Target, within: Within) -> Assembler {
        let mut it = Assembler {
            target,
            shared: Shared::default(),
            within,
            origin: 0,
            names: Vec::new(),
            symbols: Vec::new(),
            table: vec![0; 16],
            numbered: Vec::new(),
            declared_local: Vec::new(),
            sections: Vec::new(),
            current: 0,
            previous: 0,
            pushed: Vec::new(),
            blanks: Vec::new(),
            late: Vec::new(),
            conditions: Vec::new(),
            collected: None,
            frames: unwind::Frames::default(),
            libraries: Vec::new(),
            versions: Vec::new(),
            alternates: Vec::new(),
            is_in_comment: false,
            leaves_macro: false,
            is_over: false,
            is_laid_out: false,
            levels: 0,
            bytes_expanded: 0,
        };
        it.nameless(Meaning::Unknown);
        it.switch_to_usual(b".text");
        it
    }

    // ---- symbols
    fn name_of(&self, symbol: u32) -> &[u8] {
        let [start, end] = self.symbols[symbol as usize].name;
        &self.names[start as usize..end as usize]
    }

    fn nameless(&mut self, meaning: Meaning) -> u32 {
        self.symbols.push(Symbol {
            name: [0; 2],
            meaning,
            binding: Binding::Local,
        });
        self.symbols.len() as u32 - 1
    }

    /// In the table. Holds zero if the name is new.
    fn entry_for(&self, name: &[u8]) -> usize {
        let mask = self.table.len() - 1;
        let mut i = hash(name) as usize & mask;
        while self.table[i] != 0 && self.name_of(self.table[i]) != name {
            i = (i + 1) & mask;
        }
        i
    }

    fn symbol(&mut self, name: &[u8]) -> u32 {
        let entry = self.entry_for(name);
        if self.table[entry] != 0 {
            return self.table[entry];
        }
        let number = self.shared.numbers.iter().find(|it| it.0 == name);
        let number = number.map(|it| Meaning::Equal(Value::of_number(it.1)));
        let symbol = self.nameless(number.unwrap_or(Meaning::Unknown));
        let start = self.names.len() as u32;
        self.names.extend_from_slice(name);
        self.symbols[symbol as usize].name = [start, self.names.len() as u32];
        self.table[entry] = symbol;
        if self.symbols.len() * 2 > self.table.len() {
            let known = core::mem::replace(
                &mut self.table,
                vec![0; self.symbols.len().next_power_of_two() * 4],
            );
            for it in known.into_iter().filter(|&it| it != 0) {
                let entry = self.entry_for(self.name_of(it));
                self.table[entry] = it;
            }
        }
        symbol
    }

    fn is_defined(&mut self, name: &[u8]) -> bool {
        let symbol = self.symbol(name);
        !matches!(self.symbols[symbol as usize].meaning, Meaning::Unknown)
    }

    fn numbered_label(&mut self, number: u32, is_ahead: bool) -> Res<u32> {
        let known = self.numbered.iter().position(|it| it[0] == number);
        let i = known.unwrap_or_else(|| {
            self.numbered.push([number, 0, 0]);
            self.numbered.len() - 1
        });
        if is_ahead && self.numbered[i][2] == 0 {
            self.numbered[i][2] = self.nameless(Meaning::Unknown);
        }
        match self.numbered[i][1 + is_ahead as usize] {
            0 => Err(format!("there is no label {number} so far")),
            label => Ok(label),
        }
    }

    fn label(&mut self, name: &[u8]) -> Res {
        let symbol = match expr::parse_number(name).filter(|_| matches!(name, [b'0'..=b'9', ..])) {
            Some(number) => {
                let label = self.numbered_label(number as u32, true)?;
                let same = self.numbered.iter_mut().filter(|it| it[2] == label);
                same.for_each(|it| (it[1], it[2]) = (label, 0));
                label
            }
            None => self.symbol(name),
        };
        if !matches!(self.symbols[symbol as usize].meaning, Meaning::Unknown) {
            return Err(format!("\"{}\" is defined twice", lossy(name)));
        }
        self.symbols[symbol as usize].meaning = self.here();
        Ok(())
    }

    fn assign(&mut self, name: &[u8], t: &mut Text<'_>) -> Res {
        let value = self.expression(t)?;
        if name == b"." {
            return self.fill_up_to(value, 0);
        }
        let symbol = self.symbol(name);
        match self.symbols[symbol as usize].meaning {
            Meaning::Unknown | Meaning::Equal(_) => {}
            _ => return Err(format!("\"{}\" is defined twice", lossy(name))),
        }
        self.symbols[symbol as usize].meaning = Meaning::Equal(value);
        if let Some(number) = value.known().filter(|_| self.within != Within::File) {
            self.shared.numbers.retain(|it| it.0 != name);
            self.shared.numbers.push((name.to_vec(), number));
        }
        Ok(())
    }

    // ---- output
    fn section(&mut self) -> &mut Section {
        &mut self.sections[self.current as usize]
    }

    fn place(&self) -> Place {
        let it = &self.sections[self.current as usize];
        Place {
            section: self.current,
            gaps: it.gaps.len() as u32,
            offset: it.bytes.len() as u32 + it.zeros,
        }
    }

    fn here(&self) -> Meaning {
        Meaning::Label(self.place())
    }

    fn emit(&mut self, bytes: &[u8]) -> Res {
        let it = self.section();
        if !it.holds_zeros {
            it.bytes.extend_from_slice(bytes);
        } else if bytes.iter().all(|&b| b == 0) {
            it.zeros += bytes.len() as u32;
        } else {
            return Err(format!("\"{}\" holds nothing but zeros", lossy(&it.name)));
        }
        self.check_room(0)
    }

    fn check_room(&self, more: u64) -> Res {
        match more.saturating_add(self.place().offset as u64) > MOST_BYTES as u64 {
            true => Err("the section is too large".into()),
            false => Ok(()),
        }
    }

    /// `ahead` bytes from here.
    fn leave_blank(&mut self, ahead: usize, field: Field, value: Value) {
        let mut at = self.place();
        at.offset += ahead as u32;
        self.blanks.push(Blank {
            at,
            field,
            value,
            origin: self.origin,
        });
    }

    fn emit_value(&mut self, value: Value, size: u8) -> Res {
        let number = value.known().unwrap_or_else(|| {
            self.leave_blank(0, Field::Bytes(size), value);
            0
        });
        self.emit(&number.to_le_bytes()[..size as usize])
    }

    fn leave_gap(&mut self, size: u32, filling: Filling) {
        let (offset, origin) = (self.place().offset, self.origin);
        self.section().gaps.push(Gap {
            offset,
            size,
            total: 0,
            filling,
            origin,
        });
    }

    // ---- input
    fn starts_comment(&self, rest: &[u8], is_first: bool) -> bool {
        match rest {
            [b'/', b'/', ..] => true,
            [b'#', ..] => is_first || self.target.arch == Arch::X64,
            [b';', ..] => self.target.arch == Arch::Arm64 && self.target.system == System::MacOs,
            _ => false,
        }
    }

    /// Whole lines.
    fn read(&mut self, text: &[u8], reader: Reader<'_>) -> Res {
        if self.is_in_comment || bun_highway::memmem(text, b"/*").is_some() {
            let text = self.without_block_comments(text);
            return self.statements(&text, reader);
        }
        self.statements(text, reader)
    }

    fn without_block_comments(&mut self, text: &[u8]) -> Vec<u8> {
        let (mut kept, mut at) = (Vec::with_capacity(text.len()), 0);
        while let rest @ [c, ..] = &text[at..] {
            let n = if self.is_in_comment {
                let end = bun_highway::memmem(rest, b"*/");
                self.is_in_comment = end.is_none();
                at += end.map_or(rest.len(), |it| it + 2);
                continue;
            } else if rest.starts_with(b"/*") {
                self.is_in_comment = true;
                kept.push(b' ');
                at += 2;
                continue;
            } else if *c == b'"' {
                length_of_string(rest)
            } else if self.starts_comment(rest, false) {
                bun_highway::index_of_char(rest, b'\n').unwrap_or(rest.len())
            } else {
                1
            };
            kept.extend_from_slice(&rest[..n]);
            at += n;
        }
        kept
    }

    fn statements(&mut self, text: &[u8], reader: Reader<'_>) -> Res {
        let separates_with_percent = self.starts_comment(b";", false);
        let mut rest = text.trim_ascii_start();
        while !rest.is_empty() && !self.leaves_macro && !self.is_over {
            let (mut end, mut skipped) = (0, 1);
            while let Some(&c) = rest.get(end) {
                match c {
                    b'\n' => break,
                    b'/' | b'#' | b';' if self.starts_comment(&rest[end..], end == 0) => {
                        let comment = &rest[end..];
                        skipped =
                            bun_highway::index_of_char(comment, b'\n').unwrap_or(comment.len());
                        break;
                    }
                    b';' => break,
                    b'%' if separates_with_percent && rest.get(end + 1) == Some(&b'%') => {
                        skipped = 2;
                        break;
                    }
                    b'"' => end += length_of_string(&rest[end..]),
                    b'\'' => end += length_of_character(&rest[end..]),
                    _ => end += 1,
                }
            }
            let statement = rest[..end].trim_ascii_end();
            if !statement.is_empty() {
                self.statement(statement, reader)
                    .map_err(|it| match it.ends_with('`') {
                        true => it,
                        false => format!("{it} in `{}`", lossy(statement)),
                    })?;
            }
            rest = rest
                .get(end + skipped..)
                .unwrap_or_default()
                .trim_ascii_start();
        }
        Ok(())
    }

    fn is_on(&self) -> bool {
        self.conditions.last().is_none_or(|it| it.is_on)
    }

    fn statement(&mut self, statement: &[u8], reader: Reader<'_>) -> Res {
        if self.collected.is_some() {
            return self.collect(statement, reader);
        }
        let mut t = Text(statement);
        let name = loop {
            let Ok(name) = t.name() else {
                break &[][..];
            };
            if !t.eat(b':') {
                break name;
            }
            let is_global = t.at(0) == b':';
            t.take(is_global as usize);
            if self.is_on() {
                self.label(name)?;
                if is_global {
                    let symbol = self.symbol(name);
                    self.symbols[symbol as usize].binding = Binding::Global;
                }
            }
        };
        let lower = Lower::new(name);
        if !self.is_on() {
            return self.conditional(&lower, &mut t).map(drop);
        }
        if t.peek() == b'=' && !name.is_empty() {
            t.take_while(|c| c == b'=');
            self.assign(name, &mut t)?;
        } else if let Some(it) = self.macro_named(name) {
            return self.expand(it, t, reader);
        } else if name.starts_with(b".") {
            self.directive(&lower, &mut t, reader)?;
        } else if !(name.is_empty() && t.is_over()) {
            match self.target.arch {
                Arch::X64 => self.x64_instruction(&lower, &mut t)?,
                Arch::Arm64 => self.arm64_instruction(name, &mut t)?,
            }
        }
        match t.is_over() {
            true => Ok(()),
            false => Err(format!("unexpected \"{}\"", lossy(t.0))),
        }
    }
}

/// Of a table of instructions, the lines that start with `=` above the entries for a name, and what follows the name.
fn entries_of(
    table: &'static [u8],
    name: &[u8],
) -> impl Iterator<Item = [&'static [u8]; 2]> + use<> {
    let (key, mut from) = ([b" ", name, b":"].concat(), 0);
    core::iter::from_fn(move || {
        let at = from + bun_highway::memmem(&table[from..], &key)?;
        from = at + key.len();
        let head = &table[bun_highway::last_index_of_char(&table[..at], b'=')? + 1..];
        let head = &head[..bun_highway::index_of_char(head, b'\n')?];
        let entry = Text(&table[from..]).take_while(|c| !c.is_ascii_whitespace());
        Some([head, entry])
    })
}

/// What has been read from a table of instructions, by name.
struct Forms<T> {
    names: Vec<u8>,
    /// Where the name starts and ends, and the forms.
    table: Vec<[u32; 4]>,
    count: usize,
    all: Vec<T>,
}

impl<T> Default for Forms<T> {
    fn default() -> Self {
        Forms {
            names: Vec::new(),
            table: Vec::new(),
            count: 0,
            all: Vec::new(),
        }
    }
}

impl<T> Forms<T> {
    fn entry_for(&self, name: &[u8]) -> usize {
        let mask = self.table.len() - 1;
        let mut i = hash(name) as usize & mask;
        loop {
            let [start, end, ..] = self.table[i];
            if end == 0 || self.names[start as usize..end as usize] == *name {
                return i;
            }
            i = (i + 1) & mask;
        }
    }

    fn named(&mut self, name: &[u8], read: fn(&[u8], &mut Vec<T>)) -> core::ops::Range<usize> {
        if self.count * 2 >= self.table.len() {
            let larger = vec![[0; 4]; (self.table.len() * 4).max(32)];
            for it in core::mem::replace(&mut self.table, larger) {
                if it[1] != 0 {
                    let entry = self.entry_for(&self.names[it[0] as usize..it[1] as usize]);
                    self.table[entry] = it;
                }
            }
        }
        let entry = self.entry_for(name);
        if self.table[entry][1] == 0 && name.iter().all(|&c| is_in_name(c)) && !name.is_empty() {
            let (start, first) = (self.names.len(), self.all.len());
            self.names.extend_from_slice(name);
            read(name, &mut self.all);
            self.table[entry] =
                [start, self.names.len(), first, self.all.len()].map(|it| it as u32);
            self.count += 1;
        }
        self.table[entry][2] as usize..self.table[entry][3] as usize
    }
}
