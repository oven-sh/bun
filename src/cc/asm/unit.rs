//! Assembly outside of functions, and how it finds what C declares.
use super::constraint::Set;
use super::{Assembler, Former, Known, Shared, Within};
use crate::decl::SECTION_OF_RESOLVERS;
use crate::lex::*;
use crate::object::{Assembled, Binding, Contents, OwnSymbol, Place};
use crate::pp::{At, M_OBJ, directory_of};
use crate::program::Global;
use crate::types::KFUNC;
use crate::util::lossy;
use crate::*;

#[derive(Default)]
pub(crate) struct State {
    shared: Shared,
    /// Reads every `asm` at file scope.
    outside: Option<Box<Assembler>>,
    /// For global register variables.
    pub(crate) reserved: Set,
    pub(crate) is_file_of_assembly: bool,
    /// Names that may yet be declared `static`, and their symbols.
    undeclared: Vec<(Vec<u8>, u32)>,
    /// That of `%=` in the statement at hand, if it is more than a part of a label.
    pub(super) number_in_use: Option<u32>,
}

/// What a statement has to do with the assembly around it.
#[derive(Default)]
pub(super) struct Context {
    pub(super) matters: bool,
    pub(super) is_touched: bool,
    pub(super) defines_once: bool,
}

impl State {
    /// Whether it means the same whatever has been read ahead of it, if it means anything.
    pub(super) fn reads_as_it_is(&self, text: &[u8]) -> bool {
        let (it, text) = (&self.shared, text.to_ascii_lowercase());
        let has = |word: &[u8]| bun_highway::narrow::memmem(&text, word).is_some();
        !(it.alternate_macros || it.x64.is_intel())
            && ![&b".ifdef"[..], b".ifndef", b".ifnotdef"]
                .into_iter()
                .any(has)
            && !(it.macros.keys()).any(|it| has(&it.to_ascii_lowercase()))
    }

    pub(crate) fn dealings(&self) -> u32 {
        self.shared.dealings
    }

    /// Or has set a number, or used a macro, or may have used an alias.
    pub(crate) fn has_dealt_since(&self, dealings: u32) -> bool {
        let it = &self.shared;
        it.dealings != dealings
            || !it.has_usual_syntax()
            || it.formers.iter().any(|former| match former {
                Former::Name(name, _) => matches!(it.names.get(name), Some(Known::Number(_))),
                former => matches!(former, Former::Manners(_)),
            })
    }

    pub(crate) fn has_changed_much(&self) -> bool {
        self.shared.has_changed_much(0) || self.shared.x64.syntax != Default::default()
    }

    /// For the two below.
    #[inline(always)]
    pub(crate) fn changes(&self) -> u32 {
        self.shared.formers.len() as u32
    }

    #[inline(always)]
    pub(crate) fn take_back(&mut self, from: u32) {
        if from < self.changes() {
            self.shared.take_back(from as usize);
        }
    }

    pub(crate) fn keep_changes(&mut self, from: u32) {
        self.shared.formers.truncate(from as usize);
    }
}

pub(crate) fn is_assembly(path: &[u8]) -> bool {
    matches!(path, [.., b'.', b's' | b'S'] | [.., b'.', b's', b'x'])
}

fn read_file(g: &mut Global, beside: u32, name: &[u8]) -> Option<Vec<u8>> {
    let is_absolute = matches!(name, [b'/' | b'\\', ..] | [_, b':', ..]);
    let first: [&[u8]; 2] = [directory_of(&g.files[beside as usize].path), b""];
    let directories = first
        .into_iter()
        .skip(is_absolute as usize)
        .chain(g.include_dirs.iter().map(|it| &it[..]));
    let mut paths = directories.map(|it| [it, name].concat());
    let (bytes, path) = paths.find_map(|path| Some((g.link.read_file(&path)?, path)))?;
    g.link.objects.files.push((path, crate::link::hash(&bytes)));
    Some(bytes)
}

impl Tu {
    pub(super) fn place_in_text(&self) -> u32 {
        (if self.ctxs.is_empty() {
            self.place_of(self.tok)
        } else {
            self.macro_at
        }) as u32
    }

    #[cold]
    pub(crate) fn err_in_assembly<T>(&mut self, origin: u32, message: &str) -> Res<T> {
        let mut files = self.g.files.iter();
        let file = files.position(|it| origin.wrapping_sub(it.start) <= it.len);
        (self.file, self.p) = (file.map_or(self.file, |it| it as u32), origin as usize);
        self.drop_ctxs();
        self.err_at(At::Text, message)
    }

    fn feed(&mut self, to: &mut Assembler, text: &[u8]) -> Result<(), String> {
        let (g, file) = (&mut self.g, self.file);
        to.read(text, &mut |name| read_file(g, file, name))
    }

