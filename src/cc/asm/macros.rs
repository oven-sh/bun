use super::text::{Lower, Text, is_in_name, length_of_character, length_of_string};
use super::{Assembler, Condition, Former, MOST_BYTES, Reader, Res};
use super::{Within, put};
use crate::target::{Arch, System};
use crate::util::lossy;
use std::borrow::Cow;
use std::sync::Arc;

#[derive(PartialEq)]
enum Qualifier {
    None,
    Required,
    TakesRest,
}

struct Parameter {
    name: Vec<u8>,
    default: Vec<u8>,
    qualifier: Qualifier,
}

struct Definition {
    parameters: Vec<Parameter>,
    body: Vec<u8>,
}

#[derive(Clone)]
pub(super) struct Macro {
    definition: Arc<Definition>,
    uses: u32,
}

#[derive(Copy, Clone, PartialEq)]
pub(super) enum Block {
    Macro,
    Repeated(u64),
    ForEachArgument,
    ForEachCharacter,
}

/// Lines that wait for the end of their block.
pub(super) struct Collected {
    block: Block,
    head: Vec<u8>,
    body: Vec<u8>,
    depth: u32,
}

const MOST_NESTED_EXPANSIONS: u32 = 120;

fn is_operator(c: u8) -> bool {
    matches!(
        c,
        b'+' | b'-' | b'~' | b'/' | b'*' | b'=' | b'|' | b'^' | b'&' | b'!' | b'<' | b'>'
    )
}

#[derive(Copy, Clone)]
struct Dialect {
    is_of_gnu: bool,
    /// Parameters need no backslash.
    is_alternate: bool,
}

fn substitute(
    body: &[u8],
    pairs: &[(&[u8], &[u8])],
    [expansions, uses]: [u32; 2],
    dialect: Dialect,
) -> Vec<u8> {
    let (mut all, mut t) = (Vec::with_capacity(body.len() * 2), Text(body));
    let find = |name: &[u8]| pairs.iter().find(|it| it.0 == name).map(|it| it.1);
    let ends_name = |c: u8| match c {
        b'&' => dialect.is_alternate,
        _ => c == b'\'' && dialect.is_of_gnu,
    };
    let mut is_in_string = false;
    while let [c, ..] = *t.0 {
        if c == b'\\' {
            t.take(1);
            if t.0.starts_with(b"()") {
                t.take(2);
            } else if t.at(0) == b'(' && dialect.is_of_gnu {
                all.extend(&t.take_while(|c| c != b')')[1..]);
                t.take(1);
            } else if matches!(t.at(0), b'@' | b'+') {
                let number = if t.take(1) == b"@" { expansions } else { uses };
                all.extend(number.to_string().bytes());
            } else if let Some(value) = find(Text(t.0).take_while(is_in_name)) {
                t.take_while(is_in_name);
                t.take(ends_name(t.at(0)) as usize);
                all.extend(value);
            } else {
                all.push(c);
                all.extend(t.take((t.at(0) == b'"') as usize));
                all.extend(t.take_while(is_in_name));
            }
        } else if c == b'&' && dialect.is_of_gnu {
            let (whole, name) = (t.0, Text(&t.0[1..]).take_while(is_in_name));
            t.take(1 + name.len());
            t.take((t.at(0) == b'&') as usize);
            all.extend(find(name).unwrap_or(&whole[..whole.len() - t.0.len()]));
        } else if c == b'\'' && dialect.is_of_gnu && !is_in_string {
            all.extend(t.take(length_of_character(t.0)));
        } else if !dialect.is_alternate
            || !is_in_name(c)
            || (c.is_ascii_digit() && dialect.is_of_gnu)
        {
            is_in_string = (is_in_string != (c == b'"')) && c != b'\n';
            all.extend(t.take(1));
            if !dialect.is_alternate {
                all.extend(t.take_while(|c| !matches!(c, b'\\' | b'&' | b'\'' | b'"' | b'\n')));
            }
        } else {
            let word = t.take_while(is_in_name);
            let value = find(word);
            t.take((value.is_some() && ends_name(t.at(0))) as usize);
            all.extend(value.unwrap_or(word));
        }
    }
    all
}

