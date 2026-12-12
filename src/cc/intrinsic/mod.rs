//! `_mm_add_ps`, `vaddq_f32` and the like, which no header declares.
mod arm64;
mod generic;
mod x64;

use crate::expr::*;
use crate::features::Features;
use crate::ir::*;
use crate::lex::{self, *};
use crate::link::hash;
use crate::sequence::Argument;
use crate::stmt::Body;
use crate::target::Arch;
use crate::types::*;
use crate::util::lossy;
use crate::*;
use bun_sort::SortByNumber;

const MOST_PARAMETERS: usize = MOST_OPERANDS_OF_INSN;
const NAMES: &[u8] = b"abcdefg";

/// The hash of the name of each entry, where the entry is, and where the line above it is.
#[derive(Default)]
pub(crate) struct Index(Vec<[u32; 3]>);

#[derive(Copy, Clone)]
struct Row {
    signature: &'static [u8],
    body: &'static [u8],
    word: Option<&'static [u8]>,
    size: Option<u32>,
}

fn is_mark(c: u8) -> bool {
    c.is_ascii_uppercase() || matches!(c, b'-' | b'!' | b'^')
}

fn split_at_char(text: &[u8], c: u8) -> (&[u8], Option<&[u8]>) {
    match bun_highway::narrow::index_of_char(text, c) {
        Some(at) => (&text[..at], Some(&text[at + 1..])),
        None => (text, None),
    }
}

/// The marks, the name, the word and the size.
fn parts_of_entry(rest: &[u8]) -> (&[u8], &[u8], Option<&[u8]>, Option<u32>) {
    let entry = &rest[..rest.iter().take_while(|&&c| c > b' ').count()];
    let (entry, size) = match entry {
        [entry @ .., b'/', digit] => (entry, Some((digit - b'0') as u32)),
        _ => (entry, None),
    };
    let (name, word) = split_at_char(entry, b':');
    let (marks, name) = name.split_at(name.iter().take_while(|&&c| is_mark(c)).count());
    (marks, name, word, size)
}

impl Index {
    fn of(table: &[u8]) -> Index {
        let (mut all, mut header, mut at) = (Vec::with_capacity(table.len() / 16), 0, 0);
        while let (line, Some(_)) = split_at_char(&table[at..], b'\n') {
            if line.starts_with(b" ") {
                let blanks = (0..line.len()).filter(|&i| line[i] == b' ');
                all.extend(blanks.map(|i| {
                    let name = parts_of_entry(&line[i + 1..]).1;
                    [hash(name), (at + i + 1) as u32, header]
                }));
            } else {
                header = at as u32;
            }
            at += line.len() + 1;
        }
        all.sort_by_number(|it| it[0]);
        Index(all)
    }

    /// Of the entries whose marks are all right, the one that has the most.
    fn find(&self, table: &'static [u8], name: &[u8], holds: &dyn Fn(u8) -> bool) -> Option<Row> {
        let key = hash(name);
        let rest = &self.0[self.0.partition_point(|it| it[0] < key)..];
        let (header, (_, _, word, size)) = (rest.iter().take_while(|it| it[0] == key))
            .map(|it| (it[2], parts_of_entry(&table[it[1] as usize..])))
            .filter(|(_, it)| it.1 == name && it.0.iter().all(|&mark| holds(mark)))
            .max_by_key(|(_, it)| it.0.len())?;
        let line = split_at_char(&table[header as usize..], b'\n').0;
        let (signature, body) = split_at_char(line, b' ');
        Some(Row {
            signature,
            body: body.unwrap_or_default(),
            word,
            size,
        })
    }
}

