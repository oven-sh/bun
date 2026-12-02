//! `--no-bundle` for a library: each module is an entry point, and imports the chunks of the others.
//! Without it, only an import of the package's own name and `require.resolve()` name another chunk.

use std::collections::BTreeMap;

use bstr::BStr;
use bun_ast::symbol::Kind;
use bun_ast::{
    E, ExportsKind, Expr, ExprData, ImportItemStatus, ImportKind, ImportRecord, ImportRecordFlags,
    Log, Ref, S, Stmt, StmtData, StmtOrExpr, StoreSlice,
};

use crate::Graph::{Graph, InputFileFlags};
use crate::bun_css::css_modules::is_module_path;
use crate::bun_node_fallbacks;
use crate::bundle_v2::BundleV2;
use crate::bundled_ast::Flags as AstFlags;
use crate::chunk::{QueryKind, UniqueKey};
use crate::mal_prelude::*;
use crate::options::{BundleOptions, DeclaredBy, Format, ImportedType, Loader, ModuleType, Target};
use crate::{Index, IndexInt, LinkerContext};

fn is_es_module(graph: &Graph<'_>, file: usize) -> bool {
    graph.ast.items_exports_kind()[file] != ExportsKind::Cjs
}

pub(crate) fn imports_css(options: &BundleOptions<'_>) -> bool {
    options.writes_package && options.transform_only && options.target != Target::Node
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Link {
    /// The imported file has no chunk of its own for this.
    Bundled,
    /// The path becomes that of its chunk.
    Unbundled,
    /// `import` can't ask a chunk for what `module.exports` has at run time, or for the classes of a CSS module, so the
    /// linker binds the names. The chunk is loaded when it's its turn.
    Loaded,
    /// The path becomes that of its copy.
    Asset,
}

struct Links {
    format: Format,
    /// `--no-bundle`
    keeps_imports: bool,
    /// The linker makes the files that have the same module import it from one chunk.
    shares_modules: bool,
    can_resolve: bool,
    imports_css: bool,
    /// An ES module has no `require()`, so CommonJS and what it loads are in functions, with all that they import.
    is_wrapped: Vec<bool>,
    has_many_importers: Vec<bool>,
}

impl Links {
    fn new(graph: &Graph<'_>, options: &BundleOptions<'_>) -> Links {
        let format = options.output_format;
        let records = graph.ast.items_import_records();
        let targets = |file: usize, kinds: &'static [ImportKind]| {
            (records[file].as_slice().iter())
                .filter(|it| it.source_index.is_valid() && kinds.contains(&it.kind))
                .map(|it| it.source_index.get() as usize)
        };
        let mut importer = vec![None; records.len()];
        let mut has_many_importers = vec![false; records.len()];
        let mut pending: Vec<usize> = Vec::new();
        for file in 0..records.len() {
            use ImportKind::{Dynamic, Require, Stmt};
            for target in targets(file, &[Stmt, Require, Dynamic]) {
                has_many_importers[target] |= *importer[target].get_or_insert(file) != file;
            }
            if format == Format::Esm {
                pending.extend(targets(file, &[Require]));
                pending.extend((!is_es_module(graph, file)).then_some(file));
            }
        }
        let mut is_wrapped = vec![false; records.len()];
        while let Some(file) = pending.pop() {
            if !core::mem::replace(&mut is_wrapped[file], true) {
                pending.extend(targets(file, &[ImportKind::Stmt]));
            }
        }
        Links {
            format,
            keeps_imports: options.transform_only,
            shares_modules: options.code_splitting,
            can_resolve: options.target != Target::Browser,
            imports_css: imports_css(options),
            is_wrapped,
            has_many_importers,
        }
    }

    fn of(&self, graph: &Graph<'_>, file: usize, record: &ImportRecord<'_>) -> Link {
        if !record.source_index.is_valid() || record.source_index.is_runtime() {
            return Link::Bundled;
        }
        let target = record.source_index.get() as usize;
        let loader = graph.input_files.items_loader()[target];
        if record.kind == ImportKind::RequireResolve && self.can_resolve {
            return match loader.is_javascript_like() {
                true => Link::Unbundled,
                false if loader.should_copy_for_bundling() => Link::Asset,
                false => Link::Bundled,
            };
        }
        let names_entry_point = record.flags.contains(ImportRecordFlags::NAMES_ENTRY_POINT);
        if !self.keeps_imports && (!names_entry_point || self.shares_modules) {
            return Link::Bundled;
        }
        let path = &graph.input_files.items_source()[target].path;
        if !path.is_file() && !path.text.starts_with(bun_node_fallbacks::IMPORT_PATH) {
            return Link::Bundled;
        }
        let is_commonjs = self.format == Format::Cjs;
        let is_bare = (record.flags).contains(ImportRecordFlags::WAS_ORIGINALLY_BARE_IMPORT);
        if self.imports_css && loader == Loader::Css {
            // The rules have to stay in order, and an `import` can't be in a function.
            return match record.kind {
                _ if self.is_wrapped[file] => Link::Bundled,
                ImportKind::Stmt if is_bare => Link::Unbundled,
                ImportKind::Stmt => Link::Loaded,
                ImportKind::Require if is_commonjs => Link::Loaded,
                _ => Link::Bundled,
            };
        }
        let has_chunk = match record.kind {
            ImportKind::Stmt if loader == Loader::Css => is_bare && !is_module_path(path.text),
            _ if !loader.is_javascript_like_or_json() => false,
            // They get the same object. Code splitting sees to that in ES modules.
            _ if !loader.is_javascript_like() => is_commonjs && self.has_many_importers[target],
            ImportKind::Stmt => !self.is_wrapped[file],
            ImportKind::Dynamic => true,
            ImportKind::Require | ImportKind::RequireResolve => is_commonjs,
            _ => false,
        };
        match has_chunk {
            false => Link::Bundled,
            true if wants_other_default(graph, file, record) => Link::Bundled,
            true if is_commonjs || is_es_module(graph, target) => Link::Unbundled,
            true if !self.keeps_imports => Link::Bundled,
            true => Link::Loaded,
        }
    }
}

