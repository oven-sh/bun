use super::expr::{Operator, Part, Value, parse_number};
use super::macros::Block;
use super::text::Text;
use super::x64::Syntax;
use super::*;
use crate::decl::usual_name_on_macos;
use crate::object::Version;

fn has(flags: &[u8], flag: u8) -> bool {
    bun_highway::narrow::index_of_char(flags, flag).is_some()
}

/// The flags of ELF may be given as a number.
fn letters_for(flags: &[u8]) -> Vec<u8> {
    let (mut all, mut t) = (Vec::new(), Text(flags));
    while !t.0.is_empty() {
        all.extend(t.take_while(|c| !c.is_ascii_digit()));
        let number = parse_number(t.take_while(|c| c.is_ascii_hexdigit() || c == b'x'));
        let bits = [(1, b'w'), (2, b'a'), (4, b'x'), (0x400, b'T')].into_iter();
        all.extend(
            bits.filter(|it| number.unwrap_or(0) & it.0 != 0)
                .map(|it| it.1),
        );
    }
    all
}

/// The contents, and whether those are zeros.
fn usual_for(name: &[u8]) -> (Contents, bool) {
    let is = |start: &[u8]| {
        (name.strip_prefix(start)).is_some_and(|it| matches!(it, [] | [b'.' | b'$', ..]))
    };
    if is(b".text") || matches!(name, b".init" | b".fini" | b"__TEXT,__text") {
        (Contents::Code, false)
    } else if is(b".bss")
        || is(b".lbss")
        || is(b".noinit")
        || matches!(name, b"__DATA,__bss" | b"__DATA,__common")
    {
        (Contents::Data, true)
    } else if is(b".tdata") || is(b".tbss") || is(b".tls") || name.starts_with(b"__DATA,__thread") {
        (Contents::ForEachThread, false)
    } else if is(b".pdata") {
        (Contents::Functions, false)
    } else if name == b".eh_frame" {
        (Contents::Frames, false)
    } else if [
        &b".rodata"[..],
        b".rodata1",
        b".lrodata",
        b".rdata",
        b".xdata",
    ]
    .into_iter()
    .any(is)
        || name.starts_with(b"__TEXT,")
    {
        (Contents::Constants, false)
    } else if is(b".data")
        || (bun_highway::narrow::index_of_char(name, b',').is_some()
            && ![&b"__DWARF,"[..], b"__LD,", b"__LLVM,"]
                .iter()
                .any(|it| name.starts_with(it)))
        || [
            &b".data1"[..],
            b".ldata",
            b".persistent",
            b".init_array",
            b".fini_array",
            b".preinit_array",
            b".ctors",
            b".dtors",
            b".CRT",
        ]
        .into_iter()
        .any(is)
    {
        (Contents::Data, false)
    } else {
        (Contents::Ignored, false)
    }
}

fn section_on_macos(directive: &[u8]) -> Option<&'static [u8]> {
    Some(match directive {
        b".text" => b"__TEXT,__text",
        b".const" => b"__TEXT,__const",
        b".cstring" => b"__TEXT,__cstring",
        b".literal4" => b"__TEXT,__literal4",
        b".literal8" => b"__TEXT,__literal8",
        b".literal16" => b"__TEXT,__literal16",
        b".constructor" => b"__TEXT,__constructor",
        b".destructor" => b"__TEXT,__destructor",
        b".static_const" => b"__TEXT,__static_const",
        b".data" => b"__DATA,__data",
        b".bss" => b"__DATA,__bss",
        b".const_data" => b"__DATA,__const",
        b".static_data" => b"__DATA,__static_data",
        b".mod_init_func" => b"__DATA,__mod_init_func",
        b".mod_term_func" => b"__DATA,__mod_term_func",
        _ => return None,
    })
}

pub(super) fn parse_float(text: &[u8]) -> Option<f64> {
    let (is_negative, text) = match text {
        [sign @ (b'-' | b'+'), rest @ ..] => (*sign == b'-', rest),
        _ => (false, text),
    };
    let text = match text {
        [b'0', b'f' | b'F' | b'd' | b'D' | b'r' | b'R', rest @ ..] => rest,
        _ => text,
    };
    let value: f64 = core::str::from_utf8(text).ok()?.parse().ok()?;
    Some(if is_negative { -value } else { value })
}