pub(super) fn with_replacement(mut text: &[u8], old: &[u8], new: &[u8]) -> Vec<u8> {
    let mut all = Vec::with_capacity(text.len());
    while let Some(at) = bun_highway::narrow::memmem(text, old) {
        all.extend([&text[..at], new].into_iter().flatten());
        text = &text[at + old.len()..];
    }
    all.extend(text);
    all
}

/// GNU `as` drops the blanks that do not separate words, and makes numbers of characters, before it looks at a line.
fn as_gnu_reads(text: &[u8], arch: Arch) -> Vec<u8> {
    let is_in_word = |c: u8| {
        is_in_name(c)
            || (arch == Arch::X64 && matches!(c, b'*' | b'%' | b'-' | b'(' | b'[' | b'{' | b'}'))
    };
    let (mut all, mut t, mut last) = (Vec::with_capacity(text.len()), Text(text.trim_ascii()), 0);
    while let [c, ..] = *t.0 {
        match c {
            b'"' => all.extend(t.take(length_of_string(t.0))),
            b'\'' => all.extend(t.character().to_string().bytes()),
            b' ' | b'\t' => {
                let next = t.peek();
                let starts_word = is_in_word(next) || matches!(next, b'"' | b'\'' | b'\\');
                all.extend((starts_word && (is_in_word(last) || last == b'"')).then_some(b' '));
            }
            _ => all.extend(t.take(1)),
        }
        last = c;
    }
    all
}

/// Apple's macros without parameters: `$0` to `$9`, and `$n` for their number.
fn substitute_by_position(body: &[u8], arguments: &[Vec<u8>]) -> Vec<u8> {
    let (mut all, mut t) = (Vec::with_capacity(body.len() * 2), Text(body));
    while !t.0.is_empty() {
        all.extend(t.take_while(|c| c != b'$'));
        match t.at(1) {
            b'$' => all.push(b'$'),
            b'n' => all.extend(arguments.len().to_string().bytes()),
            c @ b'0'..=b'9' => all.extend(arguments.get((c - b'0') as usize).into_iter().flatten()),
            _ => {
                all.extend(t.take(1));
                continue;
            }
        }
        t.take(2);
    }
    all
}

impl Assembler {
    pub(super) fn begin_block(&mut self, block: Block, t: &mut Text<'_>) {
        self.collected = Some(Collected {
            block,
            head: t.take(usize::MAX).to_vec(),
            body: Vec::new(),
            depth: 0,
        });
    }

    pub(super) fn collect(&mut self, statement: &[u8], reader: Reader<'_>) -> Res {
        let Some(mut it) = self.collected.take() else {
            return Ok(());
        };
        let mut t = Text(statement);
        let mut first = t.word();
        while t.eat(b':') {
            first = t.word();
        }
        match (&*Lower::new(first), it.block == Block::Macro) {
            (b".macro", true)
            | (b".rept" | b".rep" | b".irp" | b".irpc" | b".irep" | b".irepc", false) => {
                it.depth += 1
            }
            (b".endm" | b".endmacro", true) | (b".endr", false) if it.depth == 0 => {
                let labels = statement.len() - t.0.len() - first.len();
                it.body.extend(&statement[..labels]);
                return self.end_block(&it, reader);
            }
            (b".endm" | b".endmacro", true) | (b".endr", false) => it.depth -= 1,
            _ => {}
        }
        it.body.extend(statement);
        it.body.push(b'\n');
        self.collected = Some(it);
        Ok(())
    }