pub(crate) fn can_read_default(record: &ImportRecord<'_>) -> bool {
    record.kind == ImportKind::Dynamic
        || record.flags.intersects(
            ImportRecordFlags::CONTAINS_DEFAULT_ALIAS | ImportRecordFlags::CONTAINS_IMPORT_STAR,
        )
}

pub(crate) fn imports_itself(graph: &Graph<'_>, file: usize) -> bool {
    let records = graph.ast.items_import_records();
    let mut is_visited = vec![false; records.len()];
    let mut pending = vec![file];
    while let Some(importer) = pending.pop() {
        for record in records[importer].as_slice() {
            if record.source_index.is_valid()
                && matches!(record.kind, ImportKind::Stmt | ImportKind::Require)
            {
                let target = record.source_index.get() as usize;
                if target == file {
                    return true;
                }
                if !core::mem::replace(&mut is_visited[target], true) {
                    pending.push(target);
                }
            }
        }
    }
    false
}

/// True if `default` is `module.exports` to `file`, and `exports.default` in the chunk.
fn wants_other_default(graph: &Graph<'_>, file: usize, record: &ImportRecord<'_>) -> bool {
    let target = record.source_index.get() as usize;
    let exports = &graph.ast.items_named_exports()[target];
    let importer = graph.ast.items_module_type()[file];
    graph.ast.items_flags()[target].contains(AstFlags::COMMONJS_LIFTED_TO_ESM)
        && exports.contains(b"default")
        && can_read_default(record)
        && !(record.flags).contains(ImportRecordFlags::FOLLOWS_ES_MODULE_MARKER)
        && !LinkerContext::lifted_default_import_needs_wrapper(importer, exports)
}