    fn as_identifier(&mut self, name: &[u8]) -> Option<u32> {
        (name.iter().all(|&c| is_id(c))).then(|| self.intern_str(name))
    }

    fn declared_at_file_scope(&mut self, name: &[u8]) -> Option<u32> {
        let id = self.as_identifier(name)?;
        (self.declared_as(id)).filter(|&s| self.syms[s].kind == SY_GLOBAL)
    }

    fn connect_with_c(&mut self, it: &mut Assembled, within: Within) {
        for i in 0..it.symbols.len() {
            if let Place::SameAs(other, more) = it.symbols[i].place
                && let Some(s) = self.declared_at_file_scope(&it.symbols[other].name)
            {
                let Sym { ident, ty, .. } = self.syms[s];
                let g = self.own_definition_called(ident, self.kind(ty) == KFUNC);
                it.symbols[i].place = Place::SameAsInProgram(g, more);
            }
        }
        for (i, symbol) in it.symbols.iter_mut().enumerate() {
            if !symbol.may_be_named_elsewhere() {
                continue;
            }
            let declared = self.declared_at_file_scope(&symbol.name);
            match (symbol.place, declared) {
                (Place::Undefined, Some(s)) if self.syms[s].fl & SF_STATIC != 0 => {
                    let g = self.gsym_of(s);
                    self.g.link.syms[g].fl |= crate::link::G_POINTED_TO;
                    symbol.place = Place::InProgram(g, 0);
                }
                (Place::Undefined, None) if symbol.binding != Binding::Weak => {
                    let g = self.g.link.local_or_global(&symbol.name, self.index);
                    self.g.link.syms[g].is_used = true;
                    symbol.place = Place::InProgram(g, 0);
                    if !self.g.link.sealed {
                        self.asm.undeclared.push((symbol.name.clone(), g));
                    }
                }
                (Place::In { .. } | Place::SameAs(..) | Place::SameAsInProgram(..), _)
                    if symbol.binding == Binding::Local =>
                {
                    it.known_as
                        .push((i, self.g.link.symbol_of_unit(&symbol.name, self.index)));
                    let g = match within {
                        Within::Function => declared.map(|s| self.gsym_of(s)),
                        _ => (self.as_identifier(&symbol.name)).map(|it| self.keep_to_unit(it)),
                    };
                    it.known_as.extend(g.map(|g| (i, g)));
                }
                (Place::Undefined, Some(s)) => {
                    let g = self.gsym_of(s);
                    self.g.link.syms[g].is_used = true;
                    if self.g.link.syms[g].fl & crate::link::G_LOCAL != 0 {
                        symbol.place = Place::InProgram(g, 0);
                    } else if symbol.binding == Binding::Weak && !self.g.link.defines(g) {
                        self.weaken_symbol(s);
                    }
                }
                (Place::Absolute(_), _) if symbol.binding == Binding::Local => {
                    let g = self.g.link.symbol_of_unit(&symbol.name, self.index);
                    let it_is = self.g.link.syms[g];
                    if within == Within::Unit || (it_is.is_used && !it_is.is_number) {
                        it.known_as.push((i, g));
                    }
                    if let (Some(s), Within::Unit) = (declared, within) {
                        it.known_as.push((i, self.keep_to_unit(self.syms[s].ident)));
                    }
                }
                (Place::Absolute(_), Some(s)) => it.known_as.push((i, self.gsym_of(s))),
                (Place::In { section, .. }, Some(s)) => {
                    let (g, ty) = (self.gsym_of(s), self.syms[s].ty);
                    if self.syms[s].fl & SF_STATIC != 0 {
                        it.known_as.push((i, g));
                    } else if it.sections[section].contents == Contents::Code
                        && self.kind(ty) == KFUNC
                        && !self.g.link.sealed
                    {
                        self.export_once(g, ty);
                    }
                }
                _ => {}
            }
        }
    }

    /// What C or a statement keeps to this unit.
    fn make_global(&mut self, name: &[u8]) {
        let declared = self.declared_at_file_scope(name);
        let to = match declared.filter(|&s| self.syms[s].fl & SF_STATIC != 0) {
            Some(s) => self.gsym_of(s),
            None => self.g.link.symbol_of_unit(name, self.index),
        };
        let l = &mut self.g.link;
        let g = l.global(name, l.syms[to].fl & crate::link::G_FUNC != 0);
        if l.defines(to) && !l.defines(g) {
            l.alias(g, to);
        }
    }

    fn export_what_c_declares(&mut self, it: &Assembled) {
        let is_function = |symbol: &&OwnSymbol| {
            matches!(symbol.place, Place::In { section, .. } if it.sections[section].contents == Contents::Code)
                && symbol.binding != Binding::Local
        };
        let me = self.index;
        for unit in 0..me {
            self.turn_into(unit);
            for symbol in it.symbols.iter().filter(is_function) {
                if let Some(s) = self.declared_at_file_scope(&symbol.name)
                    && self.syms[s].fl & SF_STATIC == 0
                    && self.kind(self.syms[s].ty) == KFUNC
                {
                    let g = self.gsym_of(s);
                    self.export_once(g, self.syms[s].ty);
                }
            }
        }
        self.turn_into(me);
    }

