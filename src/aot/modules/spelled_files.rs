use super::BindInput;
use super::module_set::ModuleSet;
use crate::ir::for_each_mut;
use crate::load::SourceKind;
use crate::load::sources::parsed_source;
use bun_core::strings::{last_index_of_char, split};
use bun_sema::bind::{Binding, CommonJsVariable, Parent};
use bun_sema::fold::{Constant, Decision};
use bun_sema::hir::{BinOp, ExprId, ExprKind, File};
use bun_sema::import_sites::{ImportSiteKind, ImportSpecifier, may_call_replaced_require};
use bun_sema::program::{CodeAnswer, FileId, Files};
use bun_sema::resolve::join;
use bun_sema::util::{FxHashMap, FxHashSet};
use bun_sort::SortByNumber;
use smallvec::SmallVec;

#[cfg(test)]
mod tests;

fn without_extension(path: &[u8]) -> &[u8] {
    let name = last_index_of_char(path, b'/').map_or(0, |slash| slash + 1);
    match last_index_of_char(&path[name..], b'.') {
        Some(dot) if dot > 0 => &path[..name + dot],
        _ => path,
    }
}

pub(crate) fn directory_of(path: &[u8]) -> &[u8] {
    &path[..last_index_of_char(path, b'/').unwrap_or(0)]
}

#[derive(Copy, Clone)]
pub struct TextThatSpellsFile {
    pub written_in: FileId,
    pub text: ExprId,
    pub spelled: FileId,
}

type FilesBySpelling<'a> = FxHashMap<&'a [u8], SmallVec<[FileId; 2]>>;

fn index_by_spelling<'a>(
    files: &'a Files<'_>,
    is_code: impl Fn(FileId) -> bool,
) -> FilesBySpelling<'a> {
    let mut files_by_spelling = FilesBySpelling::default();
    for &file in files.compiled_files().iter().filter(|&&file| is_code(file)) {
        let spelling = without_extension(files.module(file).file_name());
        files_by_spelling.entry(spelling).or_default().push(file);
        if spelling.ends_with(b"/index") {
            let folder = directory_of(spelling);
            files_by_spelling.entry(folder).or_default().push(file);
        }
    }
    files_by_spelling
}

fn loads_by_unknown_name(files: &Files<'_>, file: FileId, counts: impl Fn(u32) -> bool) -> bool {
    parsed_source(files, file).is_none_or(|source| {
        let names = &source.contents.names;
        let mut unknown_names = names.unknown_names_at.iter();
        names.loads_by_unknown_name
            || unknown_names.any(|&site| counts(site))
            || !names.files_missing_at_build_at.is_empty()
            || source.builtins.loads_unknown_modules()
    })
}

fn requires_by_unknown_name(files: &Files<'_>, file: FileId) -> bool {
    let sites = &files.analysis(file).import_sites;
    let is_import =
        |&site: &u32| matches!(sites[site as usize].kind, ImportSiteKind::ImportCall(_));
    parsed_source(files, file).is_some_and(|source| {
        let names = &source.contents.names;
        source.builtins.loads_unknown_modules()
            || !names.unknown_names_at.iter().all(is_import)
            || (names.loads_by_unknown_name && names.unknown_names_at.is_empty())
    })
}

pub(crate) fn find_files_that_unknown_names_may_require(files: &Files<'_>) -> Vec<FileId> {
    let compiled = files.compiled_files().iter().copied();
    let mut requiring = compiled.clone();
    if !requiring.any(|file| requires_by_unknown_name(files, file)) {
        return Vec::new();
    }
    let files_by_spelling = index_by_spelling(files, |_| true);
    let texts = compiled.flat_map(|file| find_files_spelled_by(files, &files_by_spelling, file));
    texts.map(|text| text.spelled).collect()
}

