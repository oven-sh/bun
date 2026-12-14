//! Instructions whose registers the code generators choose.
use super::constraint::{VECTOR0, name_of_register};
use super::{Assembler, GIVEN, HOLE, Shared, Within};
use crate::features;
use crate::ir::*;
use crate::link::{Link, hash};
use crate::object::{Kind, Pending, Place};
use crate::program::Diagnostic;
use crate::target::{Arch, Target};
use crate::util::{UVec, chunk_mut};
use core::ops::Range;

// In a hole, in place of the number of an operand.
const SCRATCH_VECTOR: u8 = 250;
const SCRATCH_INTEGER: u8 = 251;
const PREFIX_OF_VEX: u8 = 252;
const BEGINS_VEX: u8 = 253;
const ENDS_VEX: u8 = 254;
const OTHERWISE: u8 = 255;
const STANDS_FOR_DISTANCE: u32 = 0x5a3c_1e0f;

/// In the number of a pattern that lies among those of the optimizer.
pub(crate) const OF_OPTIMIZER: u32 = 1 << 30;

pub(crate) const HAS_TO_BE_CONSTANT: &str = "an argument of a builtin function has to be constant";

// Among the effects: what it does with lanes, and the logarithm of their size.
pub(crate) const MEANING: u32 = 7 << 8;
pub(crate) const MEANS_SPLAT: u32 = 1 << 8;
pub(crate) const MEANS_FIRST: u32 = 2 << 8;
pub(crate) const MEANS_EXTRACT: u32 = 3 << 8;
pub(crate) const MEANS_INSERT: u32 = 4 << 8;
pub(crate) const MEANS_JOIN: u32 = 5 << 8;
/// In place of the size: which of `floor`, `ceil`, `trunc`, `rint`, `nearbyint`, `roundeven`, `round`, `fmax`, `fmin` and `fma`.
pub(crate) const MEANS_FUNCTION: u32 = 6 << 8;
pub(crate) const MEANS_SUM: u32 = 7 << 8;
pub(crate) const SHIFT_OF_SIZE: u32 = 12;

/// Where an operand lies.
#[derive(Copy, Clone, Default, PartialEq, Eq)]
pub(crate) struct Bound {
    pub(crate) kind: u8,
    pub(crate) ty: u8,
    /// Or the base.
    pub(crate) register: u8,
    pub(crate) index: u8,
    /// The logarithm, and one more. Zero if there is no index.
    pub(crate) scale: u8,
    pub(crate) value: i64,
}

/// What the code generator tells about itself.
#[derive(Copy, Clone, PartialEq, Eq)]
pub(crate) struct Manner {
    pub(crate) has_vex: bool,
    pub(crate) scratch_vector: u8,
    pub(crate) scratch_integer: u8,
}

struct Encoded {
    pattern: u32,
    manner: Manner,
    first_bound: u32,
    bytes: [u32; 2],
    distances: [u32; 2],
}

#[derive(Default, Clone)]
pub(crate) struct Patterns {
    pub(crate) words: UVec<u32>,
    texts: Vec<u8>,
    /// The hash of what has been asked for, where that lies in `texts`, and the pattern.
    known: Vec<[u32; 4]>,
}

#[derive(Default)]
pub(crate) struct Encoder {
    assembler: Option<Box<Assembler>>,
    filled: Vec<u8>,
    encoded: Vec<Encoded>,
    table: Vec<u32>,
    bound: Vec<Bound>,
    bytes: Vec<u8>,
    distances: Vec<u32>,
}

#[derive(Copy, Clone)]
pub(crate) struct Pattern {
    pub(crate) effects: u32,
    pub(crate) results: u32,
    pub(crate) operands: u32,
    at: u32,
}

pub(crate) fn widest_of(types: impl Iterator<Item = u8>) -> u8 {
    types.filter(|&it| it <= V512).fold(V128, u8::max)
}