fn from_base64(text: &[u8]) -> Option<Vec<u8>> {
    let (mut all, mut bits, mut count) = (Vec::new(), 0u32, 0);
    for &c in text.iter().filter(|c| !matches!(c, b'"' | b'=')) {
        let digit = match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            _ => return None,
        };
        (bits, count) = (bits << 6 | digit as u32, count + 6);
        if count >= 8 {
            count -= 8;
            all.push((bits >> count) as u8);
        }
    }
    Some(all)
}

impl Assembler {
    pub(super) fn switch_to(
        &mut self,
        name: &[u8],
        group: &[u8],
        subsection: i16,
        kind: (Contents, bool),
    ) {
        let same = (self.sections_named.entry([name, b"\n", group].concat())).or_default();
        let known = (same.iter().map(|&it| it as usize))
            .find(|&it| self.sections[it].subsection == subsection);
        let next = known.unwrap_or_else(|| {
            let kind = same.first().map_or(kind, |&it| {
                let it = &self.sections[it as usize];
                (it.contents, it.holds_zeros)
            });
            // The rest of the function comes behind the first one.
            let first =
                (same.iter().copied()).find(|&it| it != 0 || self.within != Within::Function);
            same.push(self.sections.len() as u32);
            self.sections.push(Section {
                name: name.to_vec(),
                subsection,
                first: first.unwrap_or(self.sections.len() as u32),
                contents: kind.0,
                holds_zeros: kind.1,
                group: group.to_vec(),
                bytes: Vec::new(),
                zeros: 0,
                align: if kind.0 == Contents::Code && self.target.arch == Arch::Arm64 {
                    4
                } else {
                    1
                },
                gaps: Vec::new(),
                suits_code: [0; 2],
                start: 0,
                literals: Vec::new(),
            });
            self.sections.len() - 1
        });
        self.previous = core::mem::replace(&mut self.current, next as u32);
    }

    pub(super) fn switch_to_usual(&mut self, name: &[u8]) {
        let on_macos = section_on_macos(name).filter(|_| self.target.system == System::MacOs);
        let name = on_macos.unwrap_or(name);
        self.switch_to(name, b"", 0, usual_for(name));
    }

    fn number_of_subsection(&mut self, t: &mut Text<'_>) -> Res<i16> {
        (self.number(t)?.try_into()).map_err(|_| "there is no such subsection".into())
    }

    fn subsection(&mut self, t: &mut Text<'_>) -> Res {
        let number = self.number_of_subsection(t)?;
        let it = self.section();
        let (name, group) = (it.name.clone(), it.group.clone());
        self.switch_to(&name, &group, number, (Contents::Ignored, false));
        Ok(())
    }

