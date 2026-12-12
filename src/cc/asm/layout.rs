//! Where labels come to lie, and what is left for the linker.
use super::expr::{Part, Value};
use super::*;
use crate::object::{Assembled, OwnSection, OwnSymbol, Pending, Place as PlaceInObject};
use bun_sort::SortByNumber;

const MOST_LOOKS_AT_GAPS: usize = 100_000_000;
const ROUNDS_TO_SHRINK: usize = 20;

fn fits(number: i64, bits: u32) -> bool {
    number >> (bits - 1) == number >> 63
}

fn leb128(mut number: i64, is_signed: bool) -> Vec<u8> {
    let mut all = Vec::new();
    loop {
        let byte = number as u8 & 0x7f;
        number = if is_signed {
            number >> 7
        } else {
            (number as u64 >> 7) as i64
        };
        let is_last = number == -((is_signed && byte & 0x40 != 0) as i64);
        all.push(byte | (!is_last as u8) << 7);
        if is_last {
            return all;
        }
    }
}

fn fill(bytes: &mut Vec<u8>, size: usize, with: Pattern, arch: Arch) {
    let end = bytes.len() + size;
    match (with, arch) {
        (Pattern::Number { value: 0, .. } | Pattern::Number { size: 0, .. }, _) => {}
        (Pattern::Number { value, size: unit }, _) => {
            let unit = &value.to_le_bytes()[..unit as usize];
            bytes.extend(unit.iter().cycle().take(size));
        }
        (Pattern::NoOperation, Arch::X64) => {
            while bytes.len() < end {
                bytes.extend(x64::no_operation(end - bytes.len()));
            }
        }
        (Pattern::NoOperation, Arch::Arm64) => {
            bytes.resize(bytes.len() + size % 4, 0);
            bytes.extend(arm64::NOP.to_le_bytes().iter().cycle().take(size & !3));
        }
    }
    bytes.resize(end, 0);
}

fn bytes_to_align(offset: u64, to: u32, most: u32) -> u32 {
    let bytes = (offset.wrapping_neg() & (to as u64 - 1)) as u32;
    if bytes > most { 0 } else { bytes }
}

impl Section {
    fn offset_of(&self, at: Place) -> u64 {
        let ahead = self.gaps[..at.gaps as usize]
            .last()
            .map_or(0, |it| it.total);
        self.start + at.offset as u64 + ahead
    }
    fn size(&self) -> u64 {
        self.bytes.len() as u64 + self.zeros as u64 + self.gaps.last().map_or(0, |it| it.total)
    }
}

impl Assembler {
    fn first_and_offset(&self, at: Place) -> (u32, u64) {
        let section = &self.sections[at.section as usize];
        (section.first, section.offset_of(at))
    }

    pub(super) fn distance(&self, from: u32, to: u32) -> Option<i64> {
        if from == to {
            return Some(0);
        }
        let meanings = [from, to].map(|it| self.symbols[it as usize].meaning);
        let [Meaning::Label(from), Meaning::Label(to)] = meanings else {
            return self.distance_at_file_scope(from, to);
        };
        if (from.section, from.gaps) == (to.section, to.gaps) {
            return Some(to.offset as i64 - from.offset as i64);
        }
        if !self.is_laid_out {
            return None;
        }
        let [from, to] = [from, to].map(|it| self.first_and_offset(it));
        (from.0 == to.0).then(|| to.1 as i64 - from.1 as i64)
    }

    fn distance_at_file_scope(&self, from: u32, to: u32) -> Option<i64> {
        match [from, to].map(|it| self.shared.names.get(self.name_of(it))) {
            [Some(Known::Label(from)), Some(Known::Label(to))]
                if (from.section, from.gaps) == (to.section, to.gaps)
                    && self.within == Within::Function =>
            {
                Some(to.offset as i64 - from.offset as i64)
            }
            _ => None,
        }
    }