impl Patterns {
    pub(crate) fn at(&self, number: u32) -> Pattern {
        let at = number & !OF_OPTIMIZER;
        Pattern {
            effects: self.words[at + 2],
            results: self.words[at + 3] & 0xffff,
            operands: self.words[at + 3] >> 16,
            at,
        }
    }

    /// Results come first.
    pub(crate) fn how(&self, it: Pattern, i: u32) -> u32 {
        self.words[it.at + WORDS_OF_PATTERN + i]
    }

    pub(crate) fn clobbered(&self, it: Pattern) -> u64 {
        self.words[it.at + 4] as u64 | (self.words[it.at + 5] as u64) << 32
    }

    /// The features, by the widest of the operands and the result.
    pub(crate) fn needed_by(&self, number: u32, widest: u8) -> u64 {
        let at = (number & !OF_OPTIMIZER) + 6 + (widest > V128) as u32 * 2;
        let known = self.words[at] as u64 | (self.words[at + 1] as u64) << 32;
        match widest {
            V512 => known | features::WITH_AVX512F as u64,
            _ => known,
        }
    }

    /// In which `HOLE`, a number and a modifier stand for a result or an operand.
    pub(crate) fn text(&self, it: Pattern) -> &[u8] {
        &self.texts[self.words[it.at] as usize..self.words[it.at + 1] as usize]
    }

    pub(super) fn add(
        &mut self,
        text: &[u8],
        effects: u32,
        clobbered: u64,
        [results, operands]: [&[u32]; 2],
    ) -> u32 {
        let (at, start) = (self.words.n(), self.texts.len() as u32);
        self.texts.extend(text);
        self.words.extend(&[
            start,
            self.texts.len() as u32,
            effects,
            (results.len() | operands.len() << 16) as u32,
            clobbered as u32,
            (clobbered >> 32) as u32,
        ]);
        self.words.extend(&[0; 4]);
        self.words.extend(results);
        self.words.extend(operands);
        at
    }