    fn named_section(&mut self, t: &mut Text<'_>) -> Res {
        let unquoted =
            |it: &'_ [u8]| -> Vec<u8> { it.iter().copied().filter(|&c| c != b'"').collect() };
        let mut name = unquoted(t.item());
        if self.target.system == System::MacOs {
            name = [&name, &b","[..], t.item()].concat();
            let (kind, attributes) = (t.item(), t.item());
            let mut usual = usual_for(&name);
            if bun_highway::narrow::memmem(attributes, b"instructions").is_some() {
                usual.0 = Contents::Code;
            }
            usual.1 |= kind == b"zerofill";
            if let Some(usual) = usual_name_on_macos(kind) {
                name = usual.to_vec();
            }
            t.take(usize::MAX);
            self.switch_to(&name, b"", 0, usual);
            return Ok(());
        }
        let mut subsection = 0;
        if !matches!(t.peek(), b'"' | b'#' | 0) {
            subsection = self.number_of_subsection(t)?;
            t.eat(b',');
        }
        let (mut kind, mut group) = (usual_for(&name), Vec::new());
        let on_windows = self.target.system == System::Windows;
        let is_for_tools = name.starts_with(b".debug") || name == b".drectve";
        if on_windows && kind.0 == Contents::Ignored && !is_for_tools {
            kind.0 = Contents::Data;
        }
        if t.peek() == b'"' {
            let flags = &letters_for(t.item())[..];
            let is_loaded = match on_windows {
                true => !(is_for_tools || has(flags, b'n') || has(flags, b'D') || has(flags, b'i')),
                false => has(flags, b'a'),
            };
            let of_contents = t.item();
            let adds_nothing = match kind.0 {
                Contents::Code => !has(flags, b'w'),
                Contents::Data => !has(flags, b'x') && !has(flags, b'T'),
                Contents::Constants => !has(flags, b'w') && !has(flags, b'x'),
                _ => false,
            };
            let contents = match kind.0 {
                usual if adds_nothing && !on_windows => usual,
                _ if !is_loaded => Contents::Ignored,
                special @ (Contents::ForEachThread | Contents::Functions | Contents::Frames) => {
                    special
                }
                _ if has(flags, b'T') => Contents::ForEachThread,
                _ if has(flags, b'x') => Contents::Code,
                _ if on_windows => match flags.iter().rfind(|it| has(b"rydsw", **it)) {
                    Some(b'r' | b'y') => Contents::Constants,
                    _ => Contents::Data,
                },
                _ if has(flags, b'w') => Contents::Data,
                _ => Contents::Constants,
            };
            kind = (
                contents,
                match on_windows {
                    true => has(flags, b'b'),
                    false if of_contents.is_empty() => kind.1,
                    false => of_contents.ends_with(b"nobits"),
                },
            );
            for flag in *b"Mo" {
                if has(flags, flag) {
                    t.item();
                }
            }
            if on_windows && of_contents != b"unique" {
                group = unquoted(t.item());
            } else if has(flags, b'G') {
                group = unquoted(t.item());
                if t.item() != b"comdat" {
                    group.clear();
                }
            } else if has(flags, b'?') {
                group.clone_from(&self.section().group);
            }
        }
        t.take(usize::MAX);
        if name.starts_with(b".gnu.linkonce.") {
            group.clone_from(&name);
        }
        self.switch_to(&name, &group, subsection, kind);
        Ok(())
    }

    fn for_each_symbol(&mut self, t: &mut Text<'_>, binding: Binding) -> Res {
        while !t.is_over() {
            let name = t.name()?;
            let symbol = self.symbol(name);
            let it = &mut self.symbols[symbol as usize];
            if it.binding != Binding::Weak {
                it.binding = binding;
            }
            if (it.binding, self.within) == (Binding::Global, Within::Unit)
                && matches!(it.meaning, Meaning::Unknown)
            {
                self.shared.global.insert(name.to_vec());
            }
            t.eat(b',');
        }
        Ok(())
    }

    fn name_version(&mut self, t: &mut Text<'_>) -> Res {
        let name = t.name()?;
        t.expect(b',')?;
        let whole = t.item();
        let (plain, version) = Version::of(whole);
        t.0 = &[];
        match version {
            Version::Default if plain == name => {}
            Version::Default => {
                let (alias, value) = (self.symbol(plain), Value::of_symbol(self.symbol(name)));
                let it = &mut self.symbols[alias as usize];
                (it.binding, it.meaning) = (Binding::Global, Meaning::Equal(value));
            }
            Version::Other => self.versions.push([name, whole].map(<[u8]>::to_vec)),
        }
        Ok(())
    }

    fn values(&mut self, t: &mut Text<'_>, size: u8, part: Option<Part>) -> Res {
        while !t.is_over() {
            if self.section().contents == Contents::Ignored {
                t.item();
                self.emit(&[0; 8][..size as usize])?;
                continue;
            }
            let value = self.expression(t)?;
            let part = part.unwrap_or(value.part);
            self.emit_value(Value { part, ..value }, size)?;
            self.end_of_data = Some(self.place());
            if !t.eat(b',') {
                break;
            }
        }
        Ok(())
    }

    fn for_each_item(&mut self, t: &mut Text<'_>, bytes_of: fn(&[u8]) -> Option<Vec<u8>>) -> Res {
        while !t.is_over() {
            self.emit(&bytes_of(t.item()).ok_or("bad number")?)?;
        }
        Ok(())
    }

