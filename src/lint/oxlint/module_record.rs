//! oxlint's `ModuleRecord`: a file's top-level imports and exports as `oxc_parser` records them ("ParseModule" in the
//! specification), plus the queries its `import` rules run on other files' records.
//!
//! - [`ModuleRecord`] is the linted file's record, with spans.
//! - [`Record`] is another file's record, without spans. See [`get_loaded_module`].

use crate::hash_order::{HashOrder, hash_of_str};
use crate::import::{
    ImportEntry, ImportImportName, default_keyword_span, export_declaration_span,
    has_module_syntax, import_entries, is_export_declaration, is_type_export_declaration,
};
use bun_core::strings;
use bun_lint::modules::{self, Flavor, ModuleId, ModuleSystem, Modules, Record, requests_of};
use bun_lint::prelude::*;
use rustc_hash::{FxHashMap, FxHashSet};
use smallvec::SmallVec;

#[derive(Copy, Clone)]
pub struct NameSpan<'a> {
    pub name: Name<'a>,
    pub span: Span,
}

impl<'a> From<Ident<'a>> for NameSpan<'a> {
    fn from(ident: Ident<'a>) -> Self {
        NameSpan {
            name: ident.name(),
            span: ident.span(),
        }
    }
}

/// The name that an `export .. from` entry has in the other module.
#[derive(Copy, Clone)]
pub enum ExportImportName<'a> {
    Name(NameSpan<'a>),
    /// `export * as a from "m"`
    All,
    /// `export * from "m"`
    AllButDefault,
    Null,
}

#[derive(Copy, Clone)]
pub enum ExportExportName<'a> {
    Name(NameSpan<'a>),
    /// The `default` in `export default ..`.
    Default(Span),
    /// `export * from "m"`
    Null,
}

impl ExportExportName<'_> {
    fn default_export_span(&self) -> Option<Span> {
        match self {
            ExportExportName::Default(span) => Some(*span),
            ExportExportName::Name(name) if name.name.is("default") => Some(name.span),
            _ => None,
        }
    }
}

#[derive(Copy, Clone)]
pub struct ExportEntry<'a> {
    /// For an `export { a }` where `a` is imported, this is the `import` statement.
    pub statement_span: Span,
    /// The specifier, the declaration without its `export`, or the whole `export *` statement.
    pub span: Span,
    pub module_request: Option<NameSpan<'a>>,
    pub import_name: ExportImportName<'a>,
    pub export_name: ExportExportName<'a>,
    pub is_type: bool,
}

#[derive(Copy, Clone)]
pub enum ImportOrExport {
    Import,
    Export,
}

/// A statement with a module specifier.
#[derive(Copy, Clone)]
pub struct RequestedModule {
    pub statement_span: Span,
    /// The specifier.
    pub span: Span,
    /// `import type`, `export type`
    pub is_type: bool,
    pub keyword: ImportOrExport,
}

pub struct ModuleRecord<'a> {
    pub import_entries: Vec<ImportEntry<'a>>,
    pub local_export_entries: Vec<ExportEntry<'a>>,
    pub indirect_export_entries: Vec<ExportEntry<'a>>,
    pub star_export_entries: Vec<ExportEntry<'a>>,
    /// The span of each name's last export.
    pub exported_bindings: FxHashMap<Name<'a>, Span>,
}