    fn is_function_ahead(&mut self, name: &[u8]) -> bool {
        let prefix = self.g.options.target.prefix_of_labels();
        let declared = (name.strip_prefix(prefix)).and_then(|it| self.declared_at_file_scope(it));
        declared.is_some_and(|s| {
            let (it, l) = (self.syms[s], &self.g.link);
            let body = l.syms[it.v].body;
            let is_ahead = match body {
                0 => it.ident == self.f.name || self.has_defined_function(s),
                _ => body <= self.f.body && self.g.bodies[body].tu == self.index,
            };
            self.kind(it.ty) == KFUNC && it.v != 0 && is_ahead
        })
    }

    pub(super) fn assemble_statement(
        &mut self,
        text: &[u8],
    ) -> (Result<Assembled, String>, Context) {
        let (first, before) = (self.asm.changes(), &self.asm.shared);
        let (manners, dealings, labels) = (before.manners(), before.dealings, before.labels);
        let was_usual = before.has_usual_syntax();
        let had_other_syntax = before.alternate_macros || before.x64.is_intel();
        let mut it = Assembler::new(self.g.options.target, Within::Function);
        it.shared = core::mem::take(&mut self.asm.shared);
        let mut result = self.feed(&mut it, text).and_then(|()| it.finish());
        let mut after = it.shared;
        let has_other_manners = after.manners() != manners;
        (after.formers).extend(has_other_manners.then_some(Former::Manners(manners)));
        let mut asked_for = core::mem::take(&mut after.asked_for_in_vain);
        let matters = had_other_syntax
            || after.dealings != dealings
            || after.has_changed_much(first as usize);
        let mut context = Context {
            matters,
            is_touched: matters || !was_usual || after.formers.len() != first as usize,
            defines_once: !asked_for.is_empty() && after.labels != labels,
        };
        self.asm.shared = after;
        asked_for.retain(|it| self.is_function_ahead(it));
        if !asked_for.is_empty() {
            self.asm.take_back(first);
            let names = &mut self.asm.shared.names;
            names.extend(asked_for.into_iter().map(|it| (it, Known::Address)));
            return self.assemble_statement(text);
        }
        if let Ok(it) = &mut result {
            self.connect_with_c(it, Within::Function);
            let is_number = |i: usize| matches!(it.symbols[i].place, Place::Absolute(_));
            context.matters |= it.known_as.iter().any(|it| is_number(it.0));
        }
        (result, context)
    }

    #[cold]
    pub(crate) fn asm_at_file_scope(&mut self) -> Res {
        let origin = self.place_in_text();
        self.next()?;
        self.eat(K_VOLATILE)?;
        self.expect(LP)?;
        let text = self.text_of_asm()?;
        self.expect(RP)?;
        let target = self.g.options.target;
        let mut it = (self.asm.outside.take())
            .unwrap_or_else(|| Box::new(Assembler::new(target, Within::Unit)));
        (it.origin, it.shared) = (origin, core::mem::take(&mut self.asm.shared));
        let result = self.feed(&mut it, &text);
        self.asm.shared = core::mem::take(&mut it.shared);
        self.asm.outside = Some(it);
        match result {
            Ok(()) => self.expect(SEMI),
            Err(message) => self.err_in_assembly(origin, &message),
        }
    }

    /// For the attributes `ifunc` and `symver`.
    #[cold]
    pub(crate) fn name_indirectly(&mut self, sym: u32, resolver: u32, versions: u32) -> Res {
        let (target, g) = (self.g.options.target, self.gsym_of(sym));
        let (name, mut text) = (lossy(self.g.link.name(g)), String::new());
        let versions = self.name(versions).chunk_by(|&a, _| a != b' ');
        text.extend(versions.map(|it| format!(".symver \"{name}\",{}\n", lossy(it))));
        if resolver != 0 {
            let resolver = lossy(self.name(resolver));
            if self.syms[sym].fl & SF_STATIC == 0 {
                text += &format!(".globl \"{name}\"\n");
            }
            text += &match target.arch {
                Arch::X64 => format!(
                    "\"{name}\":jmp *1f(%rip)\n2:push %rax\ncall \"{resolver}\"\nmov %rax,1f(%rip)\npop %rax\nret\n"
                ),
                Arch::Arm64 => format!(
                    "\"{name}\":adrp x16,1f\nldr x16,[x16,:lo12:1f]\nbr x16\n2:stp x29,x30,[sp,#-48]!\nmov x0,#26\nbl getauxval\n\
                    str x0,[sp,#32]\nmov x0,#16\nbl getauxval\nmov x1,#24\nstp x1,x0,[sp,#16]\nadd x1,sp,#16\norr x0,x0,#1<<62\n\
                    bl \"{resolver}\"\nadrp x1,1f\nstr x0,[x1,:lo12:1f]\nldp x29,x30,[sp],#48\nret\n"
                ),
            };
            text += &format!(
                ".data\n.p2align 3\n1:.quad 0\n.section {SECTION_OF_RESOLVERS},\"aw\"\n.p2align 3\n.quad 2b\n"
            );
        }
        let mut it = Assembler::new(target, Within::Unit);
        it.origin = self.place_in_text();
        match self.feed(&mut it, text.as_bytes()) {
            Ok(()) => self.hand_to_linker(&mut it),
            Err(message) => self.err_in_assembly(it.origin, &message),
        }
    }