    fn strings(
        &mut self,
        t: &mut Text<'_>,
        bytes_of_character: usize,
        ends_with_zero: bool,
    ) -> Res {
        while !t.is_over() {
            let mut all = t.string()?;
            while t.peek() == b'"' && ends_with_zero {
                all.extend(t.string()?);
            }
            all.extend(ends_with_zero.then_some(0));
            for c in all {
                self.emit(&(c as u64).to_le_bytes()[..bytes_of_character])?;
            }
            t.eat(b',');
        }
        Ok(())
    }

    pub(super) fn long_number(&mut self, text: &[u8]) -> Res<u128> {
        match parse_number(text).filter(|_| matches!(text, [b'0'..=b'9', ..])) {
            Some(number) => Ok(number),
            None => Ok(self.number(&mut Text(text))? as u128),
        }
    }

    /// Behind a comma, unless it is left out.
    fn optional_number(&mut self, t: &mut Text<'_>) -> Res<Option<i64>> {
        if !t.eat(b',') || matches!(t.peek(), b',' | 0) {
            return Ok(None);
        }
        self.number(t).map(Some)
    }

    fn alignment(&self, number: i64, is_power: bool) -> Res<u32> {
        let bytes = if is_power {
            1i64.unbounded_shl(number as u32)
        } else {
            number.max(1)
        };
        match (bytes as u64).is_power_of_two() && bytes as u64 <= 1 << 21 {
            true => Ok(bytes as u32),
            false => Err("bad alignment".into()),
        }
    }

    fn align_as_told(&mut self, t: &mut Text<'_>, is_power: bool, size: u8) -> Res {
        let number = if t.is_over() { 0 } else { self.number(t)? };
        let to = self.alignment(number, is_power)?;
        let (value, most) = (self.optional_number(t)?, self.optional_number(t)?);
        let is_code = self.section().contents == Contents::Code;
        let with = match value {
            None if is_code => Pattern::NoOperation,
            Some(0x90) if is_code && size == 1 && self.target.arch == Arch::X64 => {
                Pattern::NoOperation
            }
            _ => Pattern::Number {
                value: value.unwrap_or(0) as u64,
                size,
            },
        };
        let most = most.filter(|&it| it != 0);
        self.align(to, most.map_or(u32::MAX, |it| it as u32), with)
    }

    fn reserve(&mut self, name: &[u8], size: i64, align: u32) -> Res {
        self.align(align, u32::MAX, Pattern::Number { value: 0, size: 1 })?;
        self.label(name)?;
        self.repeat(
            Value::of_number(size),
            Pattern::Number { value: 0, size: 1 },
        )
    }

    fn common(&mut self, t: &mut Text<'_>, is_local: bool) -> Res {
        let name = t.name()?;
        t.eat(b',');
        let size = self.number(t)?;
        let is_power = match self.target.system {
            System::MacOs => true,
            System::Windows => !is_local,
            _ => false,
        };
        let align = match self.optional_number(t)? {
            Some(number) => self.alignment(number, is_power)?,
            None => (size.clamp(1, 16) as u32).next_power_of_two(),
        };
        let symbol = self.symbol(name);
        if !is_local && !self.declared_local.contains(&symbol) {
            let it = &mut self.symbols[symbol as usize];
            (it.meaning, it.binding) = (
                Meaning::Common {
                    size: size as u64,
                    align,
                },
                Binding::Global,
            );
            return Ok(());
        }
        let sections = (self.current, self.previous);
        self.switch_to_usual(b".bss");
        self.reserve(name, size, align)?;
        (self.current, self.previous) = sections;
        Ok(())
    }

    fn zero_fill(&mut self, t: &mut Text<'_>) -> Res {
        let (section, sections) = (
            [t.item(), b",", t.item()].concat(),
            (self.current, self.previous),
        );
        self.switch_to(&section, b"", 0, (Contents::Data, true));
        if !t.is_over() {
            let name = t.name()?;
            let size = self.optional_number(t)?.unwrap_or(0);
            let align = self.optional_number(t)?.unwrap_or(0);
            self.reserve(name, size, self.alignment(align, true)?)?;
        }
        (self.current, self.previous) = sections;
        Ok(())
    }

