//! One bundle-wide name for every binding that crosses a chunk boundary.
//!
//! Left to themselves, the chunk that declares a binding and each chunk that
//! imports it rename it independently, and the printer bridges the two with
//! `export { x as Qc }` / `import { Qc as ur }`. Instead, once every chunk's
//! renamer has counted symbol uses, each such binding gets a single name —
//! the shortest free names going to the most used bindings when minifying,
//! otherwise its own name made unique among them — and every chunk's renamer
//! pins that name before naming anything else. Exporter, alias and importer
//! then agree, so both clauses print bare names (but see `alias_overrides`).

use crate::mal_prelude::*;
use bun_ast::{ImportKind, ImportRecordFlags, Ref};
use bun_collections::StringHashMap;
use bun_hash::FxHashMap;
use bun_sort::SortByNumber;

use crate::bun_renamer as renamer;
use crate::bun_renamer::ChunkRenamer;
use crate::chunk::{ChunkOutput, Content};
use crate::linker_context::post_process_js_chunk::external_export_stars;
use crate::{Chunk, LinkerContext};
use std::io::Write as _;

/// The bindings in a deterministic order: chunk by chunk, each chunk's
/// cross-chunk exports in their (stable-ref sorted) clause order.
fn cross_chunk_refs(chunks: &[Chunk]) -> Vec<Ref> {
    let mut refs = Vec::new();
    for chunk in chunks {
        if let Content::Javascript(js) = &chunk.content {
            refs.extend_from_slice(js.exports_to_other_chunks.keys());
        }
    }
    refs
}

fn prints_require_error(c: &LinkerContext, file: usize) -> bool {
    let missing = ImportRecordFlags::HANDLES_IMPORT_ERRORS | ImportRecordFlags::WAS_UNRESOLVED;
    let records = &c.graph.ast.items_import_records()[file];
    (c.graph.ast.items_parts()[file].iter().enumerate())
        .filter(|&(index, _)| c.graph.parts_live[file].is_set(index))
        .flat_map(|(_, part)| part.import_record_indices.iter())
        .map(|&index| &records[index as usize])
        .any(|it| {
            it.kind == ImportKind::Require && it.path.is_disabled && it.flags.contains(missing)
        })
}

/// Names no chunk may use for a cross-chunk binding: keywords and the like,
/// plus every unbound or must-not-be-renamed name in any module scope of the
/// bundle. A per-chunk renamer only avoids its own chunk's; a bundle-wide
/// name has to avoid all of them.
fn reserved_names(c: &LinkerContext, chunks: &[Chunk]) -> StringHashMap<u32> {
    let mut reserved =
        renamer::compute_initial_reserved_names(c.options.output_format, c.options.keep_names);
    // The printer writes `globalThis.Bun` and the `new Error` of `print_require_error` without a symbol.
    reserved.put(b"globalThis", 1);
    let scopes = c.graph.ast.items_module_scope();
    for chunk in chunks {
        if let Content::Javascript(js) = &chunk.content {
            for &source_index in js.files_in_chunk_order.iter() {
                renamer::compute_reserved_names_for_scope(
                    &scopes[source_index as usize],
                    &c.graph.symbols,
                    &mut reserved,
                );
                if prints_require_error(c, source_index as usize) {
                    reserved.put(b"Error", 1);
                }
            }
        }
    }
    reserved
}

