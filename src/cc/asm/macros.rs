use super::text::{Lower, Text, is_in_name, length_of_string};
use super::{Assembler, Condition, MOST_BYTES, Reader, Res, Within};
use crate::target::System;
use crate::util::lossy;
use std::sync::Arc;

struct Parameter {
    name: Vec<u8>,
    default: Vec<u8>,
    is_required: bool,
    takes_rest: bool,
}

struct Definition {
    name: Vec<u8>,
    parameters: Vec<Parameter>,
    body: Vec<u8>,
}

#[derive(Clone)]
pub(super) struct Macro {
    definition: Arc<Definition>,
    uses: u32,
}

impl Macro {
    pub(super) fn name(&self) -> &[u8] {
        &self.definition.name
    }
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

const MOST_NESTED_EXPANSIONS: u32 = 100;

fn is_operator(c: u8) -> bool {
    matches!(
        c,
        b'+' | b'-' | b'~' | b'/' | b'*' | b'=' | b'|' | b'^' | b'&' | b'!' | b'<' | b'>'
    )
}

fn substitute(
    body: &[u8],
    pairs: &[(&[u8], &[u8])],
    [expansions, uses]: [u32; 2],
    needs_backslash: bool,
) -> Vec<u8> {
    let (mut all, mut t) = (Vec::with_capacity(body.len() * 2), Text(body));
    let find = |name: &[u8]| pairs.iter().find(|it| it.0 == name).map(|it| it.1);
    let is_in_parameter = |c: u8| is_in_name(c) && c != b'.';
    while let [c, ..] = *t.0 {
        if c == b'\\' {
            t.take(1);
            if t.0.starts_with(b"()") {
                t.take(2);
            } else if matches!(t.at(0), b'@' | b'+') {
                let number = if t.take(1) == b"@" { expansions } else { uses };
                all.extend(number.to_string().bytes());
            } else if let Some(value) = find(Text(t.0).take_while(is_in_name)) {
                t.take_while(is_in_name);
                all.extend(value);
            } else if let Some(value) = find(Text(t.0).take_while(is_in_parameter)) {
                t.take_while(is_in_parameter);
                all.extend(value);
            } else {
                all.push(c);
                all.extend(t.take((t.at(0) == b'\\') as usize));
            }
        } else if needs_backslash {
            all.extend(t.take_while(|c| c != b'\\'));
        } else if is_in_parameter(c) {
            let word = t.take_while(is_in_parameter);
            let value = find(word);
            if value.is_some() {
                all.pop_if(|it| *it == b'&');
                t.take((t.at(0) == b'&') as usize);
            }
            all.extend(value.unwrap_or(word));
        } else {
            all.extend(t.take(1));
        }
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
            (b".macro", true) | (b".rept" | b".rep" | b".irp" | b".irpc", false) => it.depth += 1,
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
        let mut t = Text(&it.head);
        let values: Vec<Vec<u8>> = match it.block {
            Block::Macro => return self.define_macro(t, &it.body),
            Block::Repeated(count) => {
                if count as u128 * (it.body.len() as u128 + 1) > MOST_BYTES as u128 {
                    return Err("too many repetitions".into());
                }
                let has_escapes = bun_highway::index_of_char(&it.body, b'\\').is_some();
                for i in 0..count {
                    if has_escapes {
                        let counts = [self.shared.expansions, i as u32];
                        self.nested(&substitute(&it.body, &[], counts, true), reader)?;
                    } else {
                        self.nested(&it.body, reader)?;
                    }
                }
                return Ok(());
            }
            block => {
                t.name()?;
                t.eat(b',');
                let mut all = Vec::new();
                while !t.is_over() {
                    all.push(self.argument(&mut t)?);
                }
                if block == Block::ForEachCharacter {
                    all = all.concat().into_iter().map(|c| vec![c]).collect();
                }
                all.resize(all.len().max(1), Vec::new());
                all
            }
        };
        let name = Text(&it.head).name()?;
        for (i, value) in values.iter().enumerate() {
            let (counts, alternate) = (
                [self.shared.expansions, i as u32],
                self.shared.alternate_macros,
            );
            self.nested(
                &substitute(&it.body, &[(name, value)], counts, !alternate),
                reader,
            )?;
        }
        Ok(())
    }

    pub(super) fn nested(&mut self, text: &[u8], reader: Reader<'_>) -> Res {
        self.bytes_expanded += text.len() + 1;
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
                    self.argument(&mut t)?
                } else {
                    Vec::new()
                },
                is_required: kind == b"req",
                takes_rest: kind == b"vararg",
            });
            if !has_default {
                t.eat(b',');
            }
        }
        // The compiler may read a function more than once.
        if self.macro_named(name).is_some() && self.within == Within::File {
            return Err(format!("the macro \"{}\" is defined twice", lossy(name)));
        }
        self.purge_macro(name);
        let (name, body) = (name.to_vec(), body.to_vec());
        self.shared.macros.push(Macro {
            definition: Arc::new(Definition {
                name,
                parameters,
                body,
            }),
            uses: 0,
        });
        Ok(())
    }

    pub(super) fn purge_macro(&mut self, name: &[u8]) {
        if let Some(it) = self.macro_named(name) {
            self.shared.macros.swap_remove(it);
        }
    }

    pub(super) fn macro_named(&self, name: &[u8]) -> Option<usize> {
        (self.shared.macros.iter()).position(|it| it.definition.name.eq_ignore_ascii_case(name))
    }

    /// Ends at a comma, or at blanks that are not next to an operator.
    fn argument(&mut self, t: &mut Text<'_>) -> Res<Vec<u8>> {
        let (mut all, mut depth) = (Vec::new(), 0);
        if self.shared.alternate_macros && t.eat(b'%') {
            all = self.number(t)?.to_string().into_bytes();
        } else if self.shared.alternate_macros && t.eat(b'<') {
            while !matches!(t.at(0), b'>' | 0) {
                t.take((t.at(0) == b'!') as usize);
                all.extend(t.take(1));
            }
            t.expect(b'>')?;
        }
        let blanks_separate = self.target.system != System::MacOs;
        t.peek();
        while let [c, ..] = *t.0 {
            match c {
                b',' if depth == 0 => break,
                b' ' | b'\t' if depth == 0 && blanks_separate => {
                    let next = t.peek();
                    if !is_operator(next) && !all.last().is_some_and(|&it| is_operator(it)) {
                        break;
                    }
                    continue;
                }
                b'"' => {
                    let string = t.take(length_of_string(t.0));
                    let is_all = all.is_empty() && matches!(t.at(0), 0 | b',' | b' ' | b'\t');
                    all.extend(if is_all {
                        &string[1..string.len().max(2) - 1]
                    } else {
                        string
                    });
                    continue;
                }
                b'(' | b'[' | b'{' => depth += 1,
                b')' | b']' | b'}' => depth -= 1,
                _ => {}
            }
            all.extend(t.take(1));
        }
        t.eat(b',');
        all.truncate(all.trim_ascii_end().len());
        Ok(all)
    }

    pub(super) fn expand(&mut self, which: usize, mut t: Text<'_>, reader: Reader<'_>) -> Res {
        let it = Arc::clone(&self.shared.macros[which].definition);
        let counts = [self.shared.expansions, self.shared.macros[which].uses];
        self.shared.macros[which].uses += 1;
        self.shared.expansions += 1;
        let goes_by_position = it.parameters.is_empty() && self.target.system == System::MacOs;
        let (mut values, mut next) = (vec![Vec::new(); it.parameters.len()], 0);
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
                Some(it) if it.takes_rest => values[at] = t.take(usize::MAX).trim_ascii().to_vec(),
                Some(_) => values[at] = self.argument(&mut t)?,
                None if goes_by_position => values.push(self.argument(&mut t)?),
                None => return Err("too many arguments".into()),
            }
        }
        let mut pairs = Vec::with_capacity(values.len());
        for (it, value) in it.parameters.iter().zip(&values) {
            if value.is_empty() && it.is_required {
                return Err(format!("no value for \"{}\"", lossy(&it.name)));
            }
            pairs.push((
                &it.name[..],
                if value.is_empty() {
                    &it.default[..]
                } else {
                    value
                },
            ));
        }
        let (mut body, mut locals) = (Text(&it.body), Vec::new());
        while self.shared.alternate_macros && body.eat_word(b"local") {
            let mut names = Text(body.take_while(|c| c != b'\n'));
            while !names.is_over() {
                let name = names.item();
                locals.push((name, format!(".LL{}_{}", counts[0], lossy(name))));
            }
        }
        pairs.extend(locals.iter().map(|it| (it.0, it.1.as_bytes())));
        let mut text = substitute(body.0, &pairs, counts, !self.shared.alternate_macros);
        if goes_by_position {
            text = substitute_by_position(&text, &values);
        }
        let conditions = self.conditions.len();
        self.nested(&text, reader)?;
        if core::mem::take(&mut self.leaves_macro) {
            self.conditions.truncate(conditions);
        }
        Ok(())
    }

    /// False if the directive has nothing to do with conditions.
    pub(super) fn conditional(&mut self, name: &[u8], t: &mut Text<'_>) -> Res<bool> {
        if let Some(kind) = name.strip_prefix(b".if") {
            let is_outer_on = self.is_on();
            let is_on = is_outer_on && self.holds(kind, t)?;
            let has_been_on = is_on || !is_outer_on;
            self.conditions.push(Condition { is_on, has_been_on });
            return Ok(true);
        }
        if !matches!(name, b".else" | b".elseif" | b".endif") {
            return Ok(false);
        }
        let Some(it) = self.conditions.pop() else {
            return Err("there is no .if".into());
        };
        if name != b".endif" {
            let is_on = !it.has_been_on && (name == b".else" || self.holds(b"", t)?);
            let has_been_on = is_on || it.has_been_on;
            self.conditions.push(Condition { is_on, has_been_on });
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
                let first = t.item();
                let [a, b] = [first, t.take(usize::MAX).trim_ascii()].map(|it| match it {
                    [b'\'', inner @ .., b'\''] | [b'"', inner @ .., b'"'] => inner,
                    _ => it,
                });
                (a == b) == (kind == b"c")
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
