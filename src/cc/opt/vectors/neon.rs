//! ARM64 has instructions that do the work of two.
use super::*;
use crate::arm64::FIRST_FPR;
use crate::asm::{Bound, Encoder, HOLE, Manner};
use Part::*;

const LETTERS: &[u8; 5] = b"bhsdq";

#[derive(Copy, Clone, PartialEq)]
enum Part {
    /// So many lanes.
    All(u32),
    /// The lane with this number.
    One(u32),
    First,
    /// It is no register for vectors.
    General,
}

/// What an instruction takes of a register.
#[derive(Copy, Clone, PartialEq)]
struct Field {
    v: V,
    size: u32,
    part: Part,
}

#[derive(Clone)]
struct Line {
    name: String,
    to: Field,
    /// What the register of the result has to begin with, if that matters.
    kept: V,
    from: Vec<Field>,
    number: Option<i64>,
}

impl Field {
    fn all(v: V, size: u32, bytes: u32) -> Field {
        let part = All(bytes / size);
        Field { v, size, part }
    }
    fn of(self, v: V) -> Field {
        Field { v, ..self }
    }
    /// Zero unless it is a row of lanes.
    fn bytes(self) -> u32 {
        match self.part {
            All(count) => count * self.size,
            _ => 0,
        }
    }
    fn lane(self) -> Option<u32> {
        match self.part {
            One(it) => Some(it),
            First => Some(0),
            _ => None,
        }
    }
    fn text(self, number: usize) -> String {
        let letter = LETTERS[self.size.ilog2() as usize] as char;
        match self.part {
            All(count) => format!("%{number}.{count}{letter}"),
            One(it) => format!("%{number}.{letter}[{it}]"),
            First => format!("%{letter}{number}"),
            General => format!("%{}{number}", if self.size == 8 { 'x' } else { 'w' }),
        }
    }
}

impl Line {
    fn new(name: &str, to: Field, from: &[Field]) -> Line {
        Line {
            name: name.into(),
            to,
            kept: 0,
            from: from.into(),
            number: None,
        }
    }
    fn is(&self, names: &[&str]) -> bool {
        names.contains(&&*self.name)
    }
    /// Without the mark of those that are about upper halves.
    fn stem(&self) -> (&str, &str) {
        self.name
            .split_at(self.name.len() - self.name.ends_with('2') as usize)
    }
    fn named(self, name: &str) -> Line {
        let name = name.into();
        Line { name, ..self }
    }
    fn onto(self, kept: V) -> Line {
        Line { kept, ..self }
    }
    fn with(self, number: i64) -> Line {
        let number = Some(number);
        Line { number, ..self }
    }
    fn extends(&self) -> bool {
        match self.stem().0 {
            "uxtl" | "sxtl" => true,
            "ushll" | "sshll" => self.number == Some(0),
            _ => false,
        }
    }
    fn sign(&self) -> &str {
        &self.name[..1]
    }
}

fn other_for<'a>(name: &str, pairs: &[[&'a str; 2]]) -> Option<&'a str> {
    pairs.iter().find(|it| it[0] == name).map(|it| it[1])
}

struct Joiner<'a> {
    m: Maker<'a>,
    of_program: &'a Patterns,
    encoder: &'a mut Encoder,
}

