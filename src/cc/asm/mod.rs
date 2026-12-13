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
use crate::object::{Binding, Contents, Kind, is_unique};
use crate::target::{Arch, System, Target};
use crate::util::lossy;
use expr::{Operator, Value};
use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;
use text::{Lower, Text, is_in_name, length_of_character, length_of_string};

pub(crate) use pattern::{Bound, Encoder, Manner, OF_OPTIMIZER};
pub(crate) use pattern::{
    HAS_TO_BE_CONSTANT, MEANING, MEANS_EXTRACT, MEANS_FIRST, MEANS_FUNCTION, MEANS_INSERT,
    MEANS_JOIN, MEANS_SPLAT, MEANS_SUM, Patterns, SHIFT_OF_SIZE, widest_of,
};
pub(crate) use statement::Statement;
pub(crate) use unit::{State, is_assembly};
pub(crate) use x64::encodings_of;

type Res<T = ()> = Result<T, String>;
/// For `.include` and `.incbin`.
type Reader<'a> = &'a mut dyn FnMut(&[u8]) -> Option<Vec<u8>>;

/// Starts the name of what the compiler fills in. A letter and a number follow.
const GIVEN: u8 = 0xfe;
/// Followed by the index of an operand of the node, and the modifier.
pub(crate) const HOLE: u8 = 0xff;
const MOST_BYTES: usize = 1 << 30;
/// Starts the name of a group that goes by the first symbol in it.
const ONCE: u8 = b'\n';