    /// To what no other object can take the place of.
    pub(super) fn distance_from(&self, at: Place, to: Value) -> Option<i64> {
        let is_weak = self.symbols[to.plus as usize].binding == Binding::Weak;
        self.distance_at_present(at, to).filter(|_| !is_weak)
    }

    fn distance_at_present(&self, at: Place, to: Value) -> Option<i64> {
        let Meaning::Label(target_at) = self.symbols[to.plus as usize].meaning else {
            return None;
        };
        let [from, there] = [at, target_at].map(|it| self.first_and_offset(it));
        (to.minus == 0 && to.part == Part::All && from.0 == there.0)
            .then(|| to.number.wrapping_add(there.1 as i64 - from.1 as i64))
    }

    fn fill_now(&mut self, size: u64, with: Pattern) -> Res {
        self.check_room(size)?;
        let arch = self.target.arch;
        let it = self.section();
        match it.holds_zeros {
            true => it.zeros += size as u32,
            false => fill(&mut it.bytes, size as usize, with, arch),
        }
        Ok(())
    }

    pub(super) fn align(&mut self, to: u32, most: u32, with: Pattern) -> Res {
        if let Meaning::Equal(here) = self.here() {
            return self.fill_now(bytes_to_align(here.number as u64, to, most) as u64, with);
        }
        let at = self.place();
        self.section().align = self.section().align.max(to);
        if at.gaps == 0 && self.section().subsection == 0 {
            return self.fill_now(bytes_to_align(at.offset as u64, to, most) as u64, with);
        }
        self.leave_gap(0, Filling::Alignment { to, most, with });
        if to >= 4 && most >= to {
            self.section().suits_code = [at.gaps + 1, at.offset];
        }
        Ok(())
    }

    pub(super) fn align_instruction(&mut self) -> Res {
        let (at, [gaps, offset]) = (self.place(), self.section().suits_code);
        let zeros = Pattern::Number { value: 0, size: 1 };
        self.section().align = self.section().align.max(4);
        match offset.wrapping_sub(at.offset) & 3 {
            _ if self.section().contents != Contents::Code => Ok(()),
            _ if gaps != at.gaps => self.align(4, u32::MAX, zeros),
            bytes => self.fill_now(bytes as u64, zeros),
        }
    }

    fn bytes_of(count: i64, with: Pattern) -> u64 {
        let unit = match with {
            Pattern::Number { size, .. } => size,
            Pattern::NoOperation => 1,
        };
        (count.max(0) as u64).saturating_mul(unit as u64)
    }

    pub(super) fn repeat(&mut self, count: Value, with: Pattern) -> Res {
        if let Some(count) = count.known() {
            return self.fill_now(Self::bytes_of(count, with), with);
        }
        self.leave_gap(0, Filling::Repeated { count, with });
        Ok(())
    }

    pub(super) fn leb128(&mut self, value: Value, is_signed: bool) -> Res {
        if let Some(number) = value.known() {
            return self.emit(&leb128(number, is_signed));
        }
        self.leave_gap(1, Filling::Leb128 { value, is_signed });
        Ok(())
    }

    /// For `ldr x0, =value`. Returns its label.
    pub(super) fn literal(&mut self, value: Value, size: u8) -> u32 {
        let label = self.nameless(Meaning::Unknown);
        self.section().literals.push((label, value, size));
        label
    }

    pub(super) fn place_literals(&mut self) -> Res {
        for (label, value, size) in core::mem::take(&mut self.section().literals) {
            self.align(size as u32, u32::MAX, Pattern::Number { value: 0, size: 1 })?;
            self.symbols[label as usize].meaning = self.here();
            self.emit_value(value, size.min(8))?;
        }
        Ok(())
    }