    /// A letter for the result and one for each operand, a blank and the text. None if it makes no sense.
    ///
    /// The result: `=` in a register, `&` in none of the operands', `_` none.
    /// An operand: `r` in a register, `R` not the result's, `o` or in memory, `O` likewise with the text for a register behind `|`, `0` in the result's unless with VEX, `t` in the result's,
    /// `z` in `xmm0`, `G` in the vector register whose number follows in two digits, as for each of several results `F`, `m` an address to read from, `M` to write to, `i` a number, `n` or else in a register, for which the text goes on behind `|`.
    /// Then: `c` the first two operands may trade places, `v` it has effects, `l` it loads, `k` it keeps the bits as they are, `a` so it does if the second operand is zero.
    /// With lanes of the size `b`, `w`, `d`, `q`, `x` or `y`: `s` it fills all, `f` it clears all but the first, `e` it reads one, `p` it writes one, `j` it joins two, `h` it adds all up.
    /// `u` and a digit: it is a function of the library.
    /// In the text: `%S` and `%R` scratch registers, `~` the `v` of VEX, and in brackets what only VEX has.
    pub(crate) fn described_by(&mut self, description: &[u8], arch: Arch) -> Option<u32> {
        let key = hash(description);
        let is_same = |it: &&[u32; 4]| {
            it[0] == key && self.texts[it[1] as usize..it[2] as usize] == *description
        };
        let first = self.known.partition_point(|it| it[0] < key);
        let mut candidates = self.known[first..].iter().take_while(|it| it[0] == key);
        if let Some(known) = candidates.find(is_same) {
            return Some(known[3]);
        }
        let (letters, mut rest) =
            description.split_at(bun_highway::narrow::index_of_char(description, b' ')?);
        let takes_number = bun_highway::narrow::index_of_char(letters, b'i').is_some();
        let needed = features::needed_for_instructions(rest, takes_number, arch);
        let (mut effects, mut how) = (0, Vec::new());
        let mut results = !matches!(letters.first()?, b'_' | b'F') as usize;
        let mut letters = letters.iter();
        while let Some(letter) = letters.next() {
            match letter {
                b'_' => {}
                b'F' | b'G' => {
                    let number = (letters.next()? - b'0') * 10 + (letters.next()? - b'0');
                    how.push((crate::arm64::FIRST_FPR + number) as u32);
                    results += (*letter == b'F') as usize;
                }
                b'c' => effects |= P_COMMUTES,
                b'v' => effects |= P_STAYS | P_READS | P_WRITES,
                b'l' => effects |= P_READS,
                b'k' => effects |= P_KEEPS_BITS,
                b's' => effects |= MEANS_SPLAT,
                b'f' => effects |= MEANS_FIRST,
                b'e' => effects |= MEANS_EXTRACT,
                b'p' => effects |= MEANS_INSERT,
                b'j' => effects |= MEANS_JOIN,
                b'h' => effects |= MEANS_SUM,
                b'a' => effects |= P_IGNORES_ZERO,
                b'u' => {
                    effects |= MEANS_FUNCTION | ((letters.next()? - b'0') as u32) << SHIFT_OF_SIZE
                }
                b'b' | b'w' | b'd' | b'q' | b'x' | b'y' => {
                    let size = bun_highway::narrow::index_of_char(b"bwdqxy", *letter)?;
                    effects |= (size as u32) << SHIFT_OF_SIZE;
                }
                b'z' => how.push(crate::x64::FIRST_FPR as u32),
                _ => how.push(
                    H_ANY
                        | match letter {
                            b'=' | b'r' => 0,
                            b'&' | b'R' => H_APART,
                            b'o' => H_OR_MEMORY,
                            b'O' => H_OR_MEMORY | H_OR_REGISTER,
                            b'0' => H_CONTINUES | H_UNLESS_VEX,
                            b't' => H_CONTINUES,
                            b'm' | b'M' => H_MEMORY,
                            b'i' => H_NUMBER,
                            b'n' => H_NUMBER | H_OR_REGISTER,
                            _ => return None,
                        },
                ),
            }
            effects |= ((*letter == b'm') as u32 * P_READS) | ((*letter == b'M') as u32 * P_WRITES);
        }
        let mut text = Vec::with_capacity(rest.len() * 2);
        while let [c, behind @ ..] = rest {
            rest = behind;
            let (number, modifier) = match (c, behind) {
                (b'|', _) => (OTHERWISE, 0),
                (b'~', _) if arch == Arch::X64 => (PREFIX_OF_VEX, 0),
                (b'[', _) if arch == Arch::X64 => (BEGINS_VEX, 0),
                (b']', _) if arch == Arch::X64 => (ENDS_VEX, 0),
                (b'%', [b'%', behind @ ..]) => {
                    rest = behind;
                    text.push(b'%');
                    continue;
                }
                (b'%', [scratch @ (b'S' | b'R'), behind @ ..]) => {
                    rest = behind;
                    effects |= (*scratch == b'R') as u32 * P_TAKES_INTEGER;
                    (SCRATCH_VECTOR + (*scratch == b'R') as u8, 0)
                }
                (b'%', [modifier, scratch @ (b'S' | b'R'), behind @ ..]) => {
                    rest = behind;
                    effects |= (*scratch == b'R') as u32 * P_TAKES_INTEGER;
                    (SCRATCH_VECTOR + (*scratch == b'R') as u8, *modifier)
                }
                (b'%', [digit @ b'0'..=b'9', behind @ ..]) => {
                    rest = behind;
                    ((digit - b'0' + results as u8).checked_sub(1)?, 0)
                }
                (b'%', [modifier, digit @ b'0'..=b'9', behind @ ..]) => {
                    rest = behind;
                    ((digit - b'0' + results as u8).checked_sub(1)?, *modifier)
                }
                _ => {
                    text.push(*c);
                    continue;
                }
            };
            if number < SCRATCH_VECTOR && number as usize >= how.len() {
                return None;
            }
            text.extend([HOLE, number, modifier]);
        }
        let (results, operands) = how.split_at_checked(results)?;
        let at = self.add(&text, effects, 0, [results, operands]);
        for (word, it) in (at + 6..).step_by(2).zip(needed) {
            (self.words[word], self.words[word + 1]) = (it as u32, (it >> 32) as u32);
        }
        let start = self.texts.len() as u32;
        self.texts.extend(description);
        (self.known).insert(first, [key, start, self.texts.len() as u32, at]);
        Some(at)
    }
}