pub(crate) fn add_imported_modules_as_entry_points(this: &mut BundleV2<'_>) {
    let links = Links::new(&this.graph, &this.transpiler.options);
    let graph = &mut this.graph;
    let mut is_entry_point = vec![false; graph.input_files.len()];
    for entry_point in &graph.entry_points {
        is_entry_point[entry_point.get() as usize] = true;
    }
    let mut is_visited = is_entry_point.clone();
    let mut files: Vec<IndexInt> = graph.entry_points.iter().map(|it| it.get()).collect();
    let mut added: Vec<Index> = Vec::new();
    let mut next = 0;
    while let Some(&file) = files.get(next) {
        next += 1;
        for record in graph.ast.items_import_records()[file as usize].as_slice() {
            let target = record.source_index;
            if !target.is_valid() {
                continue;
            }
            if matches!(
                links.of(graph, file as usize, record),
                Link::Unbundled | Link::Loaded
            ) && !core::mem::replace(&mut is_entry_point[target.get() as usize], true)
            {
                added.push(target);
            }
            if !core::mem::replace(&mut is_visited[target.get() as usize], true) {
                files.push(target.get());
            }
        }
    }
    for &file in &added {
        graph.input_files.items_flags_mut()[file.get() as usize]
            .insert(InputFileFlags::IS_ONLY_IMPORTED);
    }
    graph.entry_points.extend(added);
}

/// `export { default as a } from "commonjs"` declares a variable, which the chunks in a cycle could read before it's
/// set. A module that only imports the package runs before all of them.
pub(crate) fn add_modules_for_exported_defaults(this: &mut BundleV2<'_>) -> crate::Result<()> {
    let options = &this.transpiler.options;
    if !options.transform_only || options.output_format != Format::Esm {
        return Ok(());
    }
    let target = options.target;
    let kept =
        ImportRecordFlags::FOLLOWS_ES_MODULE_MARKER | ImportRecordFlags::HAS_DEFAULT_IN_DEFAULT;
    let mut importers: BTreeMap<&[u8], Vec<(usize, u32)>> = BTreeMap::new();
    for (file, imports) in this.graph.ast.items_named_imports().iter().enumerate() {
        if !this.graph.input_files.items_flags()[file].contains(InputFileFlags::IMPORTS_ITSELF) {
            continue;
        }
        for import in imports.values().iter().filter(|it| it.is_exported) {
            let index = import.import_record_index;
            let record = &this.graph.ast.items_import_records()[file].as_slice()[index as usize];
            if record.is_external_with_es_module_marker()
                && (import.alias_is_star || import.alias.is_some_and(|it| it.slice() == b"default"))
            {
                (importers.entry(record.path.text).or_default()).push((file, index));
            }
        }
    }
    let mut added = Vec::new();
    for (specifier, importers) in importers {
        let mut quoted = bun_core::MutableString::default();
        bun_core::handle_oom(bun_js_printer::quote_for_json(
            specifier,
            &mut quoted,
            false,
        ));
        let quoted = &quoted.list[..];
        let text = [
            b"export * from ",
            quoted,
            b";\nexport { default } from ",
            quoted,
            b";\n",
        ];
        let name = specifier
            .iter()
            .map(|&it| if it == b'/' { b'+' } else { it });
        let name = [b"_", &name.collect::<Vec<u8>>()[..], b".interop.js"].concat();
        let path = bun_paths::Path::from_parts(&[&this.transpiler.options.root_dir, &name]);
        let heap = this.graph.heap;
        let (path, text) = (
            heap.alloc_slice_copy(&path),
            heap.alloc_slice_copy(&text.concat()),
        );
        let mut source = bun_ast::Source::init_path_string(path, text);
        source.path = this.path_with_pretty_initialized(&source.path, target)?;
        let (loader, kind) = (Loader::Js, ModuleType::Esm);
        let module =
            this.enqueue_parse_task2(&mut source, loader, target, kind, Default::default())?;
        added.push((module, importers));
    }
    if added.is_empty() {
        return Ok(());
    }
    this.wait_for_parse();
    let graph = &mut this.graph;
    for (module, importers) in added {
        graph.input_files.items_flags_mut()[module as usize] |= InputFileFlags::IS_ONLY_IMPORTED;
        graph.entry_points.push(Index::init(module));
        let records = graph.ast.items_import_records_mut();
        for (file, index) in importers {
            let record = &mut records[file].as_mut_slice()[index as usize];
            let flags = record.flags & kept;
            record.flags -= kept | ImportRecordFlags::IS_EXTERNAL;
            record.source_index = Index::init(module);
            let own = records[module as usize].as_mut_slice().iter_mut();
            own.filter(|it| can_read_default(it))
                .for_each(|it| it.flags |= flags);
        }
    }
    Ok(())
}