/// These two bytes can only be meant to be in a string.
fn without_marks(text: Vec<u8>) -> Vec<u8> {
    if [GIVEN, HOLE]
        .iter()
        .all(|&c| bun_highway::narrow::index_of_char(&text, c).is_none())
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

#[derive(Copy, Clone, PartialEq)]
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
    /// The gaps and the offset of a place at which an instruction for ARM64 may lie.
    suits_code: [u32; 2],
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
        /// How far ahead the byte lies that an address takes if it turns out to be a number, or zero.
        spare: u8,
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

#[derive(PartialEq)]
enum Condition {
    NotYetOn,
    On,
    /// For the rest of it.
    Off,
}

#[derive(Clone, PartialEq)]
enum Known {
    Number(i64),
    /// Of `.eqv`.
    Text(Arc<[u8]>),
    /// At file scope.
    Label(Place),
    Address,
    /// Of one, with the number of the assignment unless it is the first.
    Alias(u32),
}

/// What has been there ahead of a change.
enum Former {
    Macro(Vec<u8>, Option<macros::Macro>),
    Name(Vec<u8>, Option<Known>),
    RegisterOfX64(Vec<u8>, Option<x64::Register>),
    RegisterOfArm64(Vec<u8>, Option<Vec<u8>>),
    Manners(Manners),
}

/// The number of expansions, and the syntax.
type Manners = (u32, bool, x64::Syntax);

/// Returns the former value.
fn put<T>(all: &mut BTreeMap<Vec<u8>, T>, name: &[u8], value: Option<T>) -> Option<T> {
    match value {
        Some(value) => all.insert(name.to_vec(), value),
        None => all.remove(name),
    }
}

/// What all assembly in a translation unit shares.
#[derive(Default)]
struct Shared {
    macros: BTreeMap<Vec<u8>, macros::Macro>,
    names: BTreeMap<Vec<u8>, Known>,
    expansions: u32,
    alternate_macros: bool,
    /// How often a statement has depended on those ahead of it.
    dealings: u32,
    labels: u32,
    aliases: u32,
    asked_for_in_vain: Vec<Vec<u8>>,
    /// By `.globl` ahead of a definition.
    global: BTreeSet<Vec<u8>>,
    /// Of the statements in the functions that are being read.
    formers: Vec<Former>,
    x64: x64::State,
    arm64: arm64::State,
}

impl Shared {
    fn is_untouched(&self) -> bool {
        self.dealings == 0 && self.formers.is_empty() && self.manners() == Manners::default()
    }

    /// Whether a statement has changed more than what does no harm to change again, or not to.
    fn has_changed_much(&self, from: usize) -> bool {
        self.alternate_macros
            || self.x64.is_intel()
            || self.formers[from..].iter().any(|it| match it {
                Former::Macro(name, it) => it.is_some() || self.macros.contains_key(name),
                Former::Name(name, _) => {
                    matches!(self.names.get(name), Some(Known::Text(_) | Known::Alias(_)))
                }
                Former::RegisterOfX64(name, it) => it.as_ref() != self.x64.aliases.get(name),
                Former::RegisterOfArm64(name, it) => it.as_ref() != self.arm64.aliases.get(name),
                Former::Manners(_) => false,
            })
    }

    fn manners(&self) -> Manners {
        (self.expansions, self.alternate_macros, self.x64.syntax)
    }

    fn take_back(&mut self, from: usize) {
        while self.formers.len() > from
            && let Some(it) = self.formers.pop()
        {
            match it {
                Former::Macro(name, it) => drop(put(&mut self.macros, &name, it)),
                Former::Name(name, it) => drop(put(&mut self.names, &name, it)),
                Former::RegisterOfX64(name, it) => _ = put(&mut self.x64.aliases, &name, it),
                Former::RegisterOfArm64(name, it) => drop(put(&mut self.arm64.aliases, &name, it)),
                Former::Manners(it) => {
                    (self.expansions, self.alternate_macros, self.x64.syntax) = it;
                }
            }
        }
    }

    fn has_usual_syntax(&self) -> bool {
        !(self.alternate_macros || self.x64.is_unusual() || !self.arm64.aliases.is_empty())
    }

    fn with_tables_of(mut other: Shared) -> Shared {
        other.x64.make_usual();
        other.arm64.aliases.clear();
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
    /// Of `.eqv`, which means it anew each time.
    texts: BTreeMap<u32, Arc<[u8]>>,
    texts_in_use: u32,
    /// By symbol, as in `Known::Alias`.
    assignments: BTreeMap<u32, u32>,
    #[cfg_attr(mordant, allow(field_valid_only_when))]
    // `Within` is also told without an assembler.
    remembered: BTreeSet<(u8, Vec<u8>)>,
    end_of_data: Option<Place>,
    /// By name and group.
    sections_named: BTreeMap<Vec<u8>, Vec<u32>>,
    first_in_group: BTreeMap<Vec<u8>, u32>,
    reads_operands_of_intel: bool,
    /// What `.weakref` refers to, and the symbol of that name.
    weak_references: Vec<[u32; 2]>,
    /// The section that `.struct` has begun, and the number at which it starts.
    absolute: Option<(u32, i64)>,
    /// Where those without an instruction end, and how many there are.
    prefixes: ([u32; 3], u8),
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
    ahead_of_comment: Vec<u8>,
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
            texts: BTreeMap::new(),
            texts_in_use: 0,
            assignments: BTreeMap::new(),
            remembered: BTreeSet::new(),
            end_of_data: None,
            sections_named: BTreeMap::new(),
            first_in_group: BTreeMap::new(),
            reads_operands_of_intel: false,
            weak_references: Vec::new(),
            absolute: None,
            prefixes: ([0; 3], 0),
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
            ahead_of_comment: Vec::new(),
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
        let symbol = self.nameless(Meaning::Unknown);
        let number = match self.shared.names.get(name) {
            Some(&Known::Number(number)) => Some(number),
            Some(Known::Text(text)) => self.texts.insert(symbol, Arc::clone(text)).and(None),
            Some(&Known::Alias(it)) => self.assignments.insert(symbol, it).and(None),
            _ => None,
        };
        if let Some(number) = number {
            self.symbols[symbol as usize].meaning = Meaning::Equal(Value::of_number(number));
        }
        self.shared.dealings += (number.is_some()
            || self.texts.contains_key(&symbol)
            || self.assignments.contains_key(&symbol)) as u32;
        if self.shared.global.contains(name) {
            self.symbols[symbol as usize].binding = Binding::Global;
        }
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
        self.shared.dealings += 1;
        let is_defined = !matches!(self.symbols[symbol as usize].meaning, Meaning::Unknown)
            || self.shared.names.contains_key(name);
        if !is_defined && self.within == Within::Function {
            self.shared.asked_for_in_vain.push(name.to_vec());
        }
        is_defined
    }

    fn remember(&mut self, former: Former) {
        let (kind, name) = match &former {
            Former::Macro(name, _) => (0, name),
            Former::Name(name, _) => (1, name),
            Former::RegisterOfX64(name, _) | Former::RegisterOfArm64(name, _) => (2, name),
            Former::Manners(_) => return,
        };
        if self.within == Within::Function && self.remembered.insert((kind, name.clone())) {
            self.shared.formers.push(former);
        }
    }

    fn share(&mut self, name: &[u8], known: Known) {
        if self.within != Within::File && self.shared.names.get(name) != Some(&known) {
            let former = put(&mut self.shared.names, name, Some(known));
            self.remember(Former::Name(name.to_vec(), former));
        }
    }

    /// What has used the name so far keeps its meaning.
    fn symbol_to_define(&mut self, name: &[u8]) -> Res<u32> {
        let (dealings, old) = (self.shared.dealings, self.symbol(name));
        self.shared.dealings = dealings;
        self.texts.remove(&old);
        let is_alias = self.assignments.contains_key(&old);
        match self.symbols[old as usize].meaning {
            Meaning::Unknown if !is_alias => return Ok(old),
            Meaning::Unknown | Meaning::Equal(_) => {}
            _ => return Err(format!("\"{}\" is defined twice", lossy(name))),
        }
        let (entry, new) = (self.entry_for(name), self.nameless(Meaning::Unknown));
        let it = &mut self.symbols[old as usize];
        let (name, binding) = (it.name, it.binding);
        it.name = if is_alias { name } else { [0; 2] };
        it.binding = Binding::Local;
        let it = &mut self.symbols[new as usize];
        (it.name, it.binding, self.table[entry]) = (name, binding, new);
        Ok(new)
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
            None => {
                let symbol = self.symbol_to_define(name)?;
                self.shared.labels += 1;
                if self.section().group.first() == Some(&ONCE) && !self.is_private(name) {
                    let group = self.section().group.clone();
                    self.first_in_group.entry(group).or_insert(symbol);
                }
                match self.here() {
                    _ if is_unique(name) => {}
                    Meaning::Equal(it) => self.share(name, Known::Number(it.number)),
                    Meaning::Label(at) if self.within == Within::Unit => {
                        self.share(name, Known::Label(at))
                    }
                    _ => self.share(name, Known::Address),
                }
                symbol
            }
        };
        self.symbols[symbol as usize].meaning = self.here();
        self.prefixes.1 *= (self.section().bytes.last() == Some(&0xf0)) as u8;
        Ok(())
    }

    fn assign(&mut self, name: &[u8], t: &mut Text<'_>) -> Res {
        if self.target.arch == Arch::X64 && self.name_register(name, t)? {
            return Ok(());
        }
        let value = self.expression(t)?;
        if name == b"." {
            return self.fill_up_to(value, 0);
        }
        let symbol = self.symbol_to_define(name)?;
        self.symbols[symbol as usize].meaning = Meaning::Equal(value);
        if let Some(number) = value.known() {
            self.share(name, Known::Number(number));
        } else if self.within == Within::Function {
            let is_first = !self.shared.names.contains_key(name);
            self.shared.aliases += 1;
            let number = if is_first { 0 } else { self.shared.aliases };
            self.assignments.insert(symbol, number);
            self.share(name, Known::Alias(number));
        } else {
            self.share(name, Known::Alias(0));
        }
        Ok(())
    }

    fn assign_text(&mut self, name: &[u8], t: &mut Text<'_>) -> Res {
        let text = t.0;
        self.assign(name, t)?;
        let symbol = self.symbol(name);
        self.texts.insert(symbol, text.into());
        self.share(name, Known::Text(text.into()));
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
        let at = self.place();
        match self.absolute {
            Some((section, start)) if section == at.section && at.gaps == 0 => {
                Meaning::Equal(Value::of_number(start.wrapping_add(at.offset as i64)))
            }
            _ => Meaning::Label(at),
        }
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
    /// `ahead` is what there is of the statement so far.
    fn starts_comment(&self, rest: &[u8], ahead: &[u8]) -> bool {
        let is_x64 = self.target.arch == Arch::X64;
        let is_first = || {
            let mut t = Text(ahead);
            while !t.is_over() {
                if t.name().is_err() || !t.eat(b':') {
                    return false;
                }
            }
            true
        };
        match rest {
            [b'/', b'/', ..] => true,
            [b'/', ..] => is_x64 && self.target.is_linux() && is_first(),
            [b'#', ..] => is_x64 || is_first(),
            [b';', ..] => !is_x64 && self.target.system == System::MacOs,
            _ => false,
        }
    }

    /// Whole lines.
    fn read(&mut self, text: &[u8], reader: Reader<'_>) -> Res {
        if self.is_in_comment || bun_highway::narrow::memmem(text, b"/*").is_some() {
            let mut text = self.without_block_comments(text);
            if self.is_in_comment {
                let end =
                    bun_highway::narrow::last_index_of_char(&text, b'\n').map_or(0, |it| it + 1);
                self.ahead_of_comment = text.split_off(end);
            }
            return self.statements(&text, reader);
        }
        self.statements(text, reader)
    }

    /// Around a comment of several lines, which ends a statement for some versions of GNU `as` only.
    fn are_two_statements(&self, ahead: &[u8], behind: &[u8]) -> bool {
        let (mut t, next) = (Text(ahead), Text(behind).peek());
        let first = t.word();
        let is_complete = match t.is_over() {
            true => !matches!(first, [b'j' | b'.', ..] | b"call"),
            false => matches!(ahead.trim_ascii_end(), [.., c] if is_in_name(*c) || *c == b')'),
        };
        self.target.is_linux()
            && self.target.arch == Arch::X64
            && !self.shared.x64.is_intel()
            && is_complete
            && (next.is_ascii_alphabetic() || matches!(next, b'.' | b'_'))
    }

    fn without_block_comments(&mut self, text: &[u8]) -> Vec<u8> {
        let (mut kept, mut at) = (core::mem::take(&mut self.ahead_of_comment), 0);
        let mut start_of_statement = 0;
        while let rest @ [c, ..] = &text[at..] {
            let n = if self.is_in_comment {
                let end = bun_highway::narrow::memmem(rest, b"*/");
                self.is_in_comment = end.is_none();
                let (comment, behind) = rest.split_at(end.map_or(rest.len(), |it| it + 2));
                if end.is_some()
                    && (at == 0 || bun_highway::narrow::index_of_char(comment, b'\n').is_some())
                    && self.are_two_statements(&kept[start_of_statement..], behind)
                {
                    kept.push(b'\n');
                    start_of_statement = kept.len();
                }
                at += comment.len();
                continue;
            } else if rest.starts_with(b"/*") {
                self.is_in_comment = true;
                kept.push(b' ');
                at += 2;
                continue;
            } else if *c == b'"' {
                length_of_string(rest)
            } else if *c == b'\'' {
                length_of_character(rest)
            } else if self.starts_comment(rest, &kept[start_of_statement..]) {
                bun_highway::narrow::index_of_char(rest, b'\n').unwrap_or(rest.len())
            } else {
                1
            };
            kept.extend_from_slice(&rest[..n]);
            if matches!(c, b'\n' | b';') {
                start_of_statement = kept.len();
            }
            at += n;
        }
        kept
    }

    fn statements(&mut self, text: &[u8], reader: Reader<'_>) -> Res {
        let separates_with_percent = self.starts_comment(b";", b"");
        let mut rest = text.trim_ascii_start();
        while !rest.is_empty() && !self.leaves_macro && !self.is_over {
            let (mut end, mut skipped) = (0, 1);
            while let Some(&c) = rest.get(end) {
                match c {
                    b'\n' => break,
                    b'/' | b'#' | b';' if self.starts_comment(&rest[end..], &rest[..end]) => {
                        let comment = &rest[end..];
                        skipped = bun_highway::narrow::index_of_char(comment, b'\n')
                            .unwrap_or(comment.len());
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
        self.conditions.last().is_none_or(|it| *it == Condition::On)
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
            match t.take_while(|c| c == b'=') {
                b"=" => self.assign(name, &mut t)?,
                _ => self.assign_text(name, &mut t)?,
            }
        } else if let Some(it) = self.macro_named(name) {
            return self.expand(&it, t, reader);
        } else if name.starts_with(b".") {
            self.directive(&lower, &mut t, reader)?;
        } else if !(name.is_empty() && t.is_over()) {
            if self.target.system == System::MacOs && self.section().contents == Contents::Constants
            {
                self.section().contents = Contents::Code;
            }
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
        let at = from + bun_highway::narrow::memmem(&table[from..], &key)?;
        from = at + key.len();
        let head = &table[bun_highway::narrow::last_index_of_char(&table[..at], b'=')? + 1..];
        let head = &head[..bun_highway::narrow::index_of_char(head, b'\n')?];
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
