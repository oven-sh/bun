use bun_core::strings;
use bun_sema::atom::{Atom, Interner};
use bun_sema::hir::{
    ExprId, File, Flags, ImportEqualsTarget, ModuleName, StmtId, StmtKind, end_of_expr,
    names_bound_by, start_of,
};
use bun_sema::resolve::{Dialect, ScriptKind};
use bun_sema::session::Session;
use bun_sema::util::{FxHashSet, SharedSort};
use std::cmp::Reverse;

macro_rules! cat {
    ($($piece:expr),+ $(,)?) => { [$(&$piece[..]),+].concat() };
}
pub(super) use cat;

/// The text of a declaration file, and its syntax tree.
pub(super) struct Parsed<'a, 's> {
    pub(super) text: &'a [u8],
    pub(super) hir: File<'s>,
    atoms: &'a Interner<'s>,
    /// Where the module specifiers start. Sorted.
    specifiers: Vec<u32>,
}

pub(super) fn with_parsed<R>(text: &[u8], read: impl FnOnce(&Parsed<'_, '_>) -> R) -> R {
    let session = Session::new();
    read(&Parsed::new(text, &session, &Interner::new_in(&session)))
}

impl<'a, 's> Parsed<'a, 's> {
    fn new(text: &'a [u8], session: &'s Session, atoms: &'a Interner<'s>) -> Self {
        let hir = bun_sema_parser::summarize_as(
            Dialect::default(),
            session.arena(),
            b"/a.d.ts",
            Some(ScriptKind::Ts),
            text,
            atoms,
            false,
            true,
        );
        let mut specifiers: Vec<u32> = hir.specifier_uses.iter().map(|it| it.pos).collect();
        specifiers.sort_unstable();
        Parsed {
            text,
            hir,
            atoms,
            specifiers,
        }
    }

    pub(super) fn name(&self, atom: Atom) -> &'a [u8] {
        self.atoms.bytes(atom)
    }

    /// The first one from `start` on, with its quotes.
    pub(super) fn specifier_after(&self, start: u32) -> Option<(u32, u32)> {
        let index = self.specifiers.partition_point(|&it| it < start);
        let pos = *self.specifiers.get(index)?;
        Some((pos, end_of_string_literal(self.text, pos as usize)? as u32))
    }

    /// Without the line ending.
    pub(super) fn line_at(&self, pos: u32) -> (u32, u32) {
        let (before, after) = self.text.split_at((pos as usize).min(self.text.len()));
        let start = strings::last_index_of_char(before, b'\n').map_or(0, |it| it + 1);
        let start = start.max(start_of_directives(self.text).min(before.len()));
        let rest = strings::index_of_any(after, b"\r\n").unwrap_or(after.len());
        (start as u32, (before.len() + rest) as u32)
    }

    pub(super) fn declares_ambient_module(&self, name: &[u8]) -> bool {
        let is_meant =
            |it: ModuleName| matches!(it, ModuleName::String(it) if self.name(it) == name);
        !self.hir.has_module_syntax && self.hir.modules.iter().any(|it| is_meant(it.name))
    }

    pub(super) fn slice(&self, start: u32, end: u32) -> &'a [u8] {
        (self.text.get(start as usize..end as usize)).unwrap_or_default()
    }

    pub(super) fn expression(&self, it: ExprId) -> &'a [u8] {
        self.slice(start_of(&self.hir, it), end_of_expr(&self.hir, it))
    }

    pub(super) fn top_level(&self) -> impl Iterator<Item = StmtId> + '_ {
        self.hir.ids(self.hir.body)
    }

    /// Without the comments before it.
    pub(super) fn range(&self, statement: StmtId) -> (u32, u32) {
        (self.hir[statement].start, self.hir[statement].loc.end)
    }

    pub(super) fn modifiers(&self, statement: StmtId) -> Flags {
        (self.hir).modifiers_to_flags(self.hir.stmt_modifiers(statement))
    }

    /// The modifier, and the space after it.
    pub(super) fn range_of_modifier(&self, statement: StmtId, flag: Flags) -> Option<(u32, u32)> {
        let start = (self.hir).find_modifier(self.hir.stmt_modifiers(statement), flag)?;
        let rest = self.text.get(start as usize..)?;
        let word = rest
            .iter()
            .take_while(|it| it.is_ascii_alphabetic())
            .count();
        let space = rest[word..]
            .iter()
            .take_while(|it| it.is_ascii_whitespace());
        Some((start, start + (word + space.count()) as u32))
    }

    /// The names that `statement` binds in its scope.
    pub(super) fn names_bound_by(&self, statement: StmtId) -> Vec<&'a [u8]> {
        let hir = &self.hir;
        let names = match hir[statement].kind {
            StmtKind::Var(declarations) => {
                let mut bound = Vec::new();
                for declaration in declarations.iter() {
                    names_bound_by(hir, hir[declaration].pat, &mut bound);
                }
                bound.into_iter().map(|it| it.0).collect()
            }
            StmtKind::Fn(it) => vec![hir[it].name],
            StmtKind::Class(it) => vec![hir[it].name],
            StmtKind::Interface(it) => vec![hir[it].name],
            StmtKind::TypeAlias(it) => vec![hir[it].name],
            StmtKind::Enum(it) => vec![hir[it].name],
            StmtKind::Module(it) => match hir[it].name {
                ModuleName::Ident(name) => vec![name],
                _ => Vec::new(),
            },
            StmtKind::Import(it) => (hir[it].named.iter().map(|named| hir[named].local))
                .chain([hir[it].default, hir[it].namespace])
                .collect(),
            StmtKind::ImportEquals(it) => vec![hir[it].name],
            _ => Vec::new(),
        };
        let names = names.into_iter().filter(|it| it.is_some());
        names.map(|it| self.name(it)).collect()
    }

    /// `getModuleInstanceState(statement) == ModuleInstanceStateNonInstantiated`, or a reason to doubt it.
    pub(super) fn only_declares_types(&self, statement: StmtId) -> bool {
        match self.hir[statement].kind {
            StmtKind::Empty | StmtKind::Interface(_) | StmtKind::TypeAlias(_) => true,
            StmtKind::Import(_) | StmtKind::ImportEquals(_) => {
                !self.modifiers(statement).contains(Flags::EXPORT)
            }
            StmtKind::Module(it) => {
                (self.hir.ids(self.hir[it].body)).all(|it| self.only_declares_types(it))
            }
            StmtKind::ExportNamed(it) => self.hir[it].items.is_empty(),
            _ => false,
        }
    }

    /// At the top level of a declaration file, such a statement starts with `export` or `declare` (TS1046).
    pub(super) fn needs_declare(&self, statement: StmtId) -> bool {
        matches!(
            self.hir[statement].kind,
            StmtKind::Var(_)
                | StmtKind::Fn(_)
                | StmtKind::Class(_)
                | StmtKind::Enum(_)
                | StmtKind::Module(_)
        )
    }

    /// `isAnExternalModuleIndicatorNode`, except for `import "m";`.
    pub(super) fn binds_or_exports(&self, statement: StmtId) -> bool {
        match self.hir[statement].kind {
            StmtKind::Import(it) => {
                let import = &self.hir[it];
                import.default.is_some() || import.namespace.is_some() || import.has_named_imports
            }
            StmtKind::ImportEquals(it)
                if matches!(self.hir[it].target, ImportEqualsTarget::Require(_)) =>
            {
                true
            }
            StmtKind::ExportNamed(_)
            | StmtKind::ExportStar { .. }
            | StmtKind::ExportDefault(_)
            | StmtKind::ExportAssign(_) => true,
            _ => self.modifiers(statement).contains(Flags::EXPORT),
        }
    }
}