/// What changes in a file. The records of the others are needed to find it, so nothing changes before all is found.
struct Changes {
    /// The index of the record, and the file that it names.
    imported: Vec<(usize, usize, Link)>,
    types: Vec<Ref>,
    /// What an `export *` that stays exports.
    left_to_chunks: Vec<Box<[u8]>>,
}

pub(crate) fn import_chunks_of_entry_points(this: &mut BundleV2<'_>) -> crate::Result<()> {
    let (options, prefix) = (&this.transpiler.options, this.unique_key);
    let mut records = (this.graph.ast.items_import_records().iter()).flat_map(|it| it.as_slice());
    if !options.transform_only
        && !records.any(|it| {
            it.flags.contains(ImportRecordFlags::NAMES_ENTRY_POINT)
                || it.kind == ImportKind::RequireResolve
        })
    {
        return Ok(());
    }
    let loads_css = options.target != Target::Node;
    let is_commonjs = options.output_format == Format::Cjs;
    let links = Links::new(&this.graph, options);
    let log = this.transpiler.log_mut();
    let changes: Vec<Changes> = (0..this.graph.ast.len())
        .map(|file| find_changes(&this.graph, &links, file, log))
        .collect();
    if log.has_errors() {
        return Err(crate::Error::BuildFailed);
    }
    let graph = &mut this.graph;
    for (file, changes) in changes.into_iter().enumerate() {
        remove_imports(graph, file, &changes.types);
        leave_exports_to_chunks(graph, file, &changes.left_to_chunks);
        for (mut index, target, link) in changes.imported {
            if link == Link::Asset {
                let key = &graph.input_files.items_unique_key_for_additional_file()[target];
                let key: &[u8] = graph.heap.alloc_slice_copy(key);
                let record = &mut graph.ast.items_import_records_mut()[file].as_mut_slice()[index];
                record.path = bun_paths::fs::Path::init(key);
                record.flags |= ImportRecordFlags::IS_UNBUNDLED;
                continue;
            }
            if link == Link::Loaded {
                let record = &mut graph.ast.items_import_records_mut()[file].as_mut_slice()[index];
                record.flags |= ImportRecordFlags::CHUNK_IS_LOADED;
                index = add_bare_import(graph, file, index as u32, is_commonjs);
            }
            let can_assign = is_commonjs && graph.can_assign_module_exports(target);
            let pretty: &[u8] = graph.heap.alloc_slice_copy(&graph.portable_path_of(target));
            let loader = graph.input_files.items_loader()[target];
            let is_es_module = is_es_module(graph, target) && loader.is_javascript_like();
            let is_exported =
                !graph.input_files.items_flags()[target].contains(InputFileFlags::IS_ONLY_IMPORTED);
            let key = UniqueKey {
                prefix,
                kind: QueryKind::Scb,
                index: target as IndexInt,
            };
            let key: &[u8] = graph.heap.alloc_slice_copy(key.to_string().as_bytes());
            let record = &mut graph.ast.items_import_records_mut()[file].as_mut_slice()[index];
            let has_own_name = record.flags.contains(ImportRecordFlags::NAMES_OWN_PACKAGE);
            record.path = bun_paths::fs::Path::init(match has_own_name && is_exported {
                true => record.original_path,
                false => key,
            });
            record.source_index = Index::INVALID;
            record.loader = None;
            record.flags |= ImportRecordFlags::IS_EXTERNAL | ImportRecordFlags::IS_UNBUNDLED;
            (record.flags).set(ImportRecordFlags::IS_UNBUNDLED_ES_MODULE, is_es_module);
            if loader == Loader::Css && !loads_css {
                record.flags |= ImportRecordFlags::IS_UNUSED;
            }
            if can_read_default(record) {
                graph.input_files.items_flags_mut()[target]
                    .insert(InputFileFlags::DEFAULT_IS_IMPORTED);
            }
            if record.kind == ImportKind::RequireResolve && !is_exported {
                graph.input_files.items_flags_mut()[target].insert(InputFileFlags::CAN_BE_REQUIRED);
            }
            if can_assign && matches!(record.kind, ImportKind::Stmt | ImportKind::Dynamic) {
                record.flags |= ImportRecordFlags::CHUNK_NAMES_NAMESPACE;
                record.path.pretty = pretty;
                graph.input_files.items_flags_mut()[target].insert(InputFileFlags::NAMES_NAMESPACE);
            }
        }
    }
    Ok(())
}