impl Encoder {
    fn fill(
        &mut self,
        Patterns { words, texts, .. }: &Patterns,
        pattern: u32,
        bound: &[Bound],
        manner: Manner,
        arch: Arch,
    ) -> Option<()> {
        let mut rest = &texts[words[pattern] as usize..words[pattern + 1] as usize];
        let first_vector = match arch {
            Arch::X64 => crate::x64::FIRST_FPR,
            Arch::Arm64 => crate::arm64::FIRST_FPR,
        };
        let name = |register: u8, size: u32, modifier: u8| {
            let vector = register.checked_sub(first_vector);
            name_of_register(
                vector.map_or(register, |it| VECTOR0 + it),
                size,
                modifier,
                arch,
            )
        };
        let hows = words.all()[(pattern + WORDS_OF_PATTERN) as usize..].iter();
        let mut skips =
            (hows.zip(bound)).any(|(how, it)| how & H_OR_REGISTER != 0 && it.kind == B_REGISTER);
        let mut lacks_vex = false;
        self.filled.clear();
        while let Some(at) = bun_highway::narrow::index_of_char(rest, HOLE) {
            let &[_, number, modifier] = rest[at..].first_chunk()?;
            if !skips && !lacks_vex {
                self.filled.extend(&rest[..at]);
            }
            rest = &rest[at + 3..];
            let widest = || bound.iter().map(|it| MT_SIZE[it.ty as usize]).max();
            let text = match number {
                OTHERWISE if skips => {
                    skips = false;
                    continue;
                }
                OTHERWISE => return Some(()),
                BEGINS_VEX | ENDS_VEX => {
                    lacks_vex = number == BEGINS_VEX && !manner.has_vex;
                    continue;
                }
                _ if skips || lacks_vex => continue,
                PREFIX_OF_VEX => (if manner.has_vex { "v" } else { "" }).into(),
                SCRATCH_VECTOR => name(manner.scratch_vector, widest()? as u32, modifier)?,
                SCRATCH_INTEGER => name(manner.scratch_integer, 8, modifier)?,
                _ => {
                    let it = bound.get(number as usize)?;
                    let offset = it.value + 8 * (modifier == b'H') as i64;
                    match (it.kind, arch) {
                        (B_REGISTER, Arch::Arm64) if modifier == b'e' => {
                            let letters = b"wwwwwxsdqq";
                            name(it.register, 0, *letters.get(it.ty as usize)?)?
                        }
                        (B_REGISTER, _) => {
                            name(it.register, MT_SIZE[it.ty as usize] as u32, modifier)?
                        }
                        (B_NUMBER, _) => name_of_number(it.value, modifier, arch),
                        // It may do with the operand as it likes.
                        (B_NEAR, _) if words[pattern + 2] & P_IS_STATEMENT != 0 => {
                            self.filled.extend((modifier == b'A').then_some(b'*'));
                            self.filled.push(GIVEN);
                            format!("o{number}+{offset}(%rip)")
                        }
                        (B_NEAR, _) => format!("{STANDS_FOR_DISTANCE}(%rip)"),
                        (_, Arch::Arm64) if offset == 0 => format!("[x{}]", it.register),
                        (_, Arch::Arm64) => format!("[x{}, #{offset}]", it.register),
                        _ => {
                            let star = if modifier == b'A' { "*" } else { "" };
                            let base = name(it.register, 8, 0)?;
                            match it.scale {
                                0 => format!("{star}{offset:+}({base})"),
                                scale => format!(
                                    "{star}{offset:+}({base},{},{})",
                                    name(it.index, 8, 0)?,
                                    1 << (scale - 1)
                                ),
                            }
                        }
                    }
                }
            };
            self.filled.extend(text.bytes());
        }
        self.filled.extend(rest);
        Some(())
    }