    fn size_of_gap(&self, at: Place, gap: &Gap) -> u64 {
        match gap.filling {
            Filling::Alignment { .. } => gap.size as u64,
            Filling::Jump { condition, to } => match self.distance_from(at, self.resolve_use(to)) {
                Some(distance) if gap.size == 2 && fits(distance.wrapping_sub(2), 8) => 2,
                _ => 5 + condition.is_some() as u64,
            },
            Filling::Repeated { count, with } => {
                Self::bytes_of(self.resolve(count).known().unwrap_or(0), with)
            }
            Filling::Leb128 { value, is_signed } => {
                let number = self.resolve(value).known().unwrap_or(0);
                leb128(number, is_signed).len() as u64
            }
        }
    }

    /// Of the sections, those with the same name one behind another.
    fn order(&self) -> Vec<usize> {
        let mut order: Vec<usize> = (0..self.sections.len()).collect();
        order.sort_by_number(|&i| (self.sections[i].first, self.sections[i].subsection as i32));
        order
    }

    fn add_up(&mut self, order: &[usize]) -> Res {
        let (mut first, mut end) = (u32::MAX, 0u64);
        for &i in order {
            let it = &mut self.sections[i];
            if core::mem::replace(&mut first, it.first) != it.first {
                end = 0;
            }
            it.start = match it.subsection {
                0 => end.next_multiple_of(it.align as u64),
                _ => end,
            };
            let mut total = 0;
            for gap in &mut it.gaps {
                if let Filling::Alignment { to, most, .. } = gap.filling {
                    gap.size = bytes_to_align(it.start + gap.offset as u64 + total, to, most);
                }
                total += gap.size as u64;
                gap.total = total;
            }
            end = it.start + it.size();
            if end > MOST_BYTES as u64 {
                return Err("the section is too large".into());
            }
        }
        Ok(())
    }

    fn lay_out(&mut self, order: &[usize]) -> Res {
        self.is_laid_out = true;
        let gaps: usize = self.sections.iter().map(|it| it.gaps.len()).sum();
        for round in 0..(MOST_LOOKS_AT_GAPS / gaps.max(1)).clamp(1000, 100_000) {
            self.add_up(order)?;
            let mut is_settled = true;
            for section in 0..self.sections.len() {
                for i in 0..self.sections[section].gaps.len() {
                    let gap = &self.sections[section].gaps[i];
                    let at = Place {
                        section: section as u32,
                        gaps: i as u32,
                        offset: gap.offset,
                    };
                    let mut size = self.size_of_gap(at, gap).min(MOST_BYTES as u64 + 1) as u32;
                    if round >= ROUNDS_TO_SHRINK && matches!(gap.filling, Filling::Leb128 { .. }) {
                        size = size.max(gap.size);
                    }
                    is_settled &=
                        size == core::mem::replace(&mut self.sections[section].gaps[i].size, size);
                }
            }
            if is_settled {
                return Ok(());
            }
        }
        Err("the sizes of what has been assembled depend on each other".into())
    }

    fn fill_gap(&mut self, bytes: &mut Vec<u8>, at: Place) -> Res {
        let gap = &self.sections[at.section as usize].gaps[at.gaps as usize];
        let (size, origin) = (gap.size, gap.origin);
        self.origin = origin;
        let number = |value| self.resolve(value).known().ok_or("constant expected");
        match gap.filling {
            Filling::Alignment { with, .. } => fill(bytes, size as usize, with, self.target.arch),
            Filling::Repeated { count, with } => {
                number(count)?;
                fill(bytes, size as usize, with, self.target.arch);
            }
            Filling::Leb128 { value, is_signed } => {
                let number = number(value)?;
                let mut all = leb128(number, is_signed);
                all.resize(size as usize, (is_signed && number < 0) as u8 * 0x7f);
                all[..size as usize - 1]
                    .iter_mut()
                    .for_each(|it| *it |= 0x80);
                bytes.extend(all);
            }
            Filling::Jump {
                condition,
                to: value,
            } => {
                let (ahead, field) = x64::write_jump(bytes, condition, size == 2);
                let at = Place {
                    offset: at.offset + ahead,
                    ..at
                };
                self.blanks.push(Blank {
                    at,
                    field,
                    value,
                    origin,
                });
            }
        }
        Ok(())
    }