    fn hand_to_linker(&mut self, it: &mut Assembler) -> Res {
        let mut assembled = match it.finish() {
            Ok(assembled) => assembled,
            Err(message) => return self.err_in_assembly(it.origin, &message),
        };
        match self.asm.is_file_of_assembly {
            true => self.export_what_c_declares(&assembled),
            false => self.connect_with_c(&mut assembled, Within::Unit),
        }
        for name in core::mem::take(&mut it.shared.global) {
            let prefix = self.g.options.target.prefix_of_labels();
            self.make_global(name.strip_prefix(prefix).unwrap_or(&name));
            it.shared.global.insert(name);
        }
        let path = self.g.files[self.main as usize].path.clone();
        self.g
            .link
            .objects
            .assembled
            .push((path, assembled, self.position));
        Ok(())
    }

    pub(crate) fn finish_asm_at_file_scope(&mut self) -> Res {
        for (name, g) in core::mem::take(&mut self.asm.undeclared) {
            let declared = self.declared_at_file_scope(&name);
            if let Some(s) = declared.filter(|&s| self.syms[s].fl & SF_STATIC != 0) {
                let to = self.gsym_of(s);
                self.g.link.syms[g].alias = to;
                self.g.link.syms[to].fl |= crate::link::G_POINTED_TO;
                self.g.link.want(to);
            }
        }
        let Some(mut it) = self.asm.outside.take() else {
            return Ok(());
        };
        it.shared = core::mem::take(&mut self.asm.shared);
        let result = self.hand_to_linker(&mut it);
        self.asm.shared = it.shared;
        result
    }

    /// Returns where it starts, unless there is none left.
    fn preprocess_line(&mut self, into: &mut Vec<u8>) -> Res<Option<u32>> {
        loop {
            let t = self.lex_n();
            if t.k() == EOF {
                if !self.pop_file()? {
                    return Ok(None);
                }
            } else if t.k() == HASH && t.has(BOL) {
                self.directive()?;
            } else {
                self.p = self.place_of(t);
                break;
            }
        }
        let start = self.p as u32;
        self.in_directive = true;
        loop {
            let t = self.next_x()?;
            if t.k() == EOL {
                break;
            }
            let word = self.spell(t);
            if t.has(SPACE)
                || (into.last().is_some_and(|&c| is_id(c) && c != b'$') && is_id(word[0]))
            {
                into.push(b' ');
            }
            into.extend(word);
        }
        self.in_directive = false;
        Ok(Some(start))
    }

    /// In place of `translation_unit`.
    pub(crate) fn file_of_assembly(&mut self, is_plain: bool) -> Res {
        self.asm.is_file_of_assembly = true;
        let mut it = Assembler::new(self.g.options.target, Within::File);
        let file = &self.g.files[self.main as usize];
        let (mut at, end) = (file.start as usize, (file.start + file.len) as usize);
        let definition = self.g.text.add(&[b"__ASSEMBLER__ 1\n"]);
        let (name, value) = self.lex_ident(definition as usize);
        self.add_macro(name, M_OBJ, value as u32);
        for line in self.g.options.ahead_of_assembly.clone() {
            if let Err(message) = self.feed(&mut it, &line) {
                return self.err_in_assembly(at as u32, &message);
            }
        }
        let mut line = Vec::new();
        loop {
            line.clear();
            if is_plain && at < end {
                let rest = &self.g.text[at..end];
                line.extend(
                    &rest[..bun_highway::narrow::index_of_char(rest, b'\n').unwrap_or(rest.len())],
                );
                it.origin = at as u32;
                at += line.len() + 1;
            } else if !is_plain && let Some(start) = self.preprocess_line(&mut line)? {
                it.origin = start;
            } else {
                return self.hand_to_linker(&mut it);
            }
            if let Err(message) = self.feed(&mut it, &line) {
                return self.err_in_assembly(it.origin, &message);
            }
        }
    }
}