    /// Appends to `bytes`.
    fn assemble(&mut self, range: Range<usize>, target: Target) -> Result<(), String> {
        let new = || Box::new(Assembler::new(target, Within::Function));
        let it = self.assembler.get_or_insert_with(new);
        let result = it.read(&self.filled[range], &mut |_| None);
        if result.is_ok() && it.is_plain() {
            self.bytes.append(&mut it.sections[0].bytes);
            return Ok(());
        }
        let result = result.and_then(|()| it.finish());
        let used = core::mem::replace(it, new());
        let leaves_traces = used.shared.dealings != 0 || used.shared.has_changed_much(0);
        it.shared = Shared::with_tables_of(used.shared);
        let assembled = result?;
        let is_near = |it: &Pending| {
            (it.kind, it.is_indirect) == (Kind::Operand32, false)
                && i16::try_from(it.addend).is_ok()
                && matches!(assembled.symbols[it.symbol].place, Place::OfOperand(_))
        };
        match &assembled.sections[..] {
            [code]
                if code.relocations.iter().all(is_near)
                    && !(leaves_traces || assembled.defines_for_others()) =>
            {
                let start = self.bytes.len();
                self.bytes.extend(&code.bytes);
                for it in &code.relocations {
                    let more = code.bytes.len() as i64 - it.offset as i64 + it.addend;
                    *chunk_mut(&mut self.bytes, start + it.offset as usize) =
                        (more as u32).to_le_bytes();
                    self.distances.push(it.offset as u32);
                }
                Ok(())
            }
            _ => Err("it depends on what lies around it".into()),
        }
    }

    fn entry_for(&self, pattern: u32, bound: &[Bound], manner: Manner) -> usize {
        let mix = |all: u64, it: u64| {
            (all ^ it)
                .wrapping_mul(0x9e37_79b9_7f4a_7c15)
                .rotate_left(29)
        };
        let key = bound.iter().fold(pattern as u64, |all, it| {
            let small = [it.kind, it.ty, it.register, it.index];
            mix(mix(all, u32::from_le_bytes(small) as u64), it.value as u64)
        });
        let mask = self.table.len() - 1;
        let mut i = key as usize & mask;
        while let Some(it) = self.encoded.get(self.table[i].wrapping_sub(1) as usize) {
            if it.pattern == pattern
                && it.manner == manner
                && self.bound[it.first_bound as usize..].starts_with(bound)
            {
                break;
            }
            i = (i + 1) & mask;
        }
        i
    }