pub fn module_request(declaration: Import<'_>) -> NameSpan<'_> {
    NameSpan {
        name: declaration.spec(),
        span: declaration.spec_span().unwrap_or_default(),
    }
}

/// `ModuleRecord::requested_modules`, grouped by specifier, in order of first appearance.
pub fn requested_modules<'a>(
    file: &'a File<'a>,
) -> Vec<(Name<'a>, SmallVec<[RequestedModule; 1]>)> {
    let mut all: Vec<(Name<'a>, SmallVec<[RequestedModule; 1]>)> = Vec::new();
    let mut positions: FxHashMap<Name<'a>, usize> = FxHashMap::default();
    for stmt in file.body() {
        let (name, is_type, keyword) = match stmt.kind() {
            StmtKind::Import(import) => (
                Some(import.spec()),
                import.is_type_only(),
                ImportOrExport::Import,
            ),
            StmtKind::ExportNamed(export) => (
                export.spec().filter(|_| export.has_from()),
                export.is_type_only(),
                ImportOrExport::Export,
            ),
            StmtKind::ExportStar {
                spec, type_only, ..
            } => (spec, type_only, ImportOrExport::Export),
            _ => continue,
        };
        let (Some(name), Some(span)) = (name, stmt.module_specifier_span()) else {
            continue;
        };
        let at = *positions.entry(name).or_insert_with(|| {
            all.push((name, SmallVec::new()));
            all.len() - 1
        });
        if let Some((_, requests)) = all.get_mut(at) {
            requests.push(RequestedModule {
                statement_span: stmt.span(),
                span,
                is_type,
                keyword,
            });
        }
    }
    all
}

/// Reorders `requested` from source order to the order in which oxlint iterates over its `requested_modules`. That's an
/// `FxHashMap` collected from another `FxHashMap`, which the parser fills one specifier at a time.
pub fn in_hash_order<'a, T>(requested: Vec<(Name<'a>, T)>) -> Vec<(Name<'a>, T)> {
    let mut parser_map = HashOrder::new();
    for (at, (name, _)) in requested.iter().enumerate() {
        let hash = hash_of_str(name.bytes());
        parser_map.insert(hash, (hash, at));
    }
    let mut collected = HashOrder::with_capacity(requested.len());
    parser_map
        .iter()
        .for_each(|(hash, at)| collected.insert(hash, at));
    picked(requested, collected.iter())
}

/// Reorders `entries` from the order in which oxlint inserts their names into an `FxHashMap` to that map's iteration
/// order.
pub fn in_map_order<'a, T>(entries: Vec<(Name<'a>, T)>) -> Vec<(Name<'a>, T)> {
    let mut map = HashOrder::new();
    for (at, (name, _)) in entries.iter().enumerate() {
        map.insert(hash_of_str(name.bytes()), at);
    }
    picked(entries, map.iter())
}

/// The elements of `all` at `indices`, which must be distinct.
fn picked<T>(all: Vec<T>, indices: impl Iterator<Item = usize>) -> Vec<T> {
    let mut all: Vec<Option<T>> = all.into_iter().map(Some).collect();
    indices.filter_map(|at| all.get_mut(at)?.take()).collect()
}

impl<'a> ModuleRecord<'a> {
    pub fn new(file: &'a File<'a>) -> Self {
        let mut record = ModuleRecord {
            import_entries: import_entries(file).collect(),
            local_export_entries: Vec::new(),
            indirect_export_entries: Vec::new(),
            star_export_entries: Vec::new(),
            exported_bindings: FxHashMap::default(),
        };
        // The first import of each name.
        let mut imported: FxHashMap<Name<'a>, ImportEntry<'a>> = FxHashMap::default();
        for entry in record.import_entries.iter().rev() {
            imported.insert(entry.local_name().name(), *entry);
        }
        for stmt in file.body() {
            record.add_exports_of(stmt, &imported);
        }
        record
    }