    fn end_block(&mut self, it: &Collected, reader: Reader<'_>) -> Res {
        let (head, dialect) = (self.as_arguments(&it.head), self.dialect());
        let (mut t, conditions) = (Text(&head), self.conditions.len());
        self.note_if_counted(&it.body);
        let values: Vec<Vec<u8>> = match it.block {
            Block::Macro => return self.define_macro(t, &it.body),
            Block::Repeated(count) => {
                if count as u128 * (it.body.len() as u128 + 1) > MOST_BYTES as u128 {
                    return Err("too many repetitions".into());
                }
                let body = match self.target.system {
                    System::MacOs => Cow::Owned(with_replacement(&it.body, b"$$", b"$")),
                    _ => Cow::Borrowed(&it.body),
                };
                let counts = bun_highway::narrow::memmem(&body, b"\\+").is_some();
                for i in 0..count {
                    if counts {
                        let number = i.to_string();
                        self.nested(&with_replacement(&body, b"\\+", number.as_bytes()), reader)?;
                    } else {
                        self.nested(&body, reader)?;
                    }
                    if self.has_been_left(conditions) {
                        break;
                    }
                }
                return Ok(());
            }
            block => {
                t.name()?;
                t.eat(b',');
                let mut all = Vec::new();
                if block == Block::ForEachCharacter && dialect.is_of_gnu {
                    let mut is_quoted = false;
                    let counts = |&c: &u8| {
                        is_quoted ^= c == b'"';
                        c != b'"' && (is_quoted || c != b' ')
                    };
                    all.push(t.take(usize::MAX).iter().copied().filter(counts).collect());
                }
                while !t.is_over() {
                    all.push(self.argument(&mut t, false)?);
                }
                if block == Block::ForEachCharacter {
                    all = all.concat().into_iter().map(|c| vec![c]).collect();
                }
                all.resize(all.len().max(1), Vec::new());
                all
            }
        };
        let name = Text(&head).name()?;
        for (i, value) in values.iter().enumerate() {
            let counts = [self.shared.expansions, i as u32];
            let text = substitute(&it.body, &[(name, value)], counts, self.dialect_of_bodies());
            self.nested(&text, reader)?;
            if self.has_been_left(conditions) {
                break;
            }
        }
        Ok(())
    }

    /// By `.exitm`.
    fn has_been_left(&mut self, conditions: usize) -> bool {
        let has_been_left = core::mem::take(&mut self.leaves_macro);
        if has_been_left {
            self.conditions.truncate(conditions);
        }
        has_been_left
    }

    fn dialect(&self) -> Dialect {
        Dialect {
            is_of_gnu: self.target.is_linux(),
            is_alternate: self.shared.alternate_macros,
        }
    }

    fn note_if_counted(&mut self, body: &[u8]) {
        self.shared.dealings += bun_highway::narrow::memmem(body, b"\\@").is_some() as u32;
    }

    fn dialect_of_bodies(&self) -> Dialect {
        let mut it = self.dialect();
        it.is_alternate &= self.target.system != System::MacOs;
        it
    }

    fn as_arguments(&self, text: &[u8]) -> Vec<u8> {
        match self.target.is_linux() {
            true => as_gnu_reads(text, self.target.arch),
            false => text.to_vec(),
        }
    }

    pub(super) fn nested(&mut self, text: &[u8], reader: Reader<'_>) -> Res {
        self.bytes_expanded += text.len() + 64;
        if self.levels >= MOST_NESTED_EXPANSIONS || self.bytes_expanded > MOST_BYTES {
            return Err("macros do not come to an end".into());
        }
        self.levels += 1;
        let result = self.read(text, reader);
        self.levels -= 1;
        result
    }

    fn define_macro(&mut self, mut t: Text<'_>, body: &[u8]) -> Res {
        let name = t.name()?;
        t.eat(b',');
        let mut parameters = Vec::new();
        while !t.is_over() {
            let name = t.name()?.to_vec();
            let kind = if t.eat(b':') { t.word() } else { b"" };
            let has_default = t.eat(b'=');
            parameters.push(Parameter {
                name,
                default: if has_default {
                    self.argument(&mut t, false)?
                } else {
                    Vec::new()
                },
                qualifier: match kind {
                    b"req" => Qualifier::Required,
                    b"vararg" => Qualifier::TakesRest,
                    _ => Qualifier::None,
                },
            });
            if !has_default {
                t.eat(b',');
            }
        }
        // The compiler may read a function more than once.
        if self.macro_named(name).is_some() && self.within == Within::File {
            return Err(format!("the macro \"{}\" is defined twice", lossy(name)));
        }
        let body = body.to_vec();
        let definition = Arc::new(Definition { parameters, body });
        let (key, uses) = (self.key_of_macro(name), 0);
        self.set_macro(&key, Some(Macro { definition, uses }));
        Ok(())
    }