    pub(super) fn directive(&mut self, name: &[u8], t: &mut Text<'_>, reader: Reader<'_>) -> Res {
        let is_x64 = self.target.arch == Arch::X64;
        let on_macos = self.target.system == System::MacOs;
        let file = |t: &mut Text<'_>, reader: Reader<'_>| {
            let path = t.string()?;
            reader(&path).ok_or_else(|| format!("could not read \"{}\"", lossy(&path)))
        };
        match name {
            b".uleb128" | b".sleb128" | b".secrel32" | b".secidx"
                if self.section().contents == Contents::Ignored =>
            {
                t.take(usize::MAX);
            }
            b".byte" | b".dc.b" => {
                let (from, end_of_data) = (self.place(), self.end_of_data);
                self.values(t, 1, None)?;
                if end_of_data != Some(from) {
                    self.note_if_prefix(from);
                }
            }
            b".short" | b".hword" | b".value" | b".2byte" | b".dc.w" | b".dc" => {
                self.values(t, 2, None)?
            }
            b".word" => self.values(t, if is_x64 { 2 } else { 4 }, None)?,
            b".long" | b".int" | b".4byte" | b".dc.l" => self.values(t, 4, None)?,
            b".inst" => {
                self.begin_arm64_instruction()?;
                self.values(t, 4, None)?;
            }
            b".quad" | b".8byte" | b".xword" | b".dword" | b".dc.a" => self.values(t, 8, None)?,
            b".rva" => self.values(t, 4, Some(Part::FromStartOfProgram))?,
            b".octa" => {
                while !t.is_over() {
                    let number = self.long_number(t.item())?;
                    self.emit(&number.to_le_bytes())?;
                }
            }
            b".float" | b".single" | b".dc.s" => self.for_each_item(t, |it| {
                Some((parse_float(it)? as f32).to_le_bytes().to_vec())
            })?,
            b".double" | b".dc.d" => {
                self.for_each_item(t, |it| Some(parse_float(it)?.to_le_bytes().to_vec()))?
            }
            b".ascii" => self.strings(t, 1, false)?,
            b".asciz" | b".string" | b".string8" => self.strings(t, 1, true)?,
            b".string16" => self.strings(t, 2, true)?,
            b".string32" => self.strings(t, 4, true)?,
            b".string64" => self.strings(t, 8, true)?,
            b".base64" => self.for_each_item(t, from_base64)?,
            b".uleb128" | b".sleb128" => {
                while !t.is_over() {
                    let value = self.expression(t)?;
                    self.leb128(value, name == b".sleb128")?;
                    t.eat(b',');
                }
            }
            b".skip" | b".space" | b".zero" | b".ds" | b".ds.b" | b".ds.w" | b".ds.l" | b".dcb"
            | b".dcb.b" | b".dcb.w" | b".dcb.l" => {
                let size = match name {
                    [.., b'.', b'l'] => 4,
                    [.., b'.', b'w'] | b".ds" | b".dcb" => 2,
                    _ => 1,
                };
                let count = self.expression(t)?;
                let value = self.optional_number(t)?.unwrap_or(0) as u64;
                self.repeat(count, Pattern::Number { value, size })?;
            }
            b".nop" => {
                let bytes = if t.is_over() { 1 } else { self.number(t)? };
                for _ in (0..bytes.clamp(1, 1 << 20)).step_by(if is_x64 { 1 } else { 4 }) {
                    self.statements(b"nop", reader)?;
                }
            }
            b".nops" => {
                let count = self.expression(t)?;
                self.optional_number(t)?;
                self.repeat(count, Pattern::NoOperation)?;
            }
            b".fill" => {
                let count = self.expression(t)?;
                let size = self.optional_number(t)?.unwrap_or(1).clamp(0, 8) as u8;
                let value = match self.optional_number(t)?.unwrap_or(0) {
                    value if self.target.is_linux() => value as u32 as u64,
                    value => value as u64,
                };
                self.repeat(count, Pattern::Number { value, size })?;
            }
            b".org" => {
                let end = self.expression(t)?;
                let value = self.optional_number(t)?.unwrap_or(0);
                self.fill_up_to(end, value as u64)?;
            }
            b".align" => self.align_as_told(t, !is_x64 || on_macos, 1)?,
            b".p2align" => self.align_as_told(t, true, 1)?,
            b".prefalign" => {
                self.align_as_told(&mut Text(Text(t.take(usize::MAX)).item()), true, 1)?
            }
            b".p2alignw" => self.align_as_told(t, true, 2)?,
            b".p2alignl" => self.align_as_told(t, true, 4)?,
            b".balign" => self.align_as_told(t, false, 1)?,
            b".balignw" => self.align_as_told(t, false, 2)?,
            b".balignl" => self.align_as_told(t, false, 4)?,
            b".incbin" => {
                let bytes = file(t, reader)?;
                let from = self.optional_number(t)?.unwrap_or(0) as usize;
                let rest = bytes.get(from..).ok_or("the file is not that long")?;
                let count = self
                    .optional_number(t)?
                    .map_or(rest.len(), |it| it as usize);
                self.emit(rest.get(..count).ok_or("the file is not that long")?)?;
            }
            b".include" => {
                self.nested(&without_marks(file(t, reader)?), reader)?;
                self.leaves_macro &= self.levels != 0;
            }

            b".text" | b".data" | b".bss" => {
                self.switch_to_usual(name);
                if !t.is_over() {
                    let previous = self.previous;
                    self.subsection(t)?;
                    self.previous = previous;
                }
            }
            b".section" => self.named_section(t)?,
            b".pushsection" => {
                self.pushed.push([self.current, self.previous]);
                self.named_section(t)?;
            }
            b".popsection" => {
                [self.current, self.previous] =
                    self.pushed.pop().ok_or("there is no .pushsection")?
            }
            b".previous" => core::mem::swap(&mut self.current, &mut self.previous),
            b".subsection" => self.subsection(t)?,
            b".struct" | b".offset" => {
                let (start, name) = (self.number(t)?, format!("\n{}", self.sections.len()));
                self.switch_to(name.as_bytes(), b"", 0, (Contents::Ignored, true));
                self.absolute = Some((self.current, start));
            }
            b".zerofill" => self.zero_fill(t)?,
            b".linkonce" => {
                let group = [&[ONCE][..], &self.section().name].concat();
                self.section().group = group;
                t.take(usize::MAX);
            }
            b".ltorg" | b".pool" => self.place_literals()?,

            b".globl" | b".global" | b".private_extern" => {
                self.for_each_symbol(t, Binding::Global)?
            }
            b".weak" | b".weak_definition" | b".weak_reference" | b".weak_def_can_be_hidden" => {
                self.for_each_symbol(t, Binding::Weak)?
            }
            b".local" => {
                while !t.is_over() {
                    let symbol = self.symbol(t.name()?);
                    self.declared_local.push(symbol);
                    t.eat(b',');
                }
            }
            b".comm" => self.common(t, false)?,
            b".lcomm" => self.common(t, true)?,
            b".set" | b".equ" | b".equiv" | b".eqv" => {
                let symbol = t.name()?;
                t.expect(b',')?;
                if name == b".equiv" && self.is_defined(symbol) {
                    return Err(format!("\"{}\" is defined twice", lossy(symbol)));
                }
                match name {
                    b".eqv" => self.assign_text(symbol, t)?,
                    _ => self.assign(symbol, t)?,
                }
            }
            b".weakref" => {
                let alias = self.symbol_to_define(t.name()?)?;
                t.expect(b',')?;
                let (to, reference) = (self.symbol(t.name()?), self.nameless(Meaning::Unknown));
                let name = self.symbols[to as usize].name;
                let it = &mut self.symbols[reference as usize];
                (it.name, it.binding) = (name, Binding::Weak);
                self.symbols[alias as usize].meaning = Meaning::Equal(Value::of_symbol(reference));
                self.weak_references.push([reference, to]);
            }
            b".symver" => self.name_version(t)?,
            b".linker_option" => {
                let first = t.string()?;
                if let Some(library) = first.strip_prefix(b"-l") {
                    self.libraries.push(library.to_vec());
                } else if first == b"-framework" && t.eat(b',') {
                    self.libraries
                        .push([&t.string()?, &b".framework"[..]].concat());
                }
                t.take(usize::MAX);
            }

            b".macro" => self.begin_block(Block::Macro, t),
            b".rept" | b".rep" => {
                let count = self.number(t)?.max(0) as u64;
                self.begin_block(Block::Repeated(count), t);
            }
            b".irp" | b".irep" => self.begin_block(Block::ForEachArgument, t),
            b".irpc" | b".irepc" => self.begin_block(Block::ForEachCharacter, t),
            b".exitm" => self.leaves_macro = self.levels != 0,
            b".purgem" => self.purge_macro(t.name()?),
            b".altmacro" | b".noaltmacro" => self.shared.alternate_macros = name == b".altmacro",
            b".end" => self.is_over = true,
            b".err" | b".abort" => return Err("error".into()),
            b".error" => {
                return Err(if t.is_over() {
                    "error".into()
                } else {
                    lossy(&t.string()?)
                });
            }

            b".intel_syntax" | b".att_syntax" if is_x64 => {
                self.shared.x64.syntax = match (name == b".intel_syntax", t.word()) {
                    (true, _) => Syntax::Intel,
                    (false, b"noprefix") => Syntax::AttWithoutPrefixes,
                    (false, _) => Syntax::Att,
                };
            }
            b".unreq" if !is_x64 => self.name_arm64_register(&t.word().to_ascii_lowercase(), None),
            b".reloc" if bun_highway::narrow::memmem(t.0, b"_NONE").is_some() => {
                t.take(usize::MAX);
            }
            b".code16" | b".code32" | b".code16gcc" | b".tbss" | b".reloc" | b".secrel32"
            | b".secidx" | b".tlsdesccall" | b".dtpreldword" | b".indirect_symbol" => {
                return Err("unsupported".into());
            }
            b".type"
                if bun_highway::narrow::memmem(t.0, b"indirect_function").is_some()
                    || bun_highway::narrow::memmem(t.0, b"STT_GNU_IFUNC").is_some() =>
            {
                return Err("unsupported".into());
            }
            b".type"
            | b".size"
            | b".hidden"
            | b".protected"
            | b".internal"
            | b".extern"
            | b".def"
            | b".scl"
            | b".endef"
            | b".file"
            | b".ident"
            | b".loc"
            | b".line"
            | b".version"
            | b".arch"
            | b".arch_extension"
            | b".cpu"
            | b".code64"
            | b".addrsig"
            | b".addrsig_sym"
            | b".cg_profile"
            | b".subsections_via_symbols"
            | b".build_version"
            | b".macosx_version_min"
            | b".ios_version_min"
            | b".macros_on"
            | b".data_region"
            | b".end_data_region"
            | b".loh"
            | b".variant_pcs"
            | b".no_dead_strip"
            | b".alt_entry"
            | b".desc"
            | b".reference"
            | b".lazy_reference"
            | b".cold"
            | b".warning"
            | b".print"
            | b".func"
            | b".endfunc"
            | b".stabs"
            | b".stabn"
            | b".stabd"
            | b".list"
            | b".nolist"
            | b".title"
            | b".sbttl"
            | b".psize"
            | b".eject"
            | b".gnu_attribute"
            | b".aeabi_subsection"
            | b".aeabi_attribute"
            | b".safeseh"
            | b".symidx" => {
                t.take(usize::MAX);
            }
            _ if name.starts_with(b".cfi_") || name.starts_with(b".cv_") => {
                t.take(usize::MAX);
            }
            _ if name.starts_with(b".seh_") => self.describe_frame(&name[5..], t)?,
            _ if on_macos && section_on_macos(name).is_some() => self.switch_to_usual(name),
            _ if self.conditional(name, t)? => {}
            _ => return Err("unknown directive".into()),
        }
        Ok(())
    }

    pub(super) fn fill_up_to(&mut self, end: Value, value: u64) -> Res {
        let with = Pattern::Number { value, size: 1 };
        let start = Place {
            section: self.section().first,
            gaps: 0,
            offset: 0,
        };
        let (start, here) = (
            self.nameless(Meaning::Label(start)),
            self.nameless(self.here()),
        );
        let end = match end.known() {
            Some(number) if !matches!(self.here(), Meaning::Equal(_)) => Value {
                plus: start,
                ..Value::of_number(number)
            },
            _ => end,
        };
        let here = self.resolve(Value::of_symbol(here));
        let count = self.combine(Operator::Subtract, end, here);
        match count.known() {
            Some(..0) => Err("this lies behind".into()),
            _ => self.repeat(count, with),
        }
    }
}