    fn contents_of(&mut self, section: usize, bytes: &mut Vec<u8>) -> Res {
        let own = core::mem::take(&mut self.sections[section].bytes);
        let mut from = 0;
        for i in 0..self.sections[section].gaps.len() {
            let offset = self.sections[section].gaps[i].offset;
            bytes.extend(&own[from..offset as usize]);
            from = offset as usize;
            self.fill_gap(
                bytes,
                Place {
                    section: section as u32,
                    gaps: i as u32,
                    offset,
                },
            )?;
        }
        bytes.extend(&own[from..]);
        Ok(())
    }

    fn unknown(&self, symbol: u32) -> String {
        match self.name_of(symbol) {
            [] => "this is no address, or a label is missing".into(),
            name => format!("\"{}\" is not defined", lossy(name)),
        }
    }

    pub(super) fn is_private(&self, name: &[u8]) -> bool {
        match self.target.system {
            System::MacOs => matches!(name, [b'L' | b'l', ..]),
            _ => name.starts_with(b".L"),
        }
    }

    fn describe(&self, symbol: u32, into: &mut Output) -> Res<usize> {
        if let Some(known) = into.index_of[symbol as usize].checked_sub(1) {
            return Ok(known as usize);
        }
        let (it, name) = (&self.symbols[symbol as usize], self.name_of(symbol));
        let mut binding = it.binding;
        let place = match it.meaning {
            Meaning::Label(at) => {
                let (first, offset) = self.first_and_offset(at);
                PlaceInObject::In {
                    section: first as usize,
                    offset,
                }
            }
            Meaning::Common { size, align } => PlaceInObject::Common { size, align },
            Meaning::Unknown
                if name.is_empty() || (self.is_private(name) && self.within == Within::File) =>
            {
                return Err(self.unknown(symbol));
            }
            Meaning::Unknown if name[0] == GIVEN && self.within == Within::Function => {
                let number = expr::parse_number(&name[2..]).unwrap_or(0) as u32;
                match name[1] {
                    b'g' => PlaceInObject::InProgram(number, 0),
                    b'l' => PlaceInObject::OfLabel(number),
                    _ => PlaceInObject::OfOperand(number),
                }
            }
            Meaning::Unknown => {
                binding = if binding == Binding::Weak {
                    binding
                } else {
                    Binding::Global
                };
                PlaceInObject::Undefined
            }
            Meaning::Equal(_) | Meaning::Computed(..) => {
                let value = self.resolve(Value::of_symbol(symbol));
                match (value.known(), self.symbols[value.plus as usize].meaning) {
                    (Some(number), _) => PlaceInObject::Absolute(number as u64),
                    _ if value.minus != 0 || value.plus == symbol => {
                        return Err(self.unknown(symbol));
                    }
                    (_, Meaning::Label(at)) => {
                        let (first, offset) = self.first_and_offset(at);
                        let offset = offset.wrapping_add_signed(value.number);
                        PlaceInObject::In {
                            section: first as usize,
                            offset,
                        }
                    }
                    (_, Meaning::Unknown) => {
                        PlaceInObject::SameAs(self.describe(value.plus, into)?, value.number)
                    }
                    _ => return Err(self.unknown(symbol)),
                }
            }
        };
        let prefix = self.target.prefix_of_labels();
        // Portable code has both, of which C means the other one.
        let is_defined =
            |symbol: u32| !matches!(self.symbols[symbol as usize].meaning, Meaning::Unknown);
        if !name.starts_with(prefix) && binding != Binding::Local && is_defined(symbol) {
            let other = self.table[self.entry_for(&[prefix, name].concat())];
            if other != 0 && is_defined(other) {
                binding = Binding::Local;
            }
        }
        let mut name = match name {
            [GIVEN, ..] => Vec::new(),
            _ => name.strip_prefix(prefix).unwrap_or(name).to_vec(),
        };
        if let (Some(number @ 1..), Binding::Local) = (self.assignments.get(&symbol), it.binding) {
            name.extend(format!("\n{number}").bytes());
        }
        into.object.symbols.push(OwnSymbol {
            name,
            binding,
            place,
        });
        into.index_of[symbol as usize] = into.object.symbols.len() as u32;
        Ok(into.object.symbols.len() - 1)
    }