    fn key_of_macro(&self, name: &[u8]) -> Vec<u8> {
        match self.target.is_linux() {
            true => name.to_ascii_lowercase(),
            false => name.to_vec(),
        }
    }

    fn set_macro(&mut self, key: &[u8], it: Option<Macro>) {
        let former = put(&mut self.shared.macros, key, it);
        self.remember(Former::Macro(key.to_vec(), former));
    }

    pub(super) fn purge_macro(&mut self, name: &[u8]) {
        self.set_macro(&self.key_of_macro(name), None);
    }

    /// Returns its key.
    pub(super) fn macro_named(&self, name: &[u8]) -> Option<Vec<u8>> {
        let all = &self.shared.macros;
        let key = (!all.is_empty()).then(|| self.key_of_macro(name));
        key.filter(|it| all.contains_key(it))
    }

    fn argument(&mut self, t: &mut Text<'_>, keeps_quotes: bool) -> Res<Vec<u8>> {
        let (mut all, mut depth) = (Vec::new(), 0u32);
        let Dialect {
            is_of_gnu,
            is_alternate,
        } = self.dialect();
        if is_alternate && t.eat(b'%') {
            all = self.number(t)?.to_string().into_bytes();
        } else if is_alternate && t.eat(b'<') {
            while t.at(0) != 0 && (t.at(0) != b'>' || depth != 0) {
                depth += (t.at(0) == b'<' && is_of_gnu) as u32;
                depth -= (t.at(0) == b'>') as u32;
                t.take((t.at(0) == b'!') as usize);
                all.extend(t.take(1));
            }
            t.expect(b'>')?;
        } else if is_of_gnu && !is_alternate && t.peek() == b'"' {
            all.extend(t.name()?);
        } else {
            t.peek();
            while let [c, ..] = *t.0 {
                match c {
                    b',' if depth == 0 || is_of_gnu => break,
                    b'<' if is_alternate && is_of_gnu => break,
                    b' ' | b'\t' if self.target.system == System::MacOs => {
                        t.peek();
                        continue;
                    }
                    b' ' | b'\t' if depth == 0 => {
                        let is_next_to_operator =
                            is_operator(t.peek()) || all.last().is_some_and(|&it| is_operator(it));
                        if is_of_gnu || !is_next_to_operator {
                            break;
                        }
                        continue;
                    }
                    b'"' if is_of_gnu || keeps_quotes => {
                        all.extend(t.take(length_of_string(t.0) - 1))
                    }
                    b'"' => {
                        all.extend(t.name()?);
                        continue;
                    }
                    b'\'' => all.extend(t.take(length_of_character(t.0) - 1)),
                    b'[' | b']' if !is_of_gnu => {}
                    b'(' | b'[' => depth += 1,
                    b')' | b']' => depth = depth.saturating_sub(1),
                    _ => {}
                }
                all.extend(t.take(1));
            }
        }
        t.eat(b',');
        Ok(all)
    }