fn names_with_word(table: &'static [u8], word: &[u8]) -> Vec<&'static [u8]> {
    let (wanted, mut from, mut all) = ([b":", word].concat(), 0, Vec::new());
    while let Some(at) = bun_highway::narrow::memmem(&table[from..], &wanted) {
        let blank = bun_highway::narrow::last_index_of_char(&table[..from + at], b' ');
        from += at + wanted.len();
        if let (Some(blank), b' ' | b'\n' | b'/') = (blank, table[from]) {
            all.push(parts_of_entry(&table[blank + 1..]).1);
        }
    }
    all
}

/// What a row comes to for one name.
enum Made {
    /// The type of the function, a letter for the result and for each parameter, flags, and the text. A bit for each of them that is in a vector register, whatever its type.
    Instruction(String, [Vec<u8>; 3], u8),
    /// The type and the body.
    Function(String, String),
    /// The type of a function from the vector of elements to the result.
    List(String, Order),
}

#[derive(Copy, Clone, PartialEq)]
enum Order {
    LowestFirst,
    HighestFirst,
}

#[derive(Copy, Clone)]
enum Kind {
    /// The pattern, the parameter that becomes the first operand, and the bits.
    Instruction(u32, u32, u8),
    Function(u32),
    List(Order),
}

#[derive(Default)]
pub(crate) struct State {
    /// By the name.
    known: Vec<(u32, Features, Ty, Kind)>,
    /// The hash and the place of what has been added to the text.
    texts: Vec<[u32; 2]>,
}

fn type_of_function(result: &str, parameters: impl Iterator<Item = String>) -> String {
    let named = (parameters.zip(NAMES)).map(|(it, &name)| format!("{it} {}", name as char));
    let named: Vec<String> = named.collect();
    let none = if named.is_empty() { "void" } else { "" };
    format!("{result}({none}{})", named.join(","))
}

struct Description {
    /// For the result and the operands.
    letters: Vec<u8>,
    flags: Vec<u8>,
    text: &'static [u8],
}

impl Description {
    fn of(all: &'static [u8]) -> Description {
        let (letters, text) = split_at_char(all, b' ');
        let is_for_operand =
            |c: &u8| bun_highway::narrow::index_of_char(b"=&_rRo0tmMin", *c).is_some();
        let (letters, flags) = letters.iter().copied().partition(is_for_operand);
        Description {
            letters,
            flags,
            text: text.unwrap_or_default(),
        }
    }
}

/// With other numbers for the operands.
fn renumbered(text: &[u8], new: &dyn Fn(u8) -> u8) -> Vec<u8> {
    let mut all = text.to_vec();
    let mut at = 0;
    while let Some(found) = bun_highway::narrow::index_of_char(&all[at..], b'%') {
        at += found + 1;
        match all[at..] {
            [b'%', ..] => at += 1,
            [digit @ b'1'..=b'9', ..] => all[at] = new(digit - b'0') + b'0',
            [_, digit @ b'1'..=b'9', ..] => all[at + 1] = new(digit - b'0') + b'0',
            _ => {}
        }
    }
    all
}

fn replaced(text: &[u8], c: u8, with: &[u8]) -> Vec<u8> {
    let (mut all, mut rest) = (Vec::with_capacity(text.len() + with.len()), text);
    while let (ahead, Some(behind)) = split_at_char(rest, c) {
        all.extend(ahead);
        all.extend(with);
        rest = behind;
    }
    all.extend(rest);
    all
}

impl Tu {
    /// Zero if the header has not been read.
    fn end_of_neon(&mut self) -> u32 {
        let name = self.intern_str(b"__bun_cc_end_of_neon");
        self.idents[name].sym
    }

    fn make_intrinsic(&mut self, id: u32, features: Features) -> Option<Made> {
        let has_neon = self.end_of_neon() != 0;
        let (name, target) = (
            self.idents[id].name(&self.long_names),
            self.g.options.target,
        );
        match target.arch {
            Arch::X64 => x64::make(&mut self.g.intrinsics, name, features, target),
            Arch::Arm64 => arm64::make(&mut self.g.intrinsics, name, has_neon, target),
        }
    }

    pub(crate) fn is_intrinsic(&mut self, id: u32) -> bool {
        self.make_intrinsic(id, 0).is_some()
    }

    /// Microsoft's headers declare what they use.
    pub(crate) fn only_announces_intrinsic(&mut self, id: u32) -> bool {
        self.g.options.target.follows_microsoft()
            && self.tok.k() == SEMI
            && matches!(
                self.name(id),
                [b'_', b'm', b'm' | b'_', ..] | [b'_', b'_', b'r', ..] | [b'_', b'x', ..]
            )
            && self.lookup(id) == 0
            && self.is_intrinsic(id)
    }

    fn place_of_text(&mut self, text: &[u8]) -> u32 {
        let (key, known) = (hash(text), &mut self.intrinsics.texts);
        let at = known.partition_point(|it| it[0] < key);
        let is_there = |it: &&[u32; 2]| {
            let rest = self.g.text[it[1] as usize..].strip_prefix(text);
            it[0] == key && matches!(rest, Some([0, ..]))
        };
        if let Some(it) = known.get(at).filter(is_there) {
            return it[1];
        }
        let place = self.g.text.add(&[text]);
        known.insert(at, [key, place]);
        place
    }

    /// Sees nothing of the program but types.
    pub(crate) fn last_predefined(&mut self) -> u32 {
        let name = self.intern_str(b"__fp16");
        let mut s = self.idents[name].sym;
        while self.syms[s].prev != 0 {
            s = self.syms[s].prev;
        }
        s
    }
    fn body_with(&mut self, text: &[u8]) -> Body {
        // What the lexer knows about the end of the text is no longer true.
        self.block = 0;
        let last_predefined = self.last_predefined();
        Body {
            tu: self.index,
            p: self.place_of_text(text) as usize,
            bytes: text.len() as u32 - 1,
            file: self.file,
            dir: self.dir,
            syms: last_predefined.max(self.end_of_neon()) + 1,
            presumed: self.presumed,
            ..Body::NONE
        }
    }

    fn type_in_text(&mut self, text: &str) -> Res<Ty> {
        let body = self.body_with(&[text.as_bytes(), b";"].concat());
        let outer = self.begin_late(&body)?;
        self.next()?;
        let ty = self.type_name()?;
        self.end_late(outer);
        Ok(ty)
    }

    fn function_in_text(&mut self, ty: &str, body: &str) -> Res<u32> {
        let ty = self.type_in_text(ty)?;
        let body = Body {
            ty,
            ..self.body_with(&body.as_bytes()[1..])
        };
        Ok(self.g.bodies.add(body))
    }

    /// A function that is compiled if it is called. `text` gives the type and the body.
    pub(crate) fn define_unless_defined(
        &mut self,
        name: &str,
        text: &dyn Fn() -> [String; 2],
    ) -> Res {
        let g = self.g.link.global(name.as_bytes(), true);
        if !self.g.link.defines(g) {
            let [ty, body] = text();
            let body = self.function_in_text(&ty, &body)?;
            self.g.link.set_body(g, body, false);
        }
        Ok(())
    }

    fn read_intrinsic(&mut self, made: Made) -> Res<(Ty, Kind)> {
        Ok(match made {
            Made::Instruction(ty, [mut letters, flags, text], moved) => {
                let first = (1..letters.len()).find(|&i| matches!(letters[i], b't' | b'0'));
                let first = first.unwrap_or(1).min(letters.len() - 1);
                letters[1.min(first)..=first].rotate_right((first > 1) as usize);
                let first = first as u8;
                let text = renumbered(&text, &|it| match it {
                    _ if it == first => 1,
                    _ => it + (it < first) as u8,
                });
                let description = [&letters[..], &flags, b" ", &text].concat();
                let arch = self.g.options.target.arch;
                let Some(pattern) = self.g.link.patterns.described_by(&description, arch) else {
                    return self.err("there is no such instruction");
                };
                (
                    self.type_in_text(&ty)?,
                    Kind::Instruction(pattern, first as u32, moved),
                )
            }
            Made::Function(ty, body) => {
                let body = self.function_in_text(&ty, &body)?;
                (self.g.bodies[body].ty, Kind::Function(body))
            }
            Made::List(ty, order) => (self.type_in_text(&ty)?, Kind::List(order)),
        })
    }

    fn find_intrinsic(&mut self, id: u32) -> Res<Option<(Ty, Kind)>> {
        let features = self.f.features | self.g.features_of_machine;
        let known = &self.intrinsics.known;
        let at = known.partition_point(|it| (it.0, it.1) < (id, features));
        if let Some(it) = known.get(at).filter(|it| (it.0, it.1) == (id, features)) {
            return Ok(Some((it.2, it.3)));
        }
        let Some(made) = self.make_intrinsic(id, features) else {
            return Ok(None);
        };
        let (ty, kind) = self.read_intrinsic(made)?;
        self.intrinsics.known.insert(at, (id, features, ty, kind));
        Ok(Some((ty, kind)))
    }

    pub(crate) fn type_of_intrinsic(&mut self, id: u32) -> Res<Option<Ty>> {
        let found = self.find_intrinsic(id)?;
        Ok(found
            .filter(|it| !matches!(it.1, Kind::List(_)))
            .map(|it| it.0))
    }

    /// Or `#pragma function`, which takes it back. Without names it stands for what other compilers declare in that header.
    pub(crate) fn pragma_intrinsic(&mut self, takes_back: bool) {
        let path = &self.g.files[self.file as usize].path;
        if path.starts_with(crate::pp::OWN_HEADERS) {
            (self.declares_intrinsics, self.g.may_need_constants) = (true, true);
        }
        self.lex_d();
        while let name = self.lex_d()
            && name.k() == IDENT
            && self.g.options.target.follows_microsoft()
        {
            let s = self.syms[self.lookup(name.v())];
            if takes_back {
                self.declared_builtins.remove(&name.v());
            } else if s.kind == SY_GLOBAL
                && s.body == 0
                && (s.v == 0 || !self.g.link.defines(s.v))
                && self.is_intrinsic(name.v())
            {
                self.declared_builtins.entry(name.v()).or_insert(0);
            }
            if self.lex_d().k() != lex::COMMA {
                break;
            }
        }
    }

    /// The name has been read, and the parenthesis comes next.
    pub(crate) fn intrinsic(&mut self, id: u32) -> Res<Option<Ex>> {
        let Some((ty, kind)) = self.find_intrinsic(id)? else {
            return Ok(None);
        };
        match kind {
            Kind::Instruction(pattern, first, moved) => {
                self.call_of_instruction(ty, pattern, first, moved)
            }
            Kind::List(order) => self.call_with_elements(ty, order),
            Kind::Function(body) => {
                let is_in_code = !self.is_outside_of_code();
                match self.template_of(body)?.filter(|_| is_in_code) {
                    Some(template) => self.inline_call(&template, ty),
                    None => self.err(&format!("{} cannot be used here", lossy(self.name(id)))),
                }
            }
        }
        .map(Some)
    }

    extern "C" fn call_of_instruction(
        &mut self,
        ty: Ty,
        pattern: u32,
        first: u32,
        moved: u8,
    ) -> Res<Ex> {
        let (f, base, turns) = (*self.t(ty), self.args.n(), self.turns.n());
        self.next()?;
        for i in 0..f.n {
            if self.tok.k() == RP {
                return self.err("too few arguments");
            } else if i != 0 {
                self.expect(lex::COMMA)?;
            }
            let start = self.now();
            let e = self.assignment()?;
            let mut n = self.conv(e, self.params[f.first + i].ty)?;
            if moved >> (i + 1) & 1 != 0 && self.nd(n).ty <= I64 {
                n = self.same_bits(n, self.nd(n).ty + 2);
            }
            self.turns.push(self.turn_since(start, Argument::Value));
            self.args.push(n);
        }
        if self.tok.k() == lex::COMMA {
            return self.err("too many arguments");
        }
        self.expect(RP)?;
        self.order_values(base, turns);
        if first > 1 {
            self.args.slice_mut(base, base + first).rotate_right(1);
        }
        let mt = self.t(f.base).mt;
        if moved & 1 != 0 && mt <= I64 {
            let n = self.instruction_from(pattern, vt_of(mt) + 2, base);
            return Ok(rvx(self.lane(n, mt, 0), f.base));
        }
        let n = self.instruction_from(pattern, vt_of(mt), base);
        Ok(rvx(if mt < I32 { self.ext(mt, n) } else { n }, f.base))
    }

    extern "C" fn call_with_elements(&mut self, ty: Ty, order: Order) -> Res<Ex> {
        let f = *self.t(ty);
        let vector = self.params[f.first].ty;
        self.next()?;
        let mut elements = self.list_of_elements(RP, i64::MAX)?;
        if elements.len() as i64 != self.t(vector).len {
            return self.err("wrong number of arguments");
        }
        if order == Order::HighestFirst {
            elements.reverse();
        }
        let e = self.vector_from(vector, &elements)?;
        self.cast_vector(e, f.base)
    }
}