fn find_changes(graph: &Graph<'_>, links: &Links, file: usize, log: &mut Log) -> Changes {
    let records = graph.ast.items_import_records()[file].as_slice();
    let imported: Vec<(usize, usize, Link)> = (records.iter().enumerate())
        .map(|(index, record)| (index, record, links.of(graph, file, record)))
        .filter(|&(_, record, link)| match link {
            Link::Bundled => false,
            Link::Unbundled | Link::Asset => true,
            // The linker points `import()` at the chunk.
            Link::Loaded => record.kind != ImportKind::Dynamic,
        })
        .map(|(index, record, link)| (index, record.source_index.get() as usize, link))
        .collect();
    let unbundled_target = |index: u32| {
        let mut unbundled = imported.iter().filter(|it| it.2 == Link::Unbundled);
        unbundled.find(|it| it.0 == index as usize).map(|it| it.1)
    };

    let mut left_to_chunks: Vec<Box<[u8]>> = Vec::new();
    let stars = graph.ast.items_export_star_import_records()[file].iter();
    for target in stars.filter_map(|&it| unbundled_target(it)) {
        match graph.declared_exports_of(target) {
            Some(declared) => left_to_chunks.extend(declared.names.iter().map(|it| it.0.clone())),
            None => {
                let names = graph.names_exported_by(target).into_iter().flatten();
                left_to_chunks.extend(names.map(Box::from));
            }
        }
    }

    // What `match_import_with_export` does for the imports that the linker follows.
    let mut types = Vec::new();
    let imports = &graph.ast.items_named_imports()[file];
    for (&symbol, import) in imports.keys().iter().zip(imports.values()) {
        let record = &records[import.import_record_index as usize];
        let (Some(name), false, ImportKind::Stmt, true) = (
            import.alias,
            import.alias_is_star,
            record.kind,
            record.source_index.is_valid(),
        ) else {
            continue;
        };
        let (name, target) = (name.slice(), record.source_index.get() as usize);
        let exported = has_export(graph, target, name);
        let is_declared_as_type = exported != Some(true)
            && (graph.declared_exports_of(target))
                .is_some_and(|it| it.types.iter().any(|it| **it == *name));
        let is_unbundled = unbundled_target(import.import_record_index).is_some();
        let is_missing = exported == Some(false) && is_unbundled;
        let can_be_type = is_declared_as_type
            || is_missing && graph.input_files.items_loader()[target].is_typescript();
        if can_be_type && import.is_exported && !is_read(graph, file, symbol) {
            types.push(symbol);
        } else if is_missing {
            let sources = graph.input_files.items_source();
            log.add_range_error_fmt(
                Some(&sources[file]),
                sources[file].range_of_identifier(import.alias_loc),
                format_args!(
                    "No matching export in \"{}\" for import \"{}\"",
                    BStr::new(sources[target].path.pretty),
                    BStr::new(name),
                ),
            );
        }
    }
    Changes {
        imported,
        types,
        left_to_chunks,
    }
}

/// `None`: that only shows at run time.
fn has_export(graph: &Graph<'_>, file: usize, name: &[u8]) -> Option<bool> {
    let (mut pending, mut next, mut answer) = (vec![(file, name)], 0, Some(false));
    while let Some(&(file, name)) = pending.get(next) {
        next += 1;
        if !is_es_module(graph, file)
            || !graph.input_files.items_loader()[file].is_javascript_like()
        {
            answer = None;
            continue;
        }
        if name == b"default"
            && graph.ast.items_flags()[file].contains(AstFlags::COMMONJS_LIFTED_TO_ESM)
        {
            return Some(true);
        }
        let mut passed_on: Vec<(u32, &[u8])> = Vec::new();
        if let Some(export) = graph.ast.items_named_exports()[file].get(name) {
            let import = graph.ast.items_named_imports()[file].get(&export.ref_);
            let import = import.filter(|it| !it.alias_is_star);
            match import.and_then(|it| Some((it.import_record_index, it.alias?.slice()))) {
                Some(import) => passed_on.push(import),
                None => return Some(true),
            }
        } else if name != b"default" {
            let stars = graph.ast.items_export_star_import_records()[file].iter();
            passed_on.extend(stars.map(|&it| (it, name)));
        }
        for (record, name) in passed_on {
            let records = graph.ast.items_import_records()[file].as_slice();
            let target = records[record as usize].source_index;
            if !target.is_valid() {
                answer = None;
            } else if !pending.contains(&(target.get() as usize, name)) {
                pending.push((target.get() as usize, name));
            }
        }
    }
    answer
}