    pub(super) fn expand(&mut self, key: &[u8], t: Text<'_>, reader: Reader<'_>) -> Res {
        let arguments = self.as_arguments(t.0);
        let mut t = Text(&arguments);
        let Macro { definition, uses } = &self.shared.macros[key];
        let (it, counts) = (Arc::clone(definition), [self.shared.expansions, *uses]);
        let (definition, uses) = (Arc::clone(definition), uses + 1);
        self.set_macro(key, Some(Macro { definition, uses }));
        self.shared.expansions += 1;
        self.note_if_counted(&it.body);
        let goes_by_position = it.parameters.is_empty() && self.target.system == System::MacOs;
        let (mut values, mut next) = (vec![Vec::new(); it.parameters.len()], 0);
        let mut is_quoted = vec![false; values.len()];
        while !t.is_over() {
            let mut behind = t;
            let word = behind.word();
            let named = it.parameters.iter().position(|it| it.name == word);
            let at = match named.filter(|_| behind.eat(b'=') && behind.at(0) != b'=') {
                Some(at) => {
                    t = behind;
                    at
                }
                None => {
                    next += 1;
                    next - 1
                }
            };
            match it.parameters.get(at) {
                Some(it) if it.qualifier == Qualifier::TakesRest => {
                    values[at] = t.take(usize::MAX).trim_ascii().to_vec()
                }
                Some(_) => {
                    is_quoted[at] = t.peek() == b'"' && !self.target.is_linux();
                    values[at] = self.argument(&mut t, false)?;
                }
                None if goes_by_position => values.push(self.argument(&mut t, true)?),
                None => return Err("too many arguments".into()),
            }
        }
        let mut pairs = Vec::with_capacity(values.len());
        for ((it, value), is_quoted) in it.parameters.iter().zip(&values).zip(is_quoted) {
            let is_missing = value.is_empty() && !is_quoted;
            if is_missing && it.qualifier == Qualifier::Required {
                return Err(format!("no value for \"{}\"", lossy(&it.name)));
            }
            pairs.push((
                &it.name[..],
                if is_missing { &it.default[..] } else { value },
            ));
        }
        let (mut body, mut locals) = (Cow::Borrowed(&it.body[..]), Vec::new());
        if self.shared.alternate_macros {
            let mut rest = Vec::with_capacity(body.len());
            for line in it.body.chunk_by(|&a, _| a != b'\n') {
                let mut names = Text(line);
                if !names.eat_word(b"local") || !is_in_name(names.peek()) {
                    rest.extend(line);
                    continue;
                }
                while !names.is_over() {
                    let name = names.item();
                    locals.push((name, format!(".LL{}_{}", counts[0], lossy(name))));
                }
            }
            body = Cow::Owned(rest);
        }
        pairs.extend(locals.iter().map(|it| (it.0, it.1.as_bytes())));
        let mut text = substitute(&body, &pairs, counts, self.dialect_of_bodies());
        if goes_by_position {
            text = substitute_by_position(&text, &values);
        }
        let conditions = self.conditions.len();
        self.nested(&text, reader)?;
        self.has_been_left(conditions);
        Ok(())
    }

    /// False if the directive has nothing to do with conditions.
    pub(super) fn conditional(&mut self, name: &[u8], t: &mut Text<'_>) -> Res<bool> {
        if let Some(kind) = name.strip_prefix(b".if") {
            let it = match self.is_on() {
                false => Condition::Off,
                true if self.holds(kind, t)? => Condition::On,
                true => Condition::NotYetOn,
            };
            self.conditions.push(it);
            return Ok(true);
        }
        if !matches!(name, b".else" | b".elseif" | b".endif") {
            return Ok(false);
        }
        let Some(it) = self.conditions.pop() else {
            return Err("there is no .if".into());
        };
        if name != b".endif" {
            let it = match it {
                Condition::On | Condition::Off => Condition::Off,
                Condition::NotYetOn if name == b".else" || self.holds(b"", t)? => Condition::On,
                Condition::NotYetOn => Condition::NotYetOn,
            };
            self.conditions.push(it);
        }
        t.take(usize::MAX);
        Ok(true)
    }

    fn holds(&mut self, kind: &[u8], t: &mut Text<'_>) -> Res<bool> {
        Ok(match kind {
            b"" | b"ne" => self.number(t)? != 0,
            b"eq" => self.number(t)? == 0,
            b"lt" => self.number(t)? < 0,
            b"le" => self.number(t)? <= 0,
            b"gt" => self.number(t)? > 0,
            b"ge" => self.number(t)? >= 0,
            b"def" => self.is_defined(t.name()?),
            b"ndef" | b"notdef" => !self.is_defined(t.name()?),
            b"b" | b"nb" => t.take(usize::MAX).trim_ascii().is_empty() == (kind == b"b"),
            b"c" | b"nc" => {
                let both = self.as_arguments(t.take(usize::MAX));
                let mut t = Text(&both);
                let first = match self.target.is_linux() {
                    true => t.take_while(|c| c != b','),
                    false => t.item(),
                };
                t.take(self.target.is_linux() as usize);
                (first.trim_ascii() == t.0.trim_ascii()) == (kind == b"c")
            }
            b"eqs" | b"nes" => {
                let first = t.string()?;
                t.expect(b',')?;
                (first == t.string()?) == (kind == b"eqs")
            }
            _ => return Err("unknown directive".into()),
        })
    }
}