/// Without `--minify-identifiers`: each binding keeps its own name, numbered
/// only against reserved names and the other cross-chunk bindings. Runs
/// before the chunk renamers, which pin these and number the rest around them.
pub(crate) fn assign_unminified(c: &mut LinkerContext, chunks: &[Chunk]) {
    let refs = cross_chunk_refs(chunks);
    if refs.is_empty() {
        return;
    }
    let mut used = reserved_names(c, chunks);
    let mut buf: Vec<u8> = Vec::new();
    c.cross_chunk_names.reserve(refs.len());
    for ref_ in refs {
        let symbol = c.graph.symbols.get_const(ref_).unwrap();
        let capitalized = symbol.capitalized_name_for_jsx();
        let original = capitalized.as_deref().unwrap_or(symbol.original_name);
        let base = bun_core::MutableString::ensure_valid_identifier(original);
        let mut name: &[u8] = &base;
        // `used[base]` remembers the last suffix handed out for `base`, so a
        // run of bindings sharing one name does not re-probe 2, 3, ... each time.
        if let Some(last) = used.get(&*base).copied() {
            let mut tries = last.max(1);
            loop {
                tries += 1;
                buf.clear();
                buf.extend_from_slice(&base);
                write!(&mut buf, "{tries}").expect("Vec<u8> write");
                if !used.contains_key(buf.as_slice()) {
                    break;
                }
            }
            used.put(&base, tries);
            name = &buf;
        }
        used.put(name, 1);
        let name: &[u8] = c.arena().alloc_slice_copy(name);
        c.cross_chunk_names.insert(ref_, name);
        // An importing chunk's renamer looks the binding up by the symbol its links lead to.
        let followed = c.graph.symbols.follow(ref_);
        if !followed.eql(ref_) {
            c.cross_chunk_names.insert(followed, name);
        }
    }
}