/// False if `symbol` is only exported again.
fn is_read(graph: &Graph<'_>, file: usize, symbol: Ref) -> bool {
    let is_export = |it: &Stmt| {
        matches!(
            it.data,
            StmtData::SExportClause(_) | StmtData::SExportFrom(_)
        )
    };
    graph.ast.items_parts()[file].iter().any(|part| {
        part.symbol_uses.contains(&symbol) && !part.stmts.slice().iter().all(is_export)
            || (part.import_symbol_property_uses.as_ref()).is_some_and(|it| it.contains(&symbol))
    })
}

/// `import "./a";` before the statement that has the record at `index`. Returns the index of its own record.
fn add_bare_import(graph: &mut Graph<'_>, file: usize, index: u32, can_require: bool) -> usize {
    let records = &mut graph.ast.items_import_records_mut()[file];
    bun_alloc::transfer_arena(records, graph.heap);
    let added = records.len();
    let original = &records.as_slice()[index as usize];
    let (is_required, start) = (
        original.kind == ImportKind::Require,
        original.range.loc.start,
    );
    let record = ImportRecord {
        flags: (original.flags & ImportRecordFlags::NAMES_OWN_PACKAGE)
            | ImportRecordFlags::WAS_ORIGINALLY_BARE_IMPORT,
        kind: match can_require {
            true => original.kind,
            false => ImportKind::Stmt,
        },
        ..*original
    };
    records.push(record);
    let has_record = |statement: &Stmt| match statement.data {
        StmtData::SImport(it) => it.import_record_index == index,
        StmtData::SExportFrom(it) => it.import_record_index == index,
        StmtData::SExportStar(it) => it.import_record_index == index,
        _ => false,
    };
    for part in graph.ast.items_parts_mut()[file].as_mut_slice() {
        let mut statements = part.stmts.slice().to_vec();
        let at = match is_required {
            true => (statements.iter().rposition(|it| it.loc.start <= start))
                .filter(|_| part.import_record_indices.contains(&index)),
            false => statements.iter().position(has_record),
        };
        if let Some(at) = at {
            let (import_record_index, loc) = (added as u32, statements[at].loc);
            let statement = if is_required && can_require {
                let require = E::RequireString {
                    import_record_index,
                    ..Default::default()
                };
                let call = S::SExpr {
                    value: Expr::allocate(graph.heap, require, loc),
                    ..Default::default()
                };
                Stmt::allocate(graph.heap, call, loc)
            } else {
                let import = S::Import {
                    import_record_index,
                    ..Default::default()
                };
                Stmt::allocate(graph.heap, import, loc)
            };
            statements.insert(at, statement);
            part.stmts = StoreSlice::new_mut(graph.heap.alloc_slice_copy(&statements));
            part.import_record_indices.push(added as u32);
        }
    }
    added
}

fn leave_exports_to_chunks(graph: &mut Graph<'_>, file: usize, names: &[Box<[u8]>]) {
    let path = graph.input_files.items_source()[file].path.text;
    let declared = (graph.declared_exports.iter_mut()).filter(|it| *it.entry_point == *path);
    for (name, by) in declared.flat_map(|it| &mut it.names) {
        if *by == DeclaredBy::Bundle && names.contains(name) {
            *by = DeclaredBy::Import;
        }
    }
}