    fn fill_in(&self, blank: &Blank, into: &mut Output) -> Res {
        let (section, offset) = self.first_and_offset(blank.at);
        let mut value = self.resolve_use(blank.value);
        let mut field = blank.field;
        if field == Field::NumberOrAddress && value.known().is_none() {
            x64::load_address(
                &mut into.object.sections[section as usize].bytes[offset as usize - 3..],
            );
            field = Field::Operand32 {
                ahead: 3,
                behind: 4,
                spare: 0,
            };
        }
        if let (
            Field::Operand32 {
                spare: spare @ 1.., ..
            },
            Some(_),
        ) = (field, value.known())
        {
            let ahead = &mut into.object.sections[section as usize].bytes[..offset as usize];
            x64::make_address_fixed(&mut ahead[offset as usize - spare as usize..]);
        }
        let behind = match field {
            Field::Operand32 { behind, .. } => behind as i64,
            Field::Branch32 => 4,
            Field::Branch8 => 1,
            _ => 0,
        };
        let write = |into: &mut Output, number: i64, size: usize| {
            let bytes = &mut into.object.sections[section as usize].bytes;
            let room = bytes
                .get_mut(offset as usize..offset as usize + size)
                .ok_or("this holds nothing but zeros")?;
            room.copy_from_slice(&number.to_le_bytes()[..size]);
            match size == 8 || fits(number, size as u32 * 8 + 1) {
                true => Ok(()),
                false => Err(format!("{number} does not fit")),
            }
        };
        let distance = match field {
            Field::Branch8 => self.distance_at_present(blank.at, self.resolve(value)),
            _ => self.distance_from(blank.at, value),
        };
        let distance = distance.map(|it| it.wrapping_sub(behind));
        let (mut kind, mut is_indirect) = match (field, value.known(), distance) {
            (Field::Bytes(size), Some(number), _) => return write(into, number, size as usize),
            (Field::Operand32 { .. } | Field::NumberOrAddress, Some(number), _) => {
                return write(into, number, 4);
            }
            (_, Some(_), _) => return Err("unsupported: a fixed address".into()),
            (Field::Operand32 { .. } | Field::Branch32, _, Some(distance)) => {
                return write(into, distance, 4);
            }
            (Field::Branch8, _, Some(distance)) if fits(distance, 8) => {
                return write(into, distance, 1);
            }
            (Field::Branch8, ..) => return Err("the target is out of reach".into()),
            (Field::Bytes(8), ..) => (Kind::Address64, false),
            (Field::Bytes(4), ..) if value.part == Part::FromStartOfProgram => {
                (Kind::Offset32, false)
            }
            (Field::Bytes(4), ..) => (Kind::Address32, false),
            (Field::Bytes(_) | Field::NumberOrAddress, ..) => {
                return Err("constant expected".into());
            }
            (Field::Operand32 { .. }, ..) if value.part == Part::Word => (Kind::Near32, true),
            (Field::Operand32 { ahead, .. }, ..) => {
                // Tells the linker where the instruction starts.
                let place = PlaceInObject::In {
                    section: section as usize,
                    offset: offset - ahead as u64,
                };
                into.object.symbols.push(OwnSymbol {
                    name: Vec::new(),
                    binding: Binding::Local,
                    place,
                });
                (Kind::Operand32, false)
            }
            (Field::Branch32, ..) => (Kind::Branch32, false),
            (Field::OfInstruction(kind), _, Some(distance))
                if !matches!(
                    kind,
                    Kind::Page21 | Kind::OffsetInPage | Kind::OffsetInTable
                ) =>
            {
                let bytes = &mut into.object.sections[section as usize].bytes;
                return arm64::aim(&mut bytes[offset as usize..], kind, distance);
            }
            (Field::OfInstruction(kind), ..) => (kind, false),
        };
        is_indirect |= matches!(
            value.part,
            Part::Word | Part::PageOfWord | Part::OffsetOfWordInPage | Part::OffsetOfWordInTable
        );
        value.number = value.number.wrapping_sub(behind);
        let relocate = |into: &mut Output, kind, is_indirect, symbol, addend| {
            let symbol = self.describe(symbol, into)?;
            let pending = Pending {
                offset,
                kind,
                is_indirect,
                symbol,
                addend,
            };
            into.object.sections[section as usize]
                .relocations
                .push(pending);
            Ok(())
        };
        if value.minus != 0 {
            let is_long = match kind {
                Kind::Address32 | Kind::Address64 if value.plus != 0 => kind == Kind::Address64,
                _ => return Err("this is no address".into()),
            };
            match self.distance_from(blank.at, Value::of_symbol(value.minus)) {
                Some(distance) => {
                    value.number = value.number.wrapping_sub(distance);
                    kind = if is_long {
                        Kind::Distance64
                    } else {
                        Kind::Near32
                    };
                }
                None => {
                    write(into, value.number, if is_long { 8 } else { 4 })?;
                    value.number = 0;
                    let subtract = if is_long {
                        Kind::Subtract64
                    } else {
                        Kind::Subtract32
                    };
                    relocate(into, subtract, false, value.minus, 0)?;
                    kind = if is_long { Kind::Add64 } else { Kind::Add32 };
                }
            }
        } else if kind == Kind::Address32 && is_indirect {
            kind = Kind::Near32;
            let to_end = 4 * (self.target.system == System::MacOs) as i64;
            value.number = value.number.wrapping_sub(to_end);
        }
        relocate(into, kind, is_indirect, value.plus, value.number)
    }

