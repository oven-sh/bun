use std::borrow::Cow;
use std::iter::successors;

use bun_core::strings::index_of_char_usize;
use bun_sema::atom::{Atom, written_name};
use bun_sema::bind::{Bound, PrivateNameId, ScopeId, ScopeKind, SymbolId};
use bun_sema::erasure::ReplacedText;
use bun_sema::hir::{ClassId, ExprFlags, ExprId, ExprKind, File, MemberId};
use bun_sema::program::FileId;
use smallvec::SmallVec;

use super::FileLowering;
use super::shown_names::append_number;
use crate::ir::{PropertyKeyId, StringId};
use crate::load::SourceKind;

/// A direct eval finds private names as they are written. Every class that has the same outermost class around it as the eval
/// keeps its names: a short one could be the written name of a class around it.
fn keeps_private_names(hir: &File<'_>, bound: &Bound<'_>, class: ClassId) -> bool {
    let evals = bound.runtime.eval_scopes();
    if evals.is_empty() {
        return false;
    }
    let parent_of = |&scope: &ScopeId| bound.runtime_parent_scope(hir, scope).some();
    let scopes_around = |scope: ScopeId| successors(scope.some(), parent_of);
    let is_of_class =
        |scope: &ScopeId| matches!(bound.scopes[scope.idx()].kind, ScopeKind::Class(_));
    let outermost = scopes_around(bound.class_scope[class.idx()])
        .filter(is_of_class)
        .last();
    let mut evals = evals.iter();
    evals.any(|(_, eval)| scopes_around(eval.scope).any(|scope| Some(scope) == outermost))
}

fn length_of_private_name(text: &[u8]) -> usize {
    let mut length = 1;
    loop {
        length += match text.get(length..) {
            Some([b'\\', b'u', b'{', rest @ ..]) => {
                let Some(end) = index_of_char_usize(rest, b'}') else {
                    return length;
                };
                end + 4
            }
            Some([b'\\', b'u', ..]) => 6,
            Some([byte, ..])
                if byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'$') || *byte >= 0x80 =>
            {
                1
            }
            _ => return length,
        };
    }
}

