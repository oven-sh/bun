//! The files of a directory mostly import the same few modules, and the bundle's thread resolves for all of them.

use bun_ast::{ImportKind, ImportRecord, Loader, Target};
use bun_hash::FxHashMap;
use bun_resolver::Resolver;

/// A directory, as the resolver of one target sees it.
#[derive(Clone, Copy, PartialEq, Eq, Hash)]
pub(crate) struct Directory(u32);

#[derive(Clone, Copy, PartialEq, Eq, Hash)]
pub(crate) struct Specifier<'a> {
    directory: Directory,
    kind: u8,
    text: &'a [u8],
}

impl Directory {
    /// `None` if more than the text and the kind of `record` decide what it imports.
    pub(crate) fn specifier<'a>(self, record: &ImportRecord<'a>) -> Option<Specifier<'a>> {
        let is_plain = record.loader.is_none()
            && record.tag != bun_ast::ImportRecordTag::BakeResolveToSsrGraph
            && matches!(
                record.kind,
                ImportKind::Stmt | ImportKind::Require | ImportKind::Dynamic
            );
        is_plain.then_some(Specifier {
            directory: self,
            kind: record.kind as u8,
            text: record.path.text,
        })
    }
}

#[derive(Default)]
pub(crate) struct ResolvedSpecifiers<'a> {
    directories: FxHashMap<(&'a [u8], u8), Directory>,
    /// Paths, not source indices: `module.exports = require()` gives a path another index once it is parsed.
    files: FxHashMap<Specifier<'a>, (&'a [u8], Loader)>,
    dir_cache_bust_count: usize,
}

impl<'a> ResolvedSpecifiers<'a> {
    pub(crate) fn directory(&mut self, path: &'a [u8], target: Target) -> Directory {
        let next = Directory(self.directories.len() as u32);
        *self.directories.entry((path, target as u8)).or_insert(next)
    }

    pub(crate) fn get(&mut self, specifier: Specifier<'a>) -> Option<(&'a [u8], Loader)> {
        let count = Resolver::dir_cache_bust_count();
        if core::mem::replace(&mut self.dir_cache_bust_count, count) != count {
            self.forget();
        }
        self.files.get(&specifier).copied()
    }

    pub(crate) fn put(&mut self, specifier: Specifier<'a>, path: &'a [u8], loader: Loader) {
        self.files.insert(specifier, (path, loader));
    }

    /// For when the resolver may have other answers from now on.
    pub(crate) fn forget(&mut self) {
        self.files = FxHashMap::default();
    }
}