impl Joiner<'_> {
    fn take_number(&self, rest: &mut &[u8], operands: &[V]) -> Option<i64> {
        if let [HOLE, number @ 1..10, 0 | b'c', behind @ ..] = *rest {
            *rest = behind;
            return self.m.f.constant(operands[*number as usize - 1]);
        }
        let count = rest.iter().take_while(|it| it.is_ascii_digit()).count();
        let (digits, behind) = rest.split_at(count);
        *rest = behind;
        (1..4)
            .contains(&count)
            .then(|| (digits.iter()).fold(0, |all, it| all * 10 + (it - b'0') as i64))
    }
    fn take_field(&self, rest: &mut &[u8], result: V, operands: &[V]) -> Option<Field> {
        let size_for = |letter: u8| Some(1 << bun_highway::narrow::index_of_char(LETTERS, letter)?);
        let [HOLE, number @ ..10, modifier, behind @ ..] = *rest else {
            return None;
        };
        *rest = behind;
        let v = number.checked_sub(1).map_or(0, |it| operands[it as usize]);
        let (size, part) = match (*modifier, behind) {
            (b'w', _) => (4, General),
            (b'x', _) => (8, General),
            (b'e', _) => (
                size_of(self.m.f.ty(if v == 0 { result } else { v })),
                General,
            ),
            (0, [b'.', letter, b'[', behind @ ..]) => {
                *rest = behind;
                let lane = self.take_number(rest, operands)?;
                *rest = rest.strip_prefix(b"]")?;
                let size = size_for(*letter).filter(|&it| (0..16 / it as i64).contains(&lane))?;
                (size, One(lane as u32))
            }
            (0, [b'.', behind @ ..]) => {
                *rest = behind;
                let count = self.take_number(rest, operands)?;
                (size_for(*rest.split_off_first()?)?, All(count as u32))
            }
            (letter, _) => (size_for(letter)?, First),
        };
        Some(Field { v, size, part })
    }
    fn line(&self, v: V) -> Option<Line> {
        let (f, d) = (&*self.m.f, self.m.f.at(v));
        if d.op != INSN || !d.floats() {
            return None;
        }
        let patterns = match d.a & OF_OPTIMIZER {
            0 => self.of_program,
            _ => &*self.m.patterns,
        };
        let (it, operands) = (patterns.at(d.a), f.extra.slice(d.b, d.b + d.c));
        let mut hows = (0..=it.operands).map(|i| patterns.how(it, i));
        if it.results != 1
            || patterns.clobbered(it) != 0
            || hows.any(|how| how & H_ANY != H_ANY || how & (H_MEMORY | H_OR_REGISTER) != 0)
        {
            return None;
        }
        let text = patterns.text(it).strip_prefix(b" ")?;
        let (name, mut rest) = text.split_at(bun_highway::narrow::index_of_char(text, b' ')?);
        rest = &rest[1..];
        let mut line = Line::new(
            str::from_utf8(name).ok()?,
            self.take_field(&mut rest, v, operands)?,
            &[],
        );
        if it.operands != 0 && patterns.how(it, 1) & H_CONTINUES != 0 {
            line.kept = operands[0];
        }
        while let Some(behind) = rest.strip_prefix(b",") {
            rest = behind;
            if let Some(behind) = rest.strip_prefix(b"#") {
                rest = behind;
                line.number = Some(self.take_number(&mut rest, operands)?);
                break;
            }
            line.from.push(self.take_field(&mut rest, v, operands)?);
        }
        let is_plain = line.to.v == 0 && line.from.iter().all(|it| it.v != 0);
        (is_plain && matches!(rest, [] | [b'\n']) && !line.from.is_empty()).then_some(line)
    }
    /// None if there is no such instruction.
    fn description(&mut self, it: &Line) -> Option<String> {
        let first = 1 + (it.kept != 0) as usize;
        let mut text = format!(
            "={}{} {} {}",
            &"t"[..first - 1],
            "rrr".get(..it.from.len())?,
            it.name,
            it.to.text(0)
        );
        for (field, i) in it.from.iter().zip(first..) {
            text += &format!(",{}", field.text(i));
        }
        text += &it.number.map_or(String::new(), |it| format!(",#{it}"));
        let pattern = (self.m.patterns).described_by(text.as_bytes(), Arch::Arm64)?;
        let fields = core::iter::repeat_n(&it.to, first).chain(&it.from);
        let bound = fields.map(|it| Bound {
            kind: B_REGISTER,
            ty: if it.part == General { I64 } else { V128 },
            register: (it.part != General) as u8 * (FIRST_FPR + 16),
            ..Bound::default()
        });
        let manner = Manner {
            has_vex: false,
            scratch_vector: 0,
            scratch_integer: 0,
        };
        let (bound, patterns, target): (Vec<Bound>, _, _) =
            (bound.collect(), &*self.m.patterns, self.m.f.target);
        (self
            .encoder
            .encode(patterns, pattern | OF_OPTIMIZER, &bound, manner, target))
        .ok()?;
        Some(text)
    }
    fn make(&mut self, ty: u8, it: &Line) -> Option<V> {
        let kept = (it.kept != 0).then_some(it.kept);
        let operands: Vec<V> = (kept.into_iter())
            .chain(it.from.iter().map(|it| it.v))
            .collect();
        let description = self.description(it)?;
        Some(self.m.insn(ty, &description, &operands))
    }
    /// What lies in the same register, and whether this is its only use.
    fn origin(&self, mut v: V) -> (V, bool) {
        let (f, mut is_only) = (&*self.m.f, true);
        loop {
            let d = f.at(v);
            is_only &= v < f.first_uncounted && f.uses[v] == 1;
            if d.op != BITCAST || d.ty <= I64 || f.ty(d.a) <= I64 {
                return (v, is_only);
            }
            v = d.a;
        }
    }
    fn line_behind(&self, v: V) -> Option<Line> {
        self.line(self.origin(v).0)
    }
    /// It yields as much as is wanted, and nothing else needs it.
    fn own_line(&self, it: Field) -> Option<Line> {
        let (v, is_only) = self.origin(it.v);
        (self.line(v)).filter(|line| is_only && line.to.bytes() >= it.bytes() && it.bytes() != 0)
    }
    /// For the result of `v`.
    fn gives_way(&self, it: V, v: V) -> bool {
        let (it, is_only) = self.origin(it);
        is_only
            && !matches!(self.m.f.at(it).op, FCONST | VCONST)
            && self.m.f.rank[it] == self.m.f.rank[v]
    }
    /// All bytes have this value.
    fn is_filled_with(&mut self, it: Field, byte: u8) -> bool {
        let count = it.bytes() as usize;
        (self.m.bytes_of_constant(it.v)).is_some_and(|it| it[..count] == [byte; 16][..count])
            && count != 0
    }
    /// Of the power of two that is in all lanes that count.
    fn exponent_in(&mut self, it: Field) -> Option<i64> {
        let (bytes, size) = (self.m.bytes_of_constant(it.v)?, it.size as usize);
        let bytes = &bytes[it.lane().unwrap_or(0) as usize * size..];
        let (first, count) = (&bytes[..size], it.bytes().max(it.size) as usize);
        let bits = (first.iter().rev()).fold(0, |all, &it| all << 8 | it as u64);
        let (of_fraction, bias) = match size {
            4 => (23, 127),
            8 => (52, 1023),
            _ => return None,
        };
        let exponent = (bits >> of_fraction) as i64 - bias;
        (bits.trailing_zeros() >= of_fraction
            && exponent.abs() <= 64
            && bytes[..count].chunks(size).all(|it| it == first))
        .then_some(exponent)
    }
    /// A conversion takes the lowest bits of the integer for a fraction.
    fn with_fraction(&mut self, it: &Line) -> Option<Line> {
        if !it.is(&["fmul"]) {
            let product = (self.own_line(it.from[0])).filter(|line| line.is(&["fmul"]))?;
            let bits = self
                .exponent_in(product.from[1])
                .filter(|_| it.number.is_none())?;
            return (product.to == it.to && bits > 0)
                .then(|| Line::new(&it.name, it.to, &[product.from[0]]).with(bits));
        }
        let bits = -self.exponent_in(it.from[1])?;
        let line = (self.own_line(it.from[0])).filter(|line| line.is(&["scvtf", "ucvtf"]))?;
        (line.to == it.to && line.number.is_none() && bits > 0).then(|| line.with(bits))
    }
    /// From where a single lane has been taken.
    fn source_of(&self, it: Field) -> Field {
        let f = &*self.m.f;
        if it.part == General && f.at(it.v).op == BITCAST && size_of(f.ty(it.v)) >= it.size {
            let (v, part) = (f.at(it.v).a, One(0));
            return self.source_of(Field { v, part, ..it });
        }
        let line = match it.part {
            General if matches!(f.at(it.v).op, EXT | TRUNC) => {
                let d = f.at(it.v);
                let keeps = d.op == TRUNC || size_of(d.x) >= it.size;
                return if keeps {
                    self.source_of(it.of(d.a))
                } else {
                    it
                };
            }
            General => self.line(it.v),
            _ => self.line_behind(it.v),
        };
        let taken = line.filter(|line| {
            line.is(&["mov", "umov", "smov"])
                && line.kept == 0
                && (line.to.part == General) == (it.part == General)
        });
        let at = it.lane().unwrap_or(0) * it.size;
        match taken.map(|it| it.from[0]) {
            Some(Field {
                v,
                size,
                part: One(lane),
            }) if at + it.size <= size => Field {
                v,
                size: it.size,
                part: One((lane * size + at) / it.size),
            },
            _ => it,
        }
    }
    /// Into a register for floating point numbers, if nothing else needs it.
    fn read_as_real(&mut self, v: V) -> Option<V> {
        let f = &mut *self.m.f;
        let d = *f.at(v);
        let is_plain = d.op == LOAD && d.fl & (VOLATILE | IN_ORDER) == 0;
        if !is_plain || d.x != d.ty || d.ty > I64 || f.uses[v] != 1 {
            return None;
        }
        let (ty, x) = (d.ty + 2, d.ty + 2);
        if d.floats() {
            return Some(f.intern(Inst { ty, x, ..d }));
        }
        f.insts[v] = Inst { ty, x, ..d };
        f.known[v] = Known::nothing(ty);
        Some(v)
    }
    fn lane(&mut self, of: V, mt: u8, number: u32) -> V {
        (&mut self.m as &mut dyn Registers).lane(of, mt, number)
    }
    /// The bits of an integer, if they lie in a register for vectors, or come from one.
    fn real_for(&mut self, v: V) -> Option<V> {
        let d = *self.m.f.at(v);
        let size = size_of(d.ty);
        if !matches!(d.op, F2I | F2U) {
            let source = self.source_of(Field {
                v,
                size,
                part: General,
            });
            return Some(self.lane(source.v, d.ty + 2, source.lane()?));
        } else if !d.floats() || d.x & !ROUNDING != 0 || self.m.f.ty(d.a) != d.ty + 2 {
            return None;
        }
        let (to, sign) = (
            Field {
                v: 0,
                size,
                part: First,
            },
            if d.op == F2I { 's' } else { 'u' },
        );
        let name = format!("fcvt{}{sign}", b"zmp   na"[d.x as usize] as char);
        let scaled = self.scaled_conversion(&d, to);
        (scaled.and_then(|it| self.make(d.ty + 2, &it)))
            .or_else(|| self.make(d.ty + 2, &Line::new(&name, to, &[to.of(d.a)])))
    }
    /// To an integer, of a product with a power of two.
    fn scaled_conversion(&mut self, d: &Inst, to: Field) -> Option<Line> {
        let (f, x) = (&*self.m.f, *self.m.f.at(d.a));
        if x.op != MUL || !x.floats() || x.ty > F64 || f.uses[d.a] != 1 || d.x & ROUNDING != 0 {
            return None;
        }
        let real = Field {
            v: x.b,
            size: size_of(x.ty),
            part: First,
        };
        let exponent = self.exponent_in(real).filter(|&it| it > 0)?;
        let is_signed = d.op == F2I && d.x & FOR_32_BITS == 0;
        let name = if is_signed { "fcvtzs" } else { "fcvtzu" };
        Some(Line::new(name, to, &[real.of(x.a)]).with(exponent))
    }

    /// `dup`, and `mov` to a lane.
    fn moved(&mut self, mut it: Line) -> Option<Line> {
        let [from] = it.from[..] else {
            return None;
        };
        let size = it.to.size;
        let source = self.source_of(Field { size, ..from });
        if source.part != General {
            it.from[0] = source;
            return (source != from).then_some(it);
        } else if size_of(self.m.f.ty(from.v)) != size {
            return None;
        }
        it.from[0] = Field {
            part: One(0),
            size,
            ..from
        };
        self.description(&it)?;
        it.from[0].v = self.read_as_real(from.v)?;
        Some(it)
    }
    fn by_element(&mut self, mut it: Line) -> Option<Line> {
        let [a, b] = it.from[..] else {
            return None;
        };
        if b.bytes() == 0 {
            it.from[1] = self.source_of(b);
            return (it.from[1] != b && b.size >= 4).then_some(it);
        }
        for (rest, factor) in [(a, b), (b, a)] {
            if let Some(line) = self.line_behind(factor.v)
                && line.is(&["dup"])
                && line.to.size == factor.size
                && line.to.bytes() >= factor.bytes()
                && factor.size >= 4
                && line.from[0].part != General
            {
                it.from = vec![rest, self.source_of(line.from[0])];
                return Some(it);
            }
        }
        None
    }
    /// Of the instructions whose result has wider lanes.
    fn from_upper_halves(&mut self, mut it: Line) -> Option<Line> {
        for from in it.from.iter_mut().filter(|it| it.bytes() == 8) {
            let (size, part) = (8, First);
            let source = self.source_of(Field {
                size,
                part,
                ..*from
            });
            if source.part != One(1) {
                return None;
            }
            *from = Field::all(source.v, from.size, 16);
        }
        it.name.push('2');
        Some(it)
    }
    /// Bits from the left of one value and from the right of another.
    fn spliced(&mut self, it: &Line) -> Option<Line> {
        let [a, b] = [it.from[0], it.from[1]].map(|it| self.own_line(it));
        let (a, b) = (a?, b?);
        let (left, right, shifted) = match a.is(&["shl"]) {
            true => (a, b, it.from[0].v),
            false => (b, a, it.from[1].v),
        };
        let (size, bytes) = (left.to.size, it.to.bytes());
        if !left.is(&["shl"])
            || !right.is(&["ushr"])
            || right.to.size != size
            || left.number?.checked_add(right.number?)? != size as i64 * 8
        {
            return None;
        }
        let (x, y) = (left.from[0].v, right.from[0].v);
        if self.origin(x).0 == self.origin(y).0 && left.number == right.number && size > 1 {
            let half = Field::all(0, size / 2, bytes);
            return Some(Line::new(&format!("rev{}", size * 8), half, &[half.of(x)]));
        }
        let all = Field::all(0, size, bytes);
        Some((Line::new("sri", all, &[all.of(y)]).onto(shifted)).with(right.number?))
    }
    fn accumulated(&mut self, it: &Line, v: V) -> Option<Line> {
        const SUMS: [[&str; 2]; 13] = [
            ["ushr", "usra"],
            ["sshr", "ssra"],
            ["urshr", "ursra"],
            ["srshr", "srsra"],
            ["uabd", "uaba"],
            ["sabd", "saba"],
            ["uabdl", "uabal"],
            ["sabdl", "sabal"],
            ["uaddlp", "uadalp"],
            ["saddlp", "sadalp"],
            ["mul", "mla"],
            ["umull", "umlal"],
            ["smull", "smlal"],
        ];
        const DIFFERENCES: [[&str; 2]; 3] =
            [["mul", "mls"], ["umull", "umlsl"], ["smull", "smlsl"]];
        let (a, b, is_sum) = (it.from[0], it.from[1], it.is(&["add"]));
        for (rest, more) in [(a, b), (b, a)].into_iter().take(1 + is_sum as usize) {
            let Some(line) = self.own_line(more).filter(|line| line.to == it.to) else {
                continue;
            };
            let ((stem, half), pairs) =
                (line.stem(), if is_sum { &SUMS[..] } else { &DIFFERENCES });
            if line.extends() {
                let name = format!("{}{}w{half}", line.sign(), it.name);
                return Some(Line::new(&name, it.to, &[rest, line.from[0]]));
            } else if let Some(name) = other_for(stem, pairs)
                && self.gives_way(rest.v, v)
            {
                let name = format!("{name}{half}");
                return Some(line.named(&name).onto(rest.v));
            }
        }
        None
    }
    /// Both operands have been extended in the same way.
    fn of_narrow_lanes(&mut self, it: &Line, name: &str) -> Option<Line> {
        let [a, b] = [it.from[0], it.from[1]].map(|from| {
            (self.line_behind(from.v)).filter(|line| line.extends() && line.to == it.to)
        });
        let (a, b) = (a?, b?);
        let name = format!("{}{name}{}", a.sign(), a.stem().1);
        (a.sign() == b.sign() && a.stem().1 == b.stem().1)
            .then(|| Line::new(&name, it.to, &[a.from[0], b.from[0]]))
    }
    /// Of neighbours.
    fn in_pairs(&mut self, it: &Line) -> Option<Line> {
        let [a, b] = [it.from[0], it.from[1]].map(|it| self.own_line(it));
        let (a, b) = (a?, b?);
        (a.is(&["uzp1", "uzp2"])
            && b.is(&["uzp1", "uzp2"])
            && a.name != b.name
            && a.from == b.from
            && a.to == it.to)
            .then(|| a.named(&format!("{}p", it.name)))
    }
    fn compared(&mut self, it: &Line) -> Option<Line> {
        const SWAPPED: [[&str; 2]; 6] = [
            ["cmeq", "cmeq"],
            ["cmge", "cmle"],
            ["cmgt", "cmlt"],
            ["fcmeq", "fcmeq"],
            ["fcmge", "fcmle"],
            ["fcmgt", "fcmlt"],
        ];
        let [a, b] = it.from[..] else {
            return None;
        };
        if self.is_filled_with(b, 0) {
            Some(Line::new(&it.name, it.to, &[a]).with(0))
        } else if self.is_filled_with(a, 0) {
            Some(Line::new(other_for(&it.name, &SWAPPED)?, it.to, &[b]).with(0))
        } else {
            (it.is(&["cmgt"]) && self.is_filled_with(b, 255))
                .then(|| Line::new("cmge", it.to, &[a]).with(0))
        }
    }
    fn inverted(&mut self, it: &Line) -> Option<Line> {
        const OPPOSITES: [[&str; 2]; 4] = [
            ["cmgt", "cmge"],
            ["cmge", "cmgt"],
            ["cmhi", "cmhs"],
            ["cmhs", "cmhi"],
        ];
        const WITH_ZERO: [[&str; 2]; 4] = [
            ["cmgt", "cmle"],
            ["cmge", "cmlt"],
            ["cmle", "cmgt"],
            ["cmlt", "cmge"],
        ];
        let line = (self.own_line(it.from[0])).filter(|line| line.to.bytes() == it.to.bytes())?;
        match line.from[..] {
            [a, b] if line.is(&["cmeq"]) && self.is_filled_with(b, 0) => {
                Some(Line::new("cmtst", line.to, &[a, a]))
            }
            [a] if line.is(&["cmeq"]) => Some(Line::new("cmtst", line.to, &[a, a])),
            [a, b] => Some(Line::new(
                other_for(&line.name, &OPPOSITES)?,
                line.to,
                &[b, a],
            )),
            _ => {
                let name = other_for(&line.name, &WITH_ZERO)?;
                Some(line.named(name))
            }
        }
    }
    fn tested(&mut self, it: &Line) -> Option<Line> {
        let (v, _) = self.origin(it.from[0].v);
        let line = (self.line(v)).filter(|line| line.is(&["and"]) && it.from[0] == it.from[1])?;
        (self.m.f.uses[v] <= 2 && line.to.bytes() >= it.to.bytes()).then(|| {
            let both = [line.from[0], line.from[1]].map(|from| it.to.of(from.v));
            Line::new("cmtst", it.to, &both)
        })
    }
    fn with_inverse(&mut self, it: &Line) -> Option<Line> {
        let (a, b) = (it.from[0], it.from[1]);
        [(a, b), (b, a)].into_iter().find_map(|(rest, other)| {
            let line = self.own_line(other).filter(|it| it.is(&["mvn", "not"]))?;
            let name = if it.is(&["and"]) { "bic" } else { "orn" };
            Some(Line::new(name, it.to, &[rest, other.of(line.from[0].v)]))
        })
    }
    /// The negative and the absolute value, where the greatest number stands in for that of the least.
    fn saturated(&mut self, [mask, yes, no]: [Field; 3]) -> Option<Line> {
        let test = (self.own_line(mask)).filter(|it| it.to.bytes() == mask.bytes())?;
        let (x, size) = (test.from[0], test.to.size as usize);
        let is_of_x = |it: Field, name: &str| {
            (self.own_line(it))
                .is_some_and(|it| it.is(&[name]) && it.to == test.to && it.from[0] == x)
        };
        if test.is(&["cmlt"]) {
            let is_it = is_of_x(yes, "sqneg") && self.origin(no.v).0 == self.origin(x.v).0;
            return is_it.then(|| Line::new("sqabs", test.to, &[x]));
        } else if !test.is(&["cmeq"]) || !is_of_x(no, "neg") {
            return None;
        }
        let [least, greatest] = [*test.from.get(1)?, yes].map(|it| self.m.bytes_of_constant(it.v));
        let (least, greatest) = (least?, greatest?);
        (0..mask.bytes() as usize)
            .all(|i| least[i] == ((i % size == size - 1) as u8) << 7 && greatest[i] == !least[i])
            .then(|| Line::new("sqneg", test.to, &[x]))
    }
    fn blended(&mut self, it: &Line, v: V) -> Option<Line> {
        let (mask, yes, no) = (it.to.of(it.kept), it.from[0], it.from[1]);
        if let Some(line) = self.saturated([mask, yes, no]) {
            Some(line)
        } else if let Some(line) = self.own_line(mask).filter(|it| it.is(&["mvn", "not"])) {
            Some(Line::new("bsl", it.to, &[no, yes]).onto(line.from[0].v))
        } else if self.gives_way(mask.v, v) {
            None
        } else if self.gives_way(no.v, v) {
            Some(Line::new("bit", it.to, &[yes, mask]).onto(no.v))
        } else {
            (self.gives_way(yes.v, v)).then(|| Line::new("bif", it.to, &[no, mask]).onto(yes.v))
        }
    }
    fn narrowed(&mut self, it: &Line) -> Option<Line> {
        let bits = it.to.size as i64 * 8;
        if it.is(&["uzp1"]) {
            let is_it = |line: &Line| {
                line.is(&["ushr", "sshr"])
                    && line.number == Some(bits)
                    && line.to.size == it.to.size * 2
            };
            let (a, b) = (it.from[0], it.from[1]);
            let [x, y] = [a, b].map(|it| self.own_line(it).filter(is_it));
            let both = [a.of(x?.from[0].v), b.of(y?.from[0].v)];
            return Some(Line::new("uzp2", it.to, &both));
        } else if it.number.is_some_and(|by| by != bits) {
            return None;
        }
        let from = it.from[0];
        let sum = (self.own_line(from)).filter(|it| it.is(&["add", "sub"]) && it.to == from.of(0));
        if let (Some(sum), Some(_)) = (sum, it.number) {
            let name = format!("{}hn{}", sum.name, it.stem().1);
            return Some(Line::new(&name, it.to, &sum.from).onto(it.kept));
        }
        let half = Field::all(it.kept, it.to.size, 8);
        let low = (self.own_line(half)).filter(|low| low.name == it.stem().0)?;
        let both = [low.from[0], from].map(|from| it.to.of(from.v));
        let name = if it.number.is_some() { "uzp2" } else { "uzp1" };
        (low.number == it.number && low.to == half.of(0)).then(|| Line::new(name, it.to, &both))
    }
    fn improved(&mut self, it: Line, v: V) -> Option<Line> {
        const WIDENING: [&str; 25] = [
            "uxtl", "sxtl", "ushll", "sshll", "fcvtl", "umull", "smull", "umlal", "smlal", "umlsl",
            "smlsl", "uaddl", "saddl", "usubl", "ssubl", "uabdl", "sabdl", "uabal", "sabal",
            "uaddw", "saddw", "usubw", "ssubw", "sqdmull", "sqdmlal",
        ];
        const BY_ELEMENT: [&str; 17] = [
            "fmul", "fmulx", "fmla", "fmls", "mul", "mla", "mls", "umull", "smull", "umlal",
            "smlal", "umlsl", "smlsl", "sqdmull", "sqdmlal", "sqdmulh", "sqrdmulh",
        ];
        if it.is(&["dup"]) || (it.is(&["mov", "ins"]) && it.kept != 0) {
            return self.moved(it);
        } else if it.to.bytes() == 0 || (it.to.part == All(1)) {
            return None;
        } else if BY_ELEMENT.contains(&it.stem().0)
            && let Some(better) = self.by_element(it.clone())
        {
            return Some(better);
        } else if it.is(&WIDENING)
            && let Some(better) = self.from_upper_halves(it.clone())
        {
            return Some(better);
        }
        match (&*it.name, it.from.len()) {
            ("add", 2) => (self.spliced(&it))
                .or_else(|| self.of_narrow_lanes(&it, "addl"))
                .or_else(|| self.in_pairs(&it))
                .or_else(|| self.accumulated(&it, v)),
            ("sub", 2) => (self.of_narrow_lanes(&it, "subl")).or_else(|| self.accumulated(&it, v)),
            ("mul", 2) if it.from[1].bytes() != 0 => self.of_narrow_lanes(&it, "mull"),
            ("fadd", 2) => self.in_pairs(&it),
            ("fmul", 2) | ("fcvtzs" | "fcvtzu", 1) => self.with_fraction(&it),
            ("orr", 2) => self.spliced(&it).or_else(|| self.with_inverse(&it)),
            ("eor", 2) => self.spliced(&it),
            ("and", 2) => self.with_inverse(&it),
            ("bsl", 2) => self.blended(&it, v),
            ("cmeq" | "cmge" | "cmgt" | "fcmeq" | "fcmge" | "fcmgt", 2) => self.compared(&it),
            ("cmtst", 2) => self.tested(&it),
            ("mvn" | "not", 1) => self.inverted(&it),
            ("uzp1", 2) | ("shrn" | "shrn2" | "xtn2", 1) => self.narrowed(&it),
            ("fabs", 1) => (self.own_line(it.from[0]))
                .filter(|line| line.is(&["fsub"]) && line.to == it.to)
                .map(|line| line.named("fabd")),
            ("shl", 1) => {
                let line = (self.own_line(it.from[0]))
                    .filter(|line| line.extends() && line.to == it.to)?;
                let name = format!("{}shll{}", line.sign(), line.stem().1);
                let by = it.number.filter(|&by| by < it.to.size as i64 * 4)?;
                Some(line.named(&name).with(by))
            }
            _ => None,
        }
    }
    /// Of an operation on single numbers.
    fn with_lanes(&mut self, v: V) -> Option<V> {
        let d = *self.m.f.at(v);
        let (size, part) = (size_of(d.ty), First);
        let to = Field { v: 0, size, part };
        let is_real = matches!(d.ty, F32 | F64);
        let first = d.a * (d.arity() != 0) as u32;
        let x = *self.m.f.at(first);
        let is_own = x.floats() && self.m.f.uses[first] == 1 && self.m.f.find(first) == first;
        let general = |v: V, size: u32| Field {
            v,
            size,
            part: General,
        };
        let line = match d.op {
            MUL if is_real
                && is_own
                && matches!(x.op, I2F | U2F)
                && let Some(exponent @ ..0) = self.exponent_in(to.of(d.b)) =>
            {
                let name = if x.op == I2F { "scvtf" } else { "ucvtf" };
                let from = general(x.a, size_of(self.m.f.ty(x.a)));
                Line::new(name, to, &[from]).with(-exponent)
            }
            MUL if is_real
                && is_own
                && let Some(line) = self.line(first).filter(|it| it.is(&["scvtf", "ucvtf"]))
                && (line.to, line.number) == (to, None)
                && let Some(exponent @ ..0) = self.exponent_in(to.of(d.b)) =>
            {
                line.with(-exponent)
            }
            F2I if d.x & FOR_32_BITS != 0 => self.scaled_conversion(&d, general(0, 4))?,
            F2I | F2U => self.scaled_conversion(&d, general(0, size))?,
            MUL if is_real => [(d.a, d.b), (d.b, d.a)].into_iter().find_map(|(a, b)| {
                let source = self.source_of(to.of(b));
                matches!(source.part, One(1..)).then(|| Line::new("fmul", to, &[to.of(a), source]))
            })?,
            FABS if is_real && self.m.f.at(d.a).op == SUB && self.m.f.uses[d.a] == 1 => {
                let difference = Some(*self.m.f.at(d.a)).filter(Inst::floats)?;
                Line::new("fabd", to, &[to.of(difference.a), to.of(difference.b)])
            }
            ADD if is_real => {
                let [a, b] = [d.a, d.b].map(|it| self.source_of(to.of(it)));
                let lanes = [a.lane()?, b.lane()?];
                let of = if lanes[0] > lanes[1] { a.v } else { b.v };
                let is_pair = lanes[0] ^ lanes[1] == 1 && self.origin(a.v).0 == self.origin(b.v).0;
                let is_only = |it: V, lane: u32| lane == 0 || self.origin(it).1;
                if !is_pair || !is_only(d.a, lanes[0]) || !is_only(d.b, lanes[1]) {
                    return None;
                }
                let both = match lanes[0] / 2 {
                    0 => of,
                    half => self.lane(of, F64, half),
                };
                Line::new("faddp", to, &[Field::all(both, size, size * 2)])
            }
            I2F if d.ty == F32 && self.m.f.at(d.a).op == ZEXT && self.m.f.uses[d.a] == 1 => {
                let low = self.m.f.at(d.a).a;
                let from = self.real_for(low).or_else(|| self.read_as_real(low))?;
                Line::new("ucvtf", to, &[to.of(from)])
            }
            I2F | U2F if is_real && size_of(self.m.f.ty(d.a)) == size => {
                let name = if d.op == I2F { "scvtf" } else { "ucvtf" };
                let from = self.real_for(d.a).or_else(|| self.read_as_real(d.a))?;
                Line::new(name, to, &[to.of(from)])
            }
            BITCAST if d.ty <= I64 => {
                let source = self.source_of(to.of(d.a));
                let lane = source.lane().filter(|&it| it != 0)?;
                return Some(self.lane(source.v, d.ty, lane));
            }
            BITCAST if is_real && self.m.f.ty(d.a) + 2 == d.ty => return self.real_for(d.a),
            _ => return None,
        };
        self.make(d.ty, &line)
    }
    /// What is written, without a detour.
    fn real_to_store(&mut self, store: V) -> Option<V> {
        let (f, d) = (&*self.m.f, *self.m.f.at(store));
        let is_plain = d.op == STORE && d.fl & (VOLATILE | IN_ORDER) == 0;
        if !is_plain || d.x != f.ty(d.b) || d.x > I64 || f.uses[d.b] != 1 {
            return None;
        }
        self.real_for(d.b)
    }
}