/// Where a `/// <reference>` can be added.
pub(super) fn start_of_directives(text: &[u8]) -> usize {
    let start = text.len() - text.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(text).len();
    match text[start..].starts_with(b"#!") {
        true => strings::index_of_char_usize(text, b'\n').map_or(text.len(), |at| at + 1),
        false => start,
    }
}

/// Makes up names that a file doesn't have.
#[derive(Default)]
pub(super) struct FreshNames(FxHashSet<Vec<u8>>);

impl FreshNames {
    pub(super) fn like(&mut self, parsed: &Parsed<'_, '_>, name: &[u8]) -> Vec<u8> {
        let mut fresh = match bun_core::lexer::is_identifier(name) {
            true => cat!(b"_", name),
            false => b"_exported".to_vec(),
        };
        let length = fresh.len();
        let mut count = 0;
        while parsed.atoms.lookup(&fresh).is_some() || self.0.contains(&fresh) {
            count += 1;
            fresh.truncate(length);
            fresh.extend_from_slice(format!("_{count}").as_bytes());
        }
        self.0.insert(fresh.clone());
        fresh
    }
}

/// Replacements in a text. One that starts inside of another is left out.
#[derive(Default)]
pub(super) struct Edits(Vec<(u32, u32, Vec<u8>)>);

impl Edits {
    pub(super) fn replace(&mut self, (start, end): (u32, u32), with: impl Into<Vec<u8>>) {
        self.0.push((start, end, with.into()));
    }

    pub(super) fn insert(&mut self, at: u32, text: impl Into<Vec<u8>>) {
        self.replace((at, at), text);
    }

    /// With its line, if nothing else is on it.
    pub(super) fn remove(&mut self, text: &[u8], (start, end): (u32, u32)) {
        let is_blank = |it: &&u8| matches!(it, b' ' | b'\t');
        let before = text.get(..start as usize).unwrap_or_default();
        let indent = before.iter().rev().take_while(is_blank).count();
        let ending = line_ending(text.get(end as usize..).unwrap_or_default());
        let starts_line = before[..before.len() - indent]
            .last()
            .is_none_or(|&it| it == b'\n');
        match starts_line && !ending.is_empty() {
            true => self.replace((start - indent as u32, end + ending.len() as u32), b""),
            false => self.replace((start, end), b""),
        }
    }