/// With `--minify-identifiers`: runs between the chunk renamers' accumulate
/// and finish steps. Sums each binding's use count over every chunk that sees
/// it, hands out the shortest names in that order, and pins them in every
/// chunk's renamer so `finish` names the rest around them.
pub(crate) fn assign_minified(
    c: &mut LinkerContext,
    chunks: &[Chunk],
    outputs: &mut [ChunkOutput],
) {
    let refs = cross_chunk_refs(chunks);
    if refs.is_empty() {
        return;
    }
    // Every chunk's renamer already reserved the keywords plus its own module
    // scopes' unbound / pinned names; a bundle-wide name avoids all of them.
    let mut reserved = StringHashMap::<u32>::default();
    for output in outputs.iter() {
        if let ChunkRenamer::Minify(r) = &output.renamer {
            for (name, _) in r.reserved_names().iter() {
                reserved.put(name, 1);
            }
        }
    }

    // (total count, first-seen order) per binding; most used first. Each
    // chunk contributes the count of the bindings it declares or imports.
    let mut index_of: bun_collections::HashMap<Ref, u32> = Default::default();
    let mut order: Vec<(u32, u32, Ref, bool)> = Vec::with_capacity(refs.len());
    for (i, &ref_) in refs.iter().enumerate() {
        let capital = c
            .graph
            .symbols
            .get_const(ref_)
            .unwrap()
            .must_start_with_capital_letter_for_jsx();
        index_of.insert(ref_, i as u32);
        order.push((0, i as u32, ref_, capital));
    }
    for (chunk, output) in chunks.iter().zip(&*outputs) {
        let (Content::Javascript(js), ChunkRenamer::Minify(r)) = (&chunk.content, &output.renamer)
        else {
            continue;
        };
        let refs_here = js.exports_to_other_chunks.keys().iter().copied().chain(
            js.imports_from_other_chunks
                .values()
                .iter()
                .flat_map(|items| items.iter().map(|item| item.r#ref)),
        );
        for ref_ in refs_here {
            if let (Some(&i), Some(count)) = (
                index_of.get(&ref_),
                r.top_level_count(&c.graph.symbols, ref_),
            ) {
                order[i as usize].0 = order[i as usize].0.saturating_add(count);
            }
        }
    }
    order.sort_by_number(|it| (core::cmp::Reverse(it.0), it.1));

    // One name sequence for the bundle, tuned to its overall character mix.
    let mut freq = bun_ast::CharFreq { freqs: [0i32; 64] };
    let char_freqs = c.graph.ast.items_char_freq();
    for chunk in chunks.iter() {
        if let Content::Javascript(js) = &chunk.content {
            for &source_index in js.files_in_chunk_order.iter() {
                if let Some(char_freq) = &char_freqs[source_index as usize] {
                    freq.include(char_freq);
                }
            }
        }
    }
    let minifier = freq.compile();

    let mut name: Vec<u8> = Vec::with_capacity(16);
    let mut next: isize = 0;
    c.cross_chunk_names.reserve(refs.len());
    for &(_, _, ref_, capital) in &order {
        loop {
            minifier.number_to_minified_name(&mut name, next);
            next += 1;
            if reserved.contains_key(name.as_slice()) || (capital && name[0].is_ascii_lowercase()) {
                continue;
            }
            break;
        }
        c.cross_chunk_names
            .insert(ref_, c.arena().alloc_slice_copy(&name));
    }

    // Pin in every chunk that declares or imports the binding.
    for (chunk, output) in chunks.iter().zip(outputs) {
        let Content::Javascript(js) = &chunk.content else {
            continue;
        };
        let ChunkRenamer::Minify(r) = &mut output.renamer else {
            continue;
        };
        for &ref_ in js.exports_to_other_chunks.keys() {
            r.pin(
                &c.graph.symbols,
                ref_,
                *c.cross_chunk_names.get(&ref_).unwrap(),
            );
        }
        for items in js.imports_from_other_chunks.values() {
            for item in items.iter() {
                r.pin(
                    &c.graph.symbols,
                    item.r#ref,
                    *c.cross_chunk_names.get(&item.r#ref).unwrap(),
                );
            }
        }
    }
}

/// An entry point's chunk exports its cross-chunk bindings from the entry point's module namespace.
/// There, a name can hide one of an external `export *`, and `import()` calls a `then`.
fn alias_overrides<'c>(c: &'c LinkerContext, chunks: &[Chunk]) -> FxHashMap<Ref, &'c [u8]> {
    const SUFFIX: &[u8] = b"$chunk";
    let name_of = |ref_: &Ref| *c.cross_chunk_names.get(ref_).unwrap();
    let mut aliases = FxHashMap::<Ref, &[u8]>::default();
    for chunk in chunks.iter().filter(|it| it.is_entry_point()) {
        let Content::Javascript(js) = &chunk.content else {
            continue;
        };
        let refs = js.exports_to_other_chunks.keys();
        if refs.is_empty() {
            continue;
        }
        if !external_export_stars(c, chunk.entry_point.source_index(), true).is_empty() {
            for ref_ in refs {
                let alias = [name_of(ref_), SUFFIX].concat();
                aliases.insert(*ref_, c.arena().alloc_slice_copy(&alias));
            }
        } else if let Some(then) = refs.iter().find(|it| name_of(it) == b"then") {
            let mut alias = name_of(then).to_vec();
            while refs.iter().any(|it| name_of(it) == alias) {
                alias.extend_from_slice(SUFFIX);
            }
            aliases.insert(*then, c.arena().alloc_slice_copy(&alias));
        }
    }
    aliases
}

/// Writes the names into the cross-chunk `export {}` / `import {}` clause items.
pub(crate) fn apply_to_clauses(c: &LinkerContext, chunks: &mut [Chunk]) {
    if c.cross_chunk_names.is_empty() {
        return;
    }
    let overrides = alias_overrides(c, chunks);
    for chunk in chunks.iter_mut() {
        let Content::Javascript(js) = &mut chunk.content else {
            continue;
        };
        for stmt in js
            .cross_chunk_suffix_stmts
            .iter_mut()
            .chain(js.cross_chunk_prefix_stmts.iter_mut())
        {
            let items = match &mut stmt.data {
                bun_ast::StmtData::SExportClause(clause) => clause.items.slice_mut(),
                bun_ast::StmtData::SImport(import) => import.items.slice_mut(),
                _ => continue,
            };
            for item in items {
                let name = *c.cross_chunk_names.get(&item.name.ref_).unwrap();
                let alias = overrides.get(&item.name.ref_).copied().unwrap_or(name);
                item.alias = bun_ast::StoreStr::new(alias);
            }
        }
    }
}