    fn add_exports_of(&mut self, stmt: Stmt<'a>, imported: &FxHashMap<Name<'a>, ImportEntry<'a>>) {
        let local = |span: Span, export_name: ExportExportName<'a>, is_type: bool| ExportEntry {
            statement_span: export_declaration_span(stmt),
            span,
            module_request: None,
            import_name: ExportImportName::Null,
            export_name,
            is_type,
        };
        let source = |name: Option<Name<'a>>| {
            Some(NameSpan {
                name: name?,
                span: stmt.module_specifier_span()?,
            })
        };
        match stmt.kind() {
            StmtKind::ExportStar {
                spec,
                alias,
                type_only,
            } => {
                let alias = alias.map(NameSpan::from);
                let entry = ExportEntry {
                    module_request: source(spec),
                    import_name: if alias.is_some() {
                        ExportImportName::All
                    } else {
                        ExportImportName::AllButDefault
                    },
                    ..local(
                        stmt.span(),
                        alias.map_or(ExportExportName::Null, ExportExportName::Name),
                        type_only,
                    )
                };
                match alias {
                    Some(alias) => {
                        self.exported_bindings.insert(alias.name, alias.span);
                        self.indirect_export_entries.push(entry);
                    }
                    None => self.star_export_entries.push(entry),
                }
            }
            StmtKind::ExportDefault(e) => {
                self.local_export_entries.push(local(
                    e.outer_span(),
                    ExportExportName::Default(default_keyword_span(stmt)),
                    false,
                ));
            }
            StmtKind::ExportNamed(export) => {
                let module_request = source(export.spec().filter(|_| export.has_from()));
                for specifier in export.items() {
                    let (exported, name) = (
                        NameSpan::from(specifier.exported()),
                        NameSpan::from(specifier.local()),
                    );
                    self.exported_bindings.insert(exported.name, exported.span);
                    let is_type = specifier.is_type_only() || export.is_type_only();
                    let entry = local(specifier.span(), ExportExportName::Name(exported), is_type);
                    if module_request.is_some() {
                        self.indirect_export_entries.push(ExportEntry {
                            module_request,
                            import_name: ExportImportName::Name(name),
                            ..entry
                        });
                        continue;
                    }
                    let import_name =
                        imported
                            .get(&name.name)
                            .and_then(|it| match it.import_name {
                                ImportImportName::Name(imported) => {
                                    Some((it, NameSpan::from(imported.imported())))
                                }
                                // Like oxc's parser, use the local name, not `default`.
                                ImportImportName::Default(local) => {
                                    Some((it, NameSpan::from(local)))
                                }
                                ImportImportName::NamespaceObject(_) => None,
                            });
                    match import_name {
                        Some((import, import_name)) => {
                            self.indirect_export_entries.push(ExportEntry {
                                statement_span: import.declaration.stmt().span(),
                                module_request: Some(module_request_of(import)),
                                import_name: ExportImportName::Name(import_name),
                                is_type: import.is_type(),
                                ..entry
                            })
                        }
                        None => self.local_export_entries.push(entry),
                    }
                }
            }
            kind if stmt.is_default_export() => {
                let is_type = match kind {
                    StmtKind::Fn(func) => !func.has_body() || stmt.flags().contains(Flags::AMBIENT),
                    StmtKind::Class(_) => stmt.flags().intersects(Flags::AMBIENT | Flags::ABSTRACT),
                    _ => true,
                };
                let export_name = ExportExportName::Default(default_keyword_span(stmt));
                self.local_export_entries.push(local(
                    stmt.span_without_export(),
                    export_name,
                    is_type,
                ));
            }
            kind if is_export_declaration(stmt) => {
                let (span, is_type) =
                    (stmt.span_without_export(), is_type_export_declaration(stmt));
                let mut add = |name: NameSpan<'a>| {
                    self.exported_bindings.insert(name.name, name.span);
                    self.local_export_entries.push(local(
                        span,
                        ExportExportName::Name(name),
                        is_type,
                    ));
                };
                let id = match kind {
                    StmtKind::Var(declarators) => {
                        for declarator in declarators {
                            declarator.pat().for_each_binding(&mut |id| {
                                if let Some(name) = id.as_ident() {
                                    add(NameSpan {
                                        name,
                                        span: id.span(),
                                    });
                                }
                            });
                        }
                        None
                    }
                    StmtKind::Fn(func) => func.name(),
                    StmtKind::Class(class) => class.name(),
                    StmtKind::TypeAlias(alias) => Some(alias.name()),
                    StmtKind::Interface(interface) => Some(interface.name()),
                    StmtKind::Enum(declaration) => Some(declaration.name()),
                    StmtKind::ImportEquals(import) => Some(import.name()),
                    StmtKind::Module(module) => match module.name() {
                        ModuleName::Ident(name) => Some(name),
                        ModuleName::String(_) | ModuleName::Global => None,
                    },
                    _ => None,
                };
                if let Some(id) = id {
                    add(id.into());
                }
            }
            _ => {}
        }
    }

    /// The `default` in the first `export default ..` or `export { a as default }`. If there's none, the `default` in
    /// the first re-export.
    pub fn export_default(&self) -> Option<Span> {
        let entries = self
            .local_export_entries
            .iter()
            .chain(&self.indirect_export_entries);
        entries
            .map(|it| it.export_name)
            .find_map(|it| it.default_export_span())
    }

    /// The parts of the record that rules read while they lint another file.
    fn to_remote(&self, file: &'a File<'a>) -> Record {
        let owned = |name: Name<'a>| Box::<[u8]>::from(name.bytes());
        let mut exported_bindings: Vec<Box<[u8]>> =
            self.exported_bindings.keys().map(|it| owned(*it)).collect();
        utils::sort::sort_unstable(&mut exported_bindings);
        Record {
            has_module_syntax: has_module_syntax(file),
            has_export_default: self.export_default().is_some(),
            exported_bindings: exported_bindings.into_boxed_slice(),
            import_entries: (self.import_entries.iter())
                .map(|it| modules::ImportEntry {
                    module_request: owned(it.declaration.spec()),
                    import_name: match it.import_name {
                        ImportImportName::Name(specifier) => {
                            modules::ImportName::Name(owned(specifier.imported().name()))
                        }
                        ImportImportName::NamespaceObject(_) => {
                            modules::ImportName::NamespaceObject
                        }
                        ImportImportName::Default(_) => modules::ImportName::Default,
                    },
                    local_name: owned(it.local_name().name()),
                })
                .collect(),
            indirect_export_entries: (self.indirect_export_entries.iter())
                .filter_map(|it| {
                    Some(modules::IndirectExportEntry {
                        module_request: owned(it.module_request?.name),
                        import_name: match it.import_name {
                            ExportImportName::Name(name) => Some(owned(name.name)),
                            _ => None,
                        },
                        export_name: match it.export_name {
                            ExportExportName::Name(name) => owned(name.name),
                            _ => return None,
                        },
                    })
                })
                .collect(),
            star_export_entries: self
                .star_export_entries
                .iter()
                .filter_map(|it| Some(owned(it.module_request?.name)))
                .collect(),
        }
    }
}