    /// On Windows a symbol stands for it, which other files have to see.
    fn name_of_group(&mut self, group: &[u8]) -> Vec<u8> {
        if group.is_empty() || self.target.system != System::Windows {
            return group.to_vec();
        }
        let leader = match group {
            // MinGW tells by the name what belongs to a function.
            [
                ONCE,
                b'.',
                b'p' | b'x',
                b'd',
                b'a',
                b't',
                b'a',
                b'$',
                function @ ..,
            ] => {
                return self.name_of_group(&[&[ONCE][..], b".text$", function].concat());
            }
            [ONCE, ..] => self.first_in_group.get(group).map_or(0, |&it| it),
            _ => self.symbol(group),
        };
        match self.symbols[leader as usize].binding {
            Binding::Local => Vec::new(),
            _ => self.name_of(leader).to_vec(),
        }
    }

    /// What has turned out to be a number.
    fn share_distances(&mut self) {
        for symbol in Vec::from_iter(self.assignments.keys().copied()) {
            let name = self.name_of(symbol).to_vec();
            if let Meaning::Equal(value) = self.symbols[symbol as usize].meaning
                && let Some(number) = value.known()
                && self.table[self.entry_for(&name)] == symbol
            {
                self.share(&name, Known::Number(number));
            }
        }
    }

    fn take_numbers_from_functions(&mut self) {
        for symbol in 1..self.symbols.len() {
            if let Meaning::Unknown = self.symbols[symbol].meaning
                && let Some(&Known::Number(it)) = self.shared.names.get(self.name_of(symbol as u32))
            {
                self.symbols[symbol].meaning = Meaning::Equal(Value::of_number(it));
            }
        }
    }

