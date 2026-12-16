//! No types are saved, so the check of one file infers the types of all that it imports, one after the other. That can take longer
//! than all threads need for the whole program. Threads without a file infer them first (`Checker::infer_ahead`).

use super::affected::with_key;
use super::state::{File, IS_CHECKED};
use bun_sema::program::surface::{EVERYTHING, Import, Name, STAR, Surface};
use bun_sema::program::{FileId, Files, Sym};
use bun_sema::util::{FxHashMap, FxHashSet, SharedSort};
use std::cell::OnceCell;
use std::collections::hash_map::Entry;

/// A file's index, and one of its `Surface::parts`.
type Part = (u32, u32);

struct Graph<'a> {
    files: &'a [File<'a>],
    /// With `Surface::imports` sorted by part.
    surfaces: Vec<OnceCell<Box<Surface>>>,
}

impl Graph<'_> {
    fn surface(&self, file: u32) -> &Surface {
        self.surfaces[file as usize].get_or_init(|| {
            let mut surface = self.files[file as usize].surface();
            surface.imports.shared_sort_unstable_by_key(|it| it.part);
            Box::new(surface)
        })
    }

    fn targets(&self, file: u32, specifier: Name) -> impl Iterator<Item = u32> {
        let edges = &self.files[file as usize].edges;
        let targets = with_key(edges, specifier, |it| it.specifier).iter();
        (targets.map(|it| it.target)).filter(|&it| self.files[it as usize].has(IS_CHECKED))
    }

    fn add_imported(&self, file: u32, import: &Import, parts: &mut Vec<Part>) {
        let mut pending: Vec<u32> = self.targets(file, import.specifier).collect();
        let mut with_stars = FxHashSet::default();
        while let Some(file) = pending.pop() {
            let surface = self.surface(file);
            let exports = match import.name {
                EVERYTHING | STAR => &surface.exports[..],
                name => with_key(&surface.exports, name, |it| it.name),
            };
            if !exports.is_empty() {
                return parts.extend(exports.iter().map(|it| (file, it.part)));
            }
            let stars = with_key(&surface.exports, STAR, |it| it.name);
            if !stars.is_empty() && with_stars.insert(file) {
                let stars = surface.imports.iter().filter(|it| it.name == STAR);
                pending.extend(stars.flat_map(|it| self.targets(file, it.specifier)));
            }
        }
    }

    fn used_by(&self, (file, part): Part) -> Vec<Part> {
        let surface = self.surface(file);
        let uses = with_key(&surface.uses, part, |it| it.from).iter();
        let mut parts = uses.map(|it| (file, it.to)).collect();
        for import in with_key(&surface.imports, part, |it| it.part) {
            self.add_imported(file, import, &mut parts);
        }
        parts
    }
}

/// The declarations with inferred types that the affected files lead to. Each comes after those that it mentions, except in a
/// cycle. `index_of`: by `FileId`. It gives up once `is_too_late`.
pub(super) fn declarations_to_infer(
    loaded: &Files<'_>,
    files: &[File],
    is_affected: &[bool],
    index_of: &[u32],
    is_too_late: &dyn Fn() -> bool,
) -> Option<Vec<Sym>> {
    let surfaces = files.iter().map(|_| OnceCell::new()).collect();
    let graph = Graph { files, surfaces };
    // The length of the longest chain of such declarations that begins at a part.
    let mut heights: FxHashMap<Part, u32> = FxHashMap::default();
    let mut found: Vec<(u32, u32, Name)> = Vec::new();
    let mut pending: Vec<(Part, Option<Vec<Part>>)> = Vec::new();
    for root in (0..files.len() as u32).filter(|&it| is_affected[it as usize]) {
        let mut imported = Vec::new();
        for import in &graph.surface(root).imports {
            graph.add_imported(root, import, &mut imported);
        }
        pending.extend(imported.into_iter().map(|it| (it, None)));
        while let Some((part, used)) = pending.pop() {
            if is_too_late() {
                return None;
            }
            if let Some(used) = used {
                let below = used.iter().filter_map(|it| heights.get(it)).max();
                let inferred = with_key(&graph.surface(part.0).inferred, part.1, |it| it.part);
                let height = below.unwrap_or(&0) + u32::from(!inferred.is_empty());
                found.extend(inferred.iter().map(|it| (height, part.0, it.name)));
                heights.insert(part, height);
            } else if !is_affected[part.0 as usize]
                && let Entry::Vacant(entry) = heights.entry(part)
            {
                entry.insert(0);
                let used = graph.used_by(part);
                pending.push((part, Some(used.clone())));
                pending.extend(used.into_iter().map(|it| (it, None)));
            }
        }
    }
    found.shared_sort_unstable();
    let ids: FxHashMap<u32, FileId> = index_of.iter().copied().zip((0..).map(FileId)).collect();
    let mut symbols: FxHashMap<u32, FxHashMap<Name, Sym>> = FxHashMap::default();
    let symbol_of = |(_, file, name)| {
        let id = *ids.get(&file)?;
        let of_file = symbols
            .entry(file)
            .or_insert_with(|| loaded.top_level_symbols(id));
        of_file.get(&name).copied()
    };
    Some(found.into_iter().filter_map(symbol_of).collect())
}