fn is_held_by_no_pattern(files: &Files<'_>, file: FileId, site: u32) -> bool {
    let analysis = files.analysis(file);
    let specifier = &analysis.import_sites[site as usize].specifier;
    let mut alternatives = analysis.alternatives_of(specifier).iter();
    alternatives.any(|it| matches!(it, ImportSpecifier::OneOf(_) | ImportSpecifier::Unknown))
}

pub(super) fn program_loads_by_name_that_no_pattern_holds(input: &BindInput<'_, '_>) -> bool {
    let files = input.files;
    let is_code = |&&file: &&FileId| input.sources.kind(file) == SourceKind::Program;
    let mut code_files = files.compiled_files().iter().filter(is_code);
    code_files.any(|&file| {
        loads_by_unknown_name(files, file, |site| is_held_by_no_pattern(files, file, site))
    })
}

/// The two texts of `import(isLarge ? "./large.js" : "./small.js")`, and those of `import("./" + "a.js")`.
fn add_parts_of_specifier(hir: &File<'_>, specifier: ExprId, parts: &mut FxHashSet<ExprId>) {
    let mut pending: SmallVec<[ExprId; 4]> = SmallVec::new();
    pending.extend(specifier.some());
    while let Some(part) = pending.pop() {
        let part = hir.skip_type_assertions(part);
        parts.insert(part);
        match hir[part].kind {
            ExprKind::Cond { branches, .. } => {
                let branches = hir.branches(branches);
                pending.extend([branches.yes, branches.no]);
            }
            ExprKind::Binary {
                op: BinOp::And | BinOp::Or | BinOp::Nullish | BinOp::Comma | BinOp::Add,
                left,
                right,
            } => pending.extend([left, right]),
            ExprKind::Template { exprs } => pending.extend(hir.ids(exprs)),
            _ => {}
        }
    }
}

fn find_files_spelled_by(
    files: &Files<'_>,
    files_by_spelling: &FilesBySpelling<'_>,
    file: FileId,
) -> Vec<TextThatSpellsFile> {
    let mut found = Vec::new();
    let directory = directory_of(files.module(file).file_name());
    let decisions = &files.analysis(file).decisions;
    let bound = files.bound(file);
    let mut stores = bound.runtime.unbound_name_stores().iter();
    let stores_require = stores.any(|&(target, _)| {
        bound.binding(target) == Binding::CommonJs(CommonJsVariable::Require)
            && !decisions.is_dead_expr(target)
    });
    let hir = files.hir(file);
    let sites = files.analysis(file).import_sites.iter();
    let sites = sites.filter(|site| match site.kind {
        ImportSiteKind::Require(call) => {
            !stores_require && !may_call_replaced_require(hir, bound, call)
        }
        _ => true,
    });
    let mut resolved = FxHashSet::default();
    for site in sites {
        resolved.insert(site.specifier_node);
        let mut alternatives = files.analysis(file).alternatives_of(&site.specifier).iter();
        if alternatives.all(|it| matches!(it, ImportSpecifier::Constant(_))) {
            add_parts_of_specifier(hir, site.specifier_node, &mut resolved);
        }
    }
    for (index, expression) in hir.exprs.iter().enumerate() {
        // The React Compiler leaves the expressions of a function that it has compiled in the list.
        if matches!(bound.parent_of_expr(ExprId(index as u32)), Parent::None) {
            continue;
        }
        let text = match expression.kind {
            ExprKind::String(text) => text,
            ExprKind::Call(_) => match decisions.decision(ExprId(index as u32)) {
                Decision::Constant(Constant::String(text)) => text,
                Decision::Constant(_)
                | Decision::Unknown
                | Decision::GlobalPath(_)
                | Decision::Data(_)
                | Decision::DeferredData => continue,
            },
            _ => continue,
        };
        if decisions.is_dead_expr(ExprId(index as u32)) {
            continue;
        }
        let text = files.atoms.bytes(text);
        let names_something = split(text, b"/").any(|part| !matches!(part, b"" | b"." | b".."));
        if !(text.starts_with(b"./") || text.starts_with(b"../") || text.starts_with(b"/"))
            || !names_something
            || resolved.contains(&ExprId(index as u32))
        {
            continue;
        }
        let path = join(directory, text.strip_prefix(b"/").unwrap_or(text));
        let path = path.strip_suffix(b"/").unwrap_or(&path);
        for spelling in [path, without_extension(path)] {
            let spelled = files_by_spelling.get(spelling).into_iter().flatten();
            found.extend(spelled.map(|&spelled| TextThatSpellsFile {
                written_in: file,
                text: ExprId(index as u32),
                spelled,
            }));
        }
    }
    let Some(compiled) = files.compiled(file) else {
        return found;
    };
    for (site, answer) in files
        .analysis(file)
        .import_sites
        .iter()
        .zip(compiled.code_answers.iter())
    {
        if let ImportSiteKind::RequireResolve(call) | ImportSiteKind::ImportMetaResolve(call) =
            site.kind
            && let CodeAnswer::File(resolved) = *answer
            && files.compiled(resolved).is_some()
            && !decisions.is_dead_expr(call)
        {
            found.push(TextThatSpellsFile {
                written_in: file,
                text: site.specifier_node,
                spelled: resolved,
            });
        }
    }
    found
}