    pub(super) fn finish(&mut self) -> Res<Assembled> {
        if self.collected.is_some() {
            return Err("there is no .endm or .endr".into());
        } else if !self.conditions.is_empty() {
            return Err("there is no .endif".into());
        }
        let last = core::mem::take(&mut self.ahead_of_comment);
        self.statements(&last, &mut |_| None)?;
        for &[reference, to] in &self.weak_references {
            if !matches!(self.symbols[to as usize].meaning, Meaning::Unknown) {
                let it = &mut self.symbols[reference as usize];
                (it.name, it.binding) = ([0; 2], Binding::Local);
                it.meaning = Meaning::Equal(Value::of_symbol(to));
            }
        }
        for section in 0..self.sections.len() {
            self.current = section as u32;
            let are_in_the_way = self.within == Within::Function
                && section == 0
                && !self.section().literals.is_empty();
            if are_in_the_way {
                self.read(b"b 987654321f\n", &mut |_| None)?;
            }
            self.place_literals()?;
            if are_in_the_way {
                self.read(b".balign 4\n987654321:\n", &mut |_| None)?;
            }
        }
        if self.within == Within::Unit {
            self.take_numbers_from_functions();
        }
        self.settle_numbers();
        let order = self.order();
        self.lay_out(&order)?;
        self.settle_numbers();
        self.share_distances();
        self.check_descriptions_of_frames()?;
        self.encode_what_was_late()?;

        let mut output = Output {
            object: Assembled::default(),
            index_of: Vec::new(),
        };
        output.object.libraries = core::mem::take(&mut self.libraries);
        output.object.versions = core::mem::take(&mut self.versions);
        output.object.alternates = core::mem::take(&mut self.alternates);
        for i in 0..self.sections.len() {
            let group = core::mem::take(&mut self.sections[i].group);
            let (group, it) = (self.name_of_group(&group), &self.sections[i]);
            output.object.sections.push(OwnSection {
                name: it.name.clone(),
                contents: if it.first as usize == i {
                    it.contents
                } else {
                    Contents::Ignored
                },
                bytes: Vec::new(),
                size: 0,
                align: 1,
                group,
                relocations: Vec::new(),
            });
        }
        output.index_of.resize(self.symbols.len(), 0);
        for i in order {
            let it = &self.sections[i];
            let whole = &mut output.object.sections[it.first as usize];
            (whole.size, whole.align) = (it.start + it.size(), whole.align.max(it.align as u64));
            if !it.holds_zeros && (it.contents != Contents::Ignored || it.name == b".drectve") {
                let with = match it.contents {
                    Contents::Code => Pattern::NoOperation,
                    _ => Pattern::Number { value: 0, size: 1 },
                };
                let room = it.start as usize - whole.bytes.len();
                fill(&mut whole.bytes, room, with, self.target.arch);
                self.contents_of(i, &mut whole.bytes)?;
            }
        }
        for blank in core::mem::take(&mut self.blanks) {
            self.origin = blank.origin;
            if self.sections[blank.at.section as usize].contents != Contents::Ignored {
                self.fill_in(&blank, &mut output)?;
            }
        }
        for symbol in 1..self.symbols.len() as u32 {
            let it = &self.symbols[symbol as usize];
            let is_for_c = it.name[1] != 0
                && match it.meaning {
                    Meaning::Label(_) => self.within != Within::File,
                    Meaning::Equal(_) if self.within != Within::File => {
                        let value = self.resolve(Value::of_symbol(symbol));
                        value.known().is_some() || (value.minus == 0 && value.plus != symbol)
                    }
                    Meaning::Unknown => self.within != Within::File && it.binding == Binding::Weak,
                    _ => false,
                };
            if is_for_c || (it.binding != Binding::Local && !matches!(it.meaning, Meaning::Unknown))
            {
                self.describe(symbol, &mut output)?;
            }
        }
        Ok(output.object)
    }
}

struct Output {
    object: Assembled,
    /// By symbol, one more than its index.
    index_of: Vec<u32>,
}