fn module_request_of<'a>(entry: &ImportEntry<'a>) -> NameSpan<'a> {
    module_request(entry.declaration)
}

/// oxlint's resolver strips a query and a fragment: `./a?raw` and `./a#b` resolve as `./a`. A `#` with no query before
/// it can also be part of a file name, so the first path returned keeps it, and the second is the fallback without it.
fn paths_of(specifier: &[u8]) -> (&[u8], Option<&[u8]>) {
    match strings::index_of_any(specifier.get(1..).unwrap_or_default(), b"?#").map(|at| at + 1) {
        Some(at) if specifier.get(at) == Some(&b'#') => (specifier, specifier.get(..at)),
        Some(at) => (specifier.get(..at).unwrap_or(specifier), None),
        None => (specifier, None),
    }
}

/// A rule that needs other files calls this first. While the module graph is incomplete, it records the file's exports
/// and requests, and has the file linted again if it has any requests. In that case it returns true, and there's
/// nothing to report yet.
pub fn is_waiting_for_modules<'a>(file: &'a File<'a>) -> bool {
    let Some(modules) = file.modules().filter(|it| !it.is_complete()) else {
        return false;
    };
    modules.record_exports(file, |file| ModuleRecord::new(file).to_remote(file));
    let mut requests = requests_of(file, Flavor::Oxlint);
    let mut without_fragment = Vec::new();
    for request in &mut requests {
        let (first, second) = paths_of(request.specifier);
        request.specifier = first;
        without_fragment.extend(second.map(|specifier| modules::Request {
            specifier,
            ..*request
        }));
    }
    requests.append(&mut without_fragment);
    if !requests.is_empty() {
        modules.record(file.path(), &requests, true, Flavor::Oxlint);
    }
    !requests.is_empty()
}