    /// The code, and where the distance from its end to what is `B_NEAR` is to be added.
    pub(crate) fn encode(
        &mut self,
        patterns: &Patterns,
        pattern: u32,
        bound: &[Bound],
        manner: Manner,
        target: Target,
    ) -> Result<(&[u8], &[u32]), String> {
        const MOST_REMEMBERED: usize = 1 << 12;
        if self.table.is_empty() || self.encoded.len() == MOST_REMEMBERED {
            self.table.clear();
            self.table.resize(MOST_REMEMBERED * 2, 0);
            self.encoded.clear();
            self.bound.clear();
            self.bytes.clear();
            self.distances.clear();
        }
        let entry = self.entry_for(pattern, bound, manner);
        if self.table[entry] == 0 {
            self.fill(
                patterns,
                pattern & !OF_OPTIMIZER,
                bound,
                manner,
                target.arch,
            )
            .ok_or("an operand does not go with its modifier")?;
            let (start, first_distance) = (self.bytes.len(), self.distances.len());
            let is_near = patterns.at(pattern).effects & P_IS_STATEMENT == 0
                && bound.iter().any(|it| it.kind == B_NEAR);
            let all = self.filled.len();
            let near = bun_highway::narrow::memmem(&self.filled, b"(%rip)").filter(|_| is_near);
            let cut = near.and_then(|at| {
                Some(at + 1 + bun_highway::narrow::index_of_char(&self.filled[at..], b';')?)
            });
            self.assemble(0..cut.unwrap_or(all), target)?;
            let end = self.bytes.len();
            self.assemble(cut.unwrap_or(all)..all, target)?;
            let distance = STANDS_FOR_DISTANCE.to_le_bytes();
            let distance_at =
                bun_highway::narrow::memmem(&self.bytes[start..], &distance).filter(|_| is_near);
            if let Some(at) = distance_at {
                let behind = (self.bytes.len() - end) as u32;
                self.bytes[start + at..][..4].copy_from_slice(&behind.to_le_bytes());
                self.distances.push(at as u32);
            }
            self.encoded.push(Encoded {
                pattern,
                manner,
                first_bound: self.bound.len() as u32,
                bytes: [start as u32, self.bytes.len() as u32],
                distances: [first_distance as u32, self.distances.len() as u32],
            });
            self.bound.extend(bound);
            self.table[entry] = self.encoded.len() as u32;
        }
        let it = &self.encoded[self.table[entry] as usize - 1];
        let [bytes, distances] = [it.bytes, it.distances].map(|it| it[0] as usize..it[1] as usize);
        Ok((&self.bytes[bytes], &self.distances[distances]))
    }
}

pub(super) fn name_of_number(value: i64, modifier: u8, arch: Arch) -> String {
    match (modifier, arch) {
        (b'n', _) => value.wrapping_neg().to_string(),
        (b'u', Arch::X64) => format!("${}", (value as u32).min(255)),
        (b'r', Arch::X64) if value & 8 == 0 => String::new(),
        (b'r', Arch::X64) => format!("{{r{}-sae}},", b"nduz"[value as usize & 3] as char),
        (b'w' | b'x', Arch::Arm64) if value == 0 => format!("{}zr", modifier as char),
        (b'p', Arch::Arm64) => value.trailing_zeros().to_string(),
        (b'P', Arch::Arm64) => value.count_ones().to_string(),
        (b'X', Arch::Arm64) => (value & 0xffff).to_string(),
        (b'e', Arch::Arm64) => match value {
            8 | 0xff => "b".into(),
            16 | 0xffff => "h".into(),
            _ => "w".into(),
        },
        (b'a' | b'c' | b'p' | b'P', _) | (_, Arch::Arm64) => value.to_string(),
        _ => format!("${value}"),
    }
}

impl Assembler {
    /// There is nothing but bytes.
    fn is_plain(&self) -> bool {
        matches!(&self.sections[..], [code] if code.gaps.is_empty() && code.literals.is_empty())
            && self.symbols.len() == 1
            && self.blanks.is_empty()
            && self.late.is_empty()
            && self.conditions.is_empty()
            && self.collected.is_none()
            && self.shared.is_untouched()
            && !(self.is_in_comment || self.is_over)
            && self.prefixes.1 == 0
    }
}

impl Link {
    pub(crate) fn encode(
        &mut self,
        pattern: u32,
        bound: &[Bound],
        manner: Manner,
    ) -> Result<(&[u8], &[u32]), Diagnostic> {
        Ok((self.encoder).encode(&self.patterns, pattern, bound, manner, self.target)?)
    }
}
