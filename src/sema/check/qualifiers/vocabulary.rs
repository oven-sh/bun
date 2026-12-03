//! The origins that the program declares, and the text of qualifiers.

use crate::hir::{self, Qualifier, QualifierKind, TypeNodeId};
use crate::program::{FileId, Files};
use bun_core::strings;

/// A set of origins. Bit `i` stands for `Vocabulary::origins[i]`.
pub(in crate::check) type Origins = u64;

const MAX_ORIGINS: usize = 64;

pub(in crate::check) struct Origin {
    name: Box<[u8]>,
    /// The number of `>` before it. 0 is the most trusted.
    level: u32,
}

/// `None`: no file of the program has a qualifier, so nothing is checked.
#[derive(Default)]
pub(in crate::check) struct Vocabulary {
    pub(super) origins: Vec<Origin>,
    /// Each `origin` declaration after the first, which is an error.
    pub(super) redeclared: Vec<(FileId, u32, u32)>,
    pub(super) too_many: Option<(FileId, u32, u32)>,
}

impl Vocabulary {
    pub(in crate::check) fn read(files: &Files<'_>) -> Option<Vocabulary> {
        let mut found: Option<Vocabulary> = None;
        for &file in files.order {
            let hir = files.hir(file);
            // TypeScript has an error for `Promise<T, E>`, which has to stay where nothing else is used.
            let is_used = |it: &Qualifier| it.kind != QualifierKind::Rejects;
            if hir.origins.is_empty() && !hir.qualifiers.iter().any(is_used) {
                continue;
            }
            let all = found.get_or_insert_default();
            for &(start, end) in hir.origins.iter() {
                if !all.origins.is_empty() {
                    all.redeclared.push((file, start, end));
                    continue;
                }
                all.declare(&hir.text[start as usize..end as usize]);
                if all.origins.len() > MAX_ORIGINS {
                    all.origins.truncate(MAX_ORIGINS);
                    all.too_many = Some((file, start, end));
                }
            }
        }
        found
    }

    fn declare(&mut self, text: &[u8]) {
        let mut level = 0;
        let mut at = 0;
        while at < text.len() {
            let end_of_comment: Option<&[u8]> = match text[at..] {
                [b'/', b'/', ..] => Some(b"\n"),
                [b'/', b'*', ..] => Some(b"*/"),
                _ => None,
            };
            if let Some(end) = end_of_comment {
                let len = strings::index_of(&text[at + 2..], end);
                at = len.map_or(text.len(), |len| at + 2 + len + end.len());
                continue;
            }
            let is_part = |b: u8| b.is_ascii_alphanumeric() || b == b'_' || b == b'$' || b >= 0x80;
            let len = text[at..].iter().take_while(|&&b| is_part(b)).count();
            if len > 0 {
                let name = text[at..at + len].into();
                self.origins.push(Origin { name, level });
                at += len;
                continue;
            }
            level += u32::from(text[at] == b'>');
            at += 1;
        }
    }

    pub(super) fn find(&self, name: &[u8]) -> Option<Origins> {
        let at = self.origins.iter().position(|it| *it.name == *name)?;
        Some(1 << at)
    }

    /// What a literal has: the most trusted origin.
    pub(super) fn most_trusted(&self) -> Origins {
        u64::from(!self.origins.is_empty())
    }

    pub(super) fn is_opaque(&self, origins: Origins) -> bool {
        self.find(b"guest")
            .is_some_and(|guest| origins & guest != 0)
    }

    /// True if each of `origins` is trusted at least as much as `least`, which is one origin.
    pub(super) fn is_trusted(&self, origins: Origins, least: Origins) -> bool {
        let limit = match self.origins.get(least.trailing_zeros() as usize) {
            Some(limit) => limit.level,
            None => return true,
        };
        (self.origins.iter().enumerate())
            .filter(|(at, _)| origins >> at & 1 != 0)
            .all(|(_, it)| it.level <= limit)
    }

    /// The least trusted ones, as in `repo | model`.
    pub(super) fn print(&self, origins: Origins) -> Vec<u8> {
        let of_set = || (self.origins.iter().enumerate()).filter(|it| origins >> it.0 & 1 != 0);
        let last = of_set().map(|it| it.1.level).max();
        let mut out = Vec::new();
        for (_, it) in of_set().filter(|it| Some(it.1.level) == last) {
            if !out.is_empty() {
                out.extend_from_slice(b" | ");
            }
            out.extend_from_slice(&it.name);
        }
        out
    }
}

pub(super) fn qualifiers_of<'h>(hir: &'h hir::File<'_>, ty: TypeNodeId) -> &'h [Qualifier] {
    hir.qualifiers_of(ty)
}

pub(super) fn qualifier_of(
    hir: &hir::File<'_>,
    ty: TypeNodeId,
    kind: QualifierKind,
) -> Option<Qualifier> {
    let mut all = qualifiers_of(hir, ty).iter();
    all.find(|it| it.kind == kind).copied()
}

/// `text` without white space, and with one kind of quotes.
pub(super) fn compact(text: &[u8]) -> Box<[u8]> {
    let text = text.iter().filter(|b| !b.is_ascii_whitespace());
    text.map(|&b| if b == b'\'' { b'"' } else { b }).collect()
}

/// The operand of `qualifier`, compact.
pub(super) fn operand_text(hir: &hir::File<'_>, qualifier: &Qualifier) -> Box<[u8]> {
    let (start, end) = qualifier.operand;
    compact(&hir.text[start as usize..end as usize])
}