    pub(super) fn apply(mut self, text: &[u8]) -> (Vec<u8>, Moved) {
        (self.0).shared_sort_by_key(|it| (it.0, it.0 != it.1, Reverse(it.1)));
        let mut out = Vec::with_capacity(text.len());
        let mut moved = Moved(Vec::with_capacity(self.0.len()));
        let mut copied = 0;
        for (start, end, with) in self.0 {
            if start < copied || end < start || end as usize > text.len() {
                continue;
            }
            out.extend_from_slice(&text[copied as usize..start as usize]);
            out.extend(with);
            copied = end;
            moved.0.push((start, end, out.len() as u32));
        }
        out.extend_from_slice(&text[copied as usize..]);
        (out, moved)
    }
}

/// The range of each replacement in the old text, and where it ends in the new one.
pub(super) struct Moved(Vec<(u32, u32, u32)>);

impl Moved {
    /// What is inserted at `start` or at `end` is outside of the range. `None`: a replacement has taken its place.
    pub(super) fn range(&self, (start, end): (u32, u32)) -> Option<(u32, u32)> {
        let after = |count: usize, pos: u32| match count.checked_sub(1).map(|it| self.0[it]) {
            Some((_, old_end, new_end)) => Some(pos.checked_sub(old_end)? + new_end),
            None => Some(pos),
        };
        let before_start = self.0.partition_point(|it| it.1 <= start);
        let is_replaced = (self.0.get(before_start)).is_some_and(|it| it.0 < start);
        let before_end = self.0.partition_point(|it| it.0 < end);
        (!is_replaced).then_some(())?;
        Some((after(before_start, start)?, after(before_end, end)?))
    }
}

pub(super) fn line_ending(text: &[u8]) -> &[u8] {
    match text {
        [b'\r', b'\n', ..] => b"\r\n",
        [b'\n', ..] => b"\n",
        _ => b"",
    }
}

pub(super) fn end_line(text: &mut Vec<u8>) {
    if text.last().is_some_and(|&it| it != b'\n') {
        text.push(b'\n');
    }
}

pub(super) fn end_of_string_literal(text: &[u8], start: usize) -> Option<usize> {
    let quote = *text.get(start).filter(|it| matches!(it, b'"' | b'\''))?;
    let mut at = start + 1;
    loop {
        match *text.get(at)? {
            b'\\' => at += 2,
            byte if byte == quote => return Some(at + 1),
            _ => at += 1,
        }
    }
}

pub(super) fn quoted(text: &[u8]) -> Vec<u8> {
    let mut out = vec![b'"'];
    for &byte in text {
        match byte {
            b'"' | b'\\' => out.extend([b'\\', byte]),
            0..32 => out.extend_from_slice(format!("\\x{byte:02x}").as_bytes()),
            _ => out.push(byte),
        }
    }
    out.push(b'"');
    out
}

/// `local as exported`, for `export { }`.
pub(super) fn export_specifier(local: &[u8], exported: &[u8]) -> Vec<u8> {
    match bun_core::lexer::is_identifier(exported) {
        true if local == exported => local.to_vec(),
        true => cat!(local, b" as ", exported),
        false => cat!(local, b" as ", quoted(exported)),
    }
}

pub(super) fn braced(items: &[Vec<u8>]) -> Vec<u8> {
    match items.is_empty() {
        true => b"{}".to_vec(),
        false => cat!(b"{ ", items.join(&b", "[..]), b" }"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use bstr::BStr;

    #[test]
    fn a_range_moves_with_the_text() {
        let text = b"import a = require(\"m\");";
        let mut edits = Edits::default();
        edits.replace((8, 19), b" from ");
        edits.replace((22, 23), b"");
        edits.insert(22, b" with {}");
        let (out, moved) = edits.apply(text);
        assert_eq!(BStr::new(&out), "import a from \"m\" with {};");
        assert_eq!(moved.range((19, 22)), Some((14, 17)));
        assert_eq!(moved.range((0, 24)), Some((0, out.len() as u32)));
        assert_eq!(moved.range((11, 18)), None);
    }

    #[test]
    fn an_edit_inside_of_another_is_left_out() {
        let mut edits = Edits::default();
        edits.replace((0, 5), b"any");
        edits.replace((2, 3), b"never");
        assert_eq!(BStr::new(&edits.apply(b"A<B>;;").0), "any;");
    }

    #[test]
    fn a_removed_statement_takes_its_line_with_it() {
        for (text, range, expected) in [
            ("a;\n  b;\nc;\n", (5, 7), "a;\nc;\n"),
            ("a;\r\nb;\r\n", (0, 2), "b;\r\n"),
            ("a; b;\n", (3, 5), "a; \n"),
        ] {
            let mut edits = Edits::default();
            edits.remove(text.as_bytes(), range);
            assert_eq!(BStr::new(&edits.apply(text.as_bytes()).0), expected);
        }
    }
}