/// Uses have been counted. A sweep has to follow.
pub(in crate::opt) fn join_instructions(
    f: &mut Func,
    c: &Cfg,
    world: &World<'_>,
    (patterns, encoder): (&mut Patterns, &mut Encoder),
) -> bool {
    f.find_ranks(c);
    let (m, of_program) = (Maker::of(f, patterns), &world.link.patterns);
    let mut it = Joiner {
        m,
        of_program,
        encoder,
    };
    let mut has_changed = false;
    for v in 1..it.m.f.first_uncounted {
        if it.m.f.uses[v] == 0 || !it.m.f.at(v).floats() || !may!(it.m.f, "join {v}") {
            continue;
        }
        let better = match it.line(v) {
            Some(line) => (it.improved(line, v)).and_then(|line| it.make(it.m.f.ty(v), &line)),
            None => it.with_lanes(v),
        };
        if let Some(better) = better {
            it.m.f.replace(v, better);
            has_changed = true;
        }
    }
    for &b in &c.order {
        for i in 0..it.m.f.block(b).insts.len() {
            let v = it.m.f.block(b).insts[i];
            if may!(it.m.f, "join {v}")
                && let Some(value) = it.real_to_store(v)
            {
                let d = &mut it.m.f.insts[v];
                (d.b, d.x, has_changed) = (value, d.x + 2, true);
            }
        }
    }
    has_changed
}