/// The linker can't tell what a package exports, and `export default a` reads `a`.
pub(crate) fn remove_imported_types(graph: &mut Graph<'_>, types: &[ImportedType]) {
    let mut by_importer: BTreeMap<&[u8], Vec<&ImportedType>> = BTreeMap::new();
    for it in types {
        by_importer.entry(&it.importer).or_default().push(it);
    }
    for file in 0..graph.ast.len() {
        let importer = graph.input_files.items_source()[file].path.text;
        let Some(types) = by_importer.get(importer) else {
            continue;
        };
        // What JavaScript imports is meant to be there, whatever the types say.
        let can_import_types = graph.input_files.items_loader()[file].is_typescript();
        let records = graph.ast.items_import_records()[file].as_slice();
        let imports = &graph.ast.items_named_imports()[file];
        let symbols = (imports.keys().iter().zip(imports.values())).filter(|(symbol, import)| {
            let record = &records[import.import_record_index as usize];
            let Some(name) = import.alias.filter(|_| !import.alias_is_star) else {
                return false;
            };
            let (name, target) = (name.slice(), record.source_index);
            let symbol = &graph.ast.items_symbols()[file][symbol.inner_index() as usize];
            (types.iter()).any(|it| *it.specifier == *record.original_path && *it.name == *name)
                && symbol.import_item_status != ImportItemStatus::Generated
                && match target.is_valid() {
                    true => has_export(graph, target.get() as usize, name) == Some(false),
                    false => can_import_types,
                }
        });
        let symbols: Vec<Ref> = symbols.map(|it| *it.0).collect();
        remove_imports(graph, file, &symbols);
    }
}

fn remove_imports(graph: &mut Graph<'_>, file: usize, types: &[Ref]) {
    if types.is_empty() {
        return;
    }
    let retain = |items: &mut StoreSlice<bun_ast::ClauseItem>| {
        let (all, mut kept) = (items.slice_mut(), 0);
        for index in 0..all.len() {
            if !types.contains(&all[index].name.ref_) {
                all.swap(kept, index);
                kept += 1;
            }
        }
        items.truncate(kept);
    };
    let (mut emptied, mut default) = (Vec::new(), None);
    for part in graph.ast.items_parts_mut()[file].as_mut_slice() {
        for statement in part.stmts.slice_mut() {
            match &mut statement.data {
                StmtData::SImport(import) => {
                    let has_names =
                        |it: &S::Import| !it.items.is_empty() || it.default_name.is_some();
                    let had_names = has_names(import);
                    retain(&mut import.items);
                    import.default_name.take_if(|it| types.contains(&it.ref_));
                    if had_names && !has_names(import) && import.star_name_loc.is_empty() {
                        emptied.push(import.import_record_index);
                    }
                }
                StmtData::SExportFrom(export) if !export.items.is_empty() => {
                    retain(&mut export.items);
                    emptied.extend(
                        export
                            .items
                            .is_empty()
                            .then_some(export.import_record_index),
                    );
                }
                StmtData::SExportClause(export) => retain(&mut export.items),
                StmtData::SExportDefault(export) => {
                    if let StmtOrExpr::Expr(value) = export.value
                        && let ExprData::EImportIdentifier(it) = value.data
                        && types.contains(&it.ref_)
                    {
                        default = Some(export.default_name.ref_);
                        statement.data = StmtData::SEmpty(S::Empty {});
                    }
                }
                _ => {}
            }
        }
    }
    // A package can have nothing but types.
    let records = graph.ast.items_import_records_mut()[file].as_mut_slice();
    for record in emptied {
        let record = &mut records[record as usize];
        if !record.source_index.is_valid() {
            record.flags |= ImportRecordFlags::IS_UNUSED;
        }
    }
    // `new Request()` means the global if the import is a type.
    for symbol in types {
        graph.ast.items_symbols_mut()[file][symbol.inner_index() as usize].kind = Kind::Unbound;
    }
    graph.ast.items_named_imports_mut()[file].retain(|it, _| !types.contains(it));
    let exports = &mut graph.ast.items_named_exports_mut()[file];
    let names: Vec<Vec<u8>> = (exports.keys().iter().zip(exports.values()))
        .filter(|(_, export)| types.contains(&export.ref_) || default == Some(export.ref_))
        .map(|it| it.0.to_vec())
        .collect();
    for name in names {
        exports.swap_remove(&name);
    }
}