pub(super) fn list_what_made_names_may_find(
    texts: &[TextThatSpellsFile],
    require_in_their_bodies: impl Iterator<Item = FileId>,
    found_by_name: &[FileId],
) -> Vec<(FileId, FileId)> {
    let written = texts.iter().map(|text| (text.written_in, text.spelled));
    let mut found: Vec<(FileId, FileId)> = written.collect();
    for file in require_in_their_bodies {
        found.extend(found_by_name.iter().map(|&named| (file, named)));
    }
    found.sort_numbers();
    found.dedup();
    found
}

pub(super) fn is_every_file_found_by_name(input: &BindInput<'_, '_>, modules: &ModuleSet) -> bool {
    match input.runs_tests {
        true => input.helpers_of_tests_name_files,
        false => {
            (input.runs_in_place || input.files_are_named_out_of_sight)
                && modules.runs_code_out_of_sight
        }
    }
}

pub(super) fn find_texts_that_spell_files(
    input: &BindInput<'_, '_>,
    modules: &ModuleSet,
) -> Option<Vec<TextThatSpellsFile>> {
    match is_every_file_found_by_name(input, modules) {
        true => None,
        false => take_or_list_texts_that_spell_files(input, modules),
    }
}

pub(super) fn take_or_list_texts_that_spell_files(
    input: &BindInput<'_, '_>,
    modules: &ModuleSet,
) -> Option<Vec<TextThatSpellsFile>> {
    match &modules.texts_listed_ahead {
        Some(listed) => listed.clone(),
        None => list_texts_that_spell_files(input),
    }
}

pub(super) fn list_texts_that_spell_files(
    input: &BindInput<'_, '_>,
) -> Option<Vec<TextThatSpellsFile>> {
    let files = input.files;
    let mut compiled = files.compiled_files().iter();
    if !compiled.any(|&file| loads_by_unknown_name(files, file, |_| true)) {
        return None;
    }
    let is_code = |file: FileId| input.sources.kind(file) == SourceKind::Program;
    let files_by_spelling = index_by_spelling(files, is_code);
    let code_files = files.compiled_files().iter().filter(|&&file| is_code(file));
    let mut found: Vec<(FileId, Vec<TextThatSpellsFile>)> =
        code_files.map(|&file| (file, Vec::new())).collect();
    found.sort_by_number(|of_file| of_file.0);
    for_each_mut(&mut found, input.in_parallel, &|(file, texts)| {
        *texts = find_files_spelled_by(files, &files_by_spelling, *file);
    });
    Some(found.into_iter().flat_map(|of_file| of_file.1).collect())
}