/// Another file and its record.
#[derive(Copy, Clone)]
pub struct Loaded<'m> {
    pub modules: &'m dyn Modules,
    pub module: ModuleId,
    pub record: &'m Record,
}

/// `module_record.get_loaded_module(specifier)` for the linted file. `specifier` must appear in one of its `import`s or
/// `export .. from`s. `None` if there's no such file, if it isn't JavaScript or TypeScript, or if it can't be parsed.
pub fn get_loaded_module<'a>(file: &'a File<'a>, specifier: &[u8]) -> Option<Loaded<'a>> {
    load(file.modules()?, file.path(), specifier)
}

fn load<'m>(modules: &'m dyn Modules, from: &[u8], specifier: &[u8]) -> Option<Loaded<'m>> {
    let (first, second) = paths_of(specifier);
    let module = modules
        .resolve(from, first, ModuleSystem::Import)
        .or_else(|| modules.resolve(from, second?, ModuleSystem::Import))?
        .module;
    Some(Loaded {
        modules,
        module,
        record: modules.record_of(module)?,
    })
}

impl<'m> Loaded<'m> {
    /// `resolved_absolute_path`
    pub fn path(&self) -> &'m [u8] {
        self.modules.path(self.module)
    }

    pub fn get_loaded_module(&self, specifier: &[u8]) -> Option<Loaded<'m>> {
        load(self.modules, self.path(), specifier)
    }

    /// `exported_bindings.contains_key(name)`
    pub fn exports(&self, name: &[u8]) -> bool {
        self.record
            .exported_bindings
            .binary_search_by(|it| (**it).cmp(name))
            .is_ok()
    }
}

/// A cache of `exported_bindings_from_star_export()` per module: the names a module gets through `export * from`,
/// directly or transitively.
#[derive(Default)]
pub struct StarExports<'m>(FxHashMap<ModuleId, FxHashSet<&'m [u8]>>);

impl<'m> StarExports<'m> {
    pub fn contains(&mut self, module: Loaded<'m>, name: &[u8]) -> bool {
        if module.record.star_export_entries.is_empty() {
            return false;
        }
        let names = self.0.entry(module.module).or_insert_with(|| {
            let (mut names, mut visited) =
                (FxHashSet::default(), FxHashSet::from_iter([module.module]));
            let mut pending = vec![module];
            while let Some(at) = pending.pop() {
                for remote in at
                    .record
                    .star_export_entries
                    .iter()
                    .filter_map(|it| at.get_loaded_module(it))
                {
                    if visited.insert(remote.module) {
                        names.extend(remote.record.exported_bindings.iter().map(|it| &**it));
                        pending.push(remote);
                    }
                }
            }
            names
        });
        names.contains(name)
    }
}

/// `{name:?}` in a message: double-quoted and escaped like Rust's `Debug` for strings.
pub fn debug(name: &[u8]) -> String {
    let mut text = String::with_capacity(name.len());
    for chunk in name.utf8_chunks() {
        text.push_str(chunk.valid());
        if !chunk.invalid().is_empty() {
            text.push(char::REPLACEMENT_CHARACTER);
        }
    }
    format!("{text:?}")
}