impl<'p> FileLowering<'_, '_, 'p, '_> {
    fn shortens_private_names(&self) -> bool {
        self.inputs.options.minifies_identifiers || self.inputs.options.obfuscates
    }

    fn shortens_private_names_of(&self, home: FileId) -> bool {
        self.shortens_private_names()
            && match self.inputs.sources.kind(home) {
                SourceKind::Program | SourceKind::Data | SourceKind::TypesOnly => true,
                SourceKind::RuntimeModule(_) | SourceKind::RuntimeFunctions => false,
            }
    }

    fn written_private_name(&self, home: FileId, name: PrivateNameId) -> &'p [u8] {
        let bound = self.queries.files().bound(home);
        written_name(self.queries.atom_bytes(bound.private_name(name).name))
    }

    fn append_number_in_file(&self, home: FileId, number: usize, text: &mut SmallVec<[u8; 24]>) {
        append_number(number * self.inputs.files.len() + home.idx(), text);
    }

    /// `None` if the name is shown as it is written.
    fn short_private_name(&self, home: FileId, name: PrivateNameId) -> Option<SmallVec<[u8; 24]>> {
        if !self.shortens_private_names_of(home) {
            return None;
        }
        let files = self.queries.files();
        let (hir, bound) = (files.hir(home), files.bound(home));
        let class = bound.private_name(name).class;
        if hir.is_in_known_evaluation(hir[class].start) || keeps_private_names(hir, bound, class) {
            return None;
        }
        let mut text = SmallVec::from_slice(b"#");
        self.append_number_in_file(home, name.idx(), &mut text);
        Some(text)
    }

    pub(in crate::lower) fn intern_private_name(
        &mut self,
        home: FileId,
        name: PrivateNameId,
    ) -> StringId {
        let written = self.written_private_name(home, name);
        if !self.shortens_private_names() {
            return self.intern_bytes(written);
        }
        if let Some(&text) = self.shown_names.private_names.get(&(home, name)) {
            return text;
        }
        let short = self.short_private_name(home, name);
        let shown = short.as_deref().unwrap_or(written);
        self.list_written_name(shown, written);
        let text = self.intern_bytes(shown);
        self.shown_names.private_names.insert((home, name), text);
        text
    }

    pub(in crate::lower) fn intern_decorator_context_name(
        &mut self,
        name: PrivateNameId,
    ) -> StringId {
        if self.inputs.options.obfuscates {
            return self.intern_private_name(self.file, name);
        }
        let written = self.written_private_name(self.file, name);
        self.intern_bytes(written)
    }

    pub(in crate::lower) fn intern_private_name_of_member(
        &mut self,
        home: FileId,
        member: MemberId,
        written: Atom,
    ) -> StringId {
        let bound = self.queries.files().bound(home);
        let name = match bound.runtime.is_computed() {
            true => bound.private_name_of_member(member),
            false => None,
        };
        if let Some(name) = name {
            return self.intern_private_name(home, name);
        }
        if !self.shortens_private_names_of(home) {
            return self.intern_bytes(written_name(self.queries.atom_bytes(written)));
        }
        let mut text = SmallVec::from_slice(b"#");
        self.append_number_in_file(home, member.idx(), &mut text);
        self.intern_bytes(&text)
    }

    /// `state` is the variable that a compiled class keeps the values of a private name in.
    pub(in crate::lower) fn intern_private_state_name(
        &mut self,
        home: FileId,
        state: SymbolId,
    ) -> StringId {
        if !self.shortens_private_names_of(home) {
            let name = self.queries.files().bound(home).symbol(state).name;
            return self.intern_bytes(written_name(self.queries.atom_bytes(name)));
        }
        let mut text = SmallVec::new();
        self.append_number_in_file(home, state.idx(), &mut text);
        self.intern_bytes(&text)
    }

    /// The key that an error shows where no object has the private name.
    pub(in crate::lower) fn shown_private_key(&mut self, name: PrivateNameId) -> PropertyKeyId {
        if !self.shortens_private_names_of(self.file) {
            return self.name_key(self.bound.private_name(name).name);
        }
        let text = self.intern_private_name(self.file, name);
        self.text_key(text)
    }

    /// What is shown of the name at `reference`, which may be a property's too.
    #[optimize(speed)]
    pub(in crate::lower) fn name_shown_at(
        &self,
        reference: ExprId,
        written: Atom,
    ) -> Cow<'p, [u8]> {
        let short = match self.shortens_private_names_of(self.file) {
            true => (self.bound.private_name_of_reference(reference))
                .and_then(|name| self.short_private_name(self.file, name)),
            false => None,
        };
        match short {
            Some(short) => Cow::Owned(short.into_vec()),
            None => Cow::Borrowed(written_name(self.queries.atom_bytes(written))),
        }
    }

    /// Where the private name of a member stands in the file, and the name.
    pub(in crate::lower) fn find_private_name_in_text(
        &self,
        member: MemberId,
    ) -> Option<((u32, u32), Vec<u8>)> {
        let name = self.bound.private_name_of_member(member)?;
        let written = self.written_private_name(self.file, name);
        let start = self.hir[member].name_pos;
        let text = self.hir.text.get(start as usize..)?;
        let length = match text.starts_with(written) {
            true => written.len(),
            false => length_of_private_name(text),
        };
        Some(((start, start + length as u32), written.to_vec()))
    }

    pub(in crate::lower) fn find_private_names_in_text(&self) -> Vec<ReplacedText> {
        let (hir, bound) = (self.hir, self.bound);
        if !self.shortens_private_names_of(self.file) {
            return Vec::new();
        }
        let members = (0..hir.members.len() as u32).map(MemberId);
        let members = members.filter_map(|member| {
            Some((hir[member].name_pos, bound.private_name_of_member(member)?))
        });
        let references = (0..hir.exprs.len() as u32).map(ExprId);
        let references = references.filter_map(|reference| {
            let start = match hir[reference].kind {
                ExprKind::PrivateIdentifier(_) => hir[reference].pos,
                ExprKind::Dot { .. }
                    if hir.expr_flags(reference).contains(ExprFlags::PRIVATE_NAME) =>
                {
                    hir.name_pos(reference)
                }
                _ => return None,
            };
            Some((start, bound.private_name_of_reference(reference)?))
        });
        let names = members.chain(references).filter_map(|(start, name)| {
            let written = self.written_private_name(self.file, name);
            let text = hir.text.get(start as usize..)?;
            let short = self.short_private_name(self.file, name)?;
            let length = match text.starts_with(written) {
                true => written.len(),
                false => length_of_private_name(text),
            };
            text.starts_with(b"#").then(|| ReplacedText {
                start,
                end: start + length as u32,
                text: short.into_boxed_slice(),
            })
        });
        names.collect()
    }
}
