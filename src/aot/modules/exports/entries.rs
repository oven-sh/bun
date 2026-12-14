use crate::ir::for_each_mut;
use crate::modules::commonjs_exports::CommonJsImport;
use crate::modules::failures::{SitePart, WrittenPart};
use crate::modules::imports::{
    ImportedItem, find_imported_value_site, imported_items, may_name_value,
};
use crate::modules::interop::ImportPhase;
use crate::modules::module_set::ModuleSet;
use crate::modules::requests::{FileScan, ScannedSite, Scans, import_phase, is_replaced_by_object};
use crate::modules::{BindInput, ExportStatement, ModuleRef, find_library_files};
use bun_sema::atom::{Atom, known};
use bun_sema::bind::{Binding, BindingKind, Bound, Decl, SymbolId};
use bun_sema::file_analysis::FileAnalysis;
use bun_sema::hir::{self, ExportSpecId, Flags, FnBody, ImportId, StmtId};
use bun_sema::import_sites::{ImportSiteKind, ImportSpecifier};
use bun_sema::program::{FileId, FileRole, Files, Sym};
use bun_sema::util::SharedSort;

#[derive(Copy, Clone, Debug)]
pub(in crate::modules) enum ExportEntry {
    Local(SymbolId),
    ImportedNamespace {
        site: u32,
        phase: ImportPhase,
    },
    Namespace {
        site: u32,
    },
    Indirect {
        site: u32,
        name: Atom,
        written: Option<WrittenPart>,
    },
}

#[derive(Clone)]
pub(in crate::modules) struct ExportEntries {
    pub file: FileId,
    pub own: Vec<(Atom, ExportEntry)>,
    pub stars: Vec<u32>,
    pub commonjs_imports: Vec<WrittenImport>,
    pub drops_absent_exports: bool,
}

#[derive(Copy, Clone, Debug)]
pub(in crate::modules) struct WrittenImport {
    pub imported: CommonJsImport,
    pub written: WrittenPart,
    pub asked_by: Option<ExportStatement>,
    pub is_dropped_if_absent: bool,
}

#[derive(Clone)]
pub(in crate::modules) struct CollectedEntries {
    pub tables: Vec<ExportEntries>,
    pub commonjs_imports: Vec<WrittenImport>,
    pub commonjs_namespace_loads: Vec<FileId>,
}

fn collect_namespace_loads(
    input: &BindInput<'_, '_>,
    scans: &Scans,
    modules: &ModuleSet,
) -> Vec<FileId> {
    let mut loads = Vec::new();
    for &file in &modules.compiled_files {
        let scan = scans.of(file);
        let sites = input.files.analysis(file).import_sites.iter();
        for (site, scanned) in sites.zip(&scan.sites) {
            match site.kind {
                ImportSiteKind::ImportCall(_) | ImportSiteKind::ExportStar(_) => {}
                _ => continue,
            }
            match scanned {
                ScannedSite::Module(module) => loads.extend(modules.find_commonjs_file(*module)),
                ScannedSite::Candidates(range) => {
                    let spelled = &scan.spellings[range.start as usize..range.end as usize];
                    let candidates = spelled.iter().map(|spelled| spelled.module);
                    loads.extend(candidates.filter_map(|it| modules.find_commonjs_file(it)));
                }
                ScannedSite::Unresolved | ScannedSite::AllModules | ScannedSite::Erased => {}
            }
        }
    }
    loads
}

pub(in crate::modules) fn collect_export_entries(
    input: &BindInput<'_, '_>,
    scans: &Scans,
    modules: &ModuleSet,
) -> CollectedEntries {
    let files = input.files;
    let is_library = find_library_files(input);
    let create_entries = |&file: &FileId| {
        let file = modules.table_file(ModuleRef::File(file))?;
        Some(ExportEntries {
            file,
            own: Vec::new(),
            stars: Vec::new(),
            commonjs_imports: Vec::new(),
            drops_absent_exports: input.typescript_drops_absent_exports && !files.hir(file).is_js(),
        })
    };
    let record_files = modules.record_files.iter();
    let mut entries: Vec<ExportEntries> = record_files.filter_map(create_entries).collect();
    for_each_mut(&mut entries, input.in_parallel, &|module| {
        let file = module.file;
        if files.role(file) == FileRole::TypesOnly || is_library[file.idx()] {
            return;
        }
        let collector = EntryCollector {
            files,
            file,
            hir: files.hir(file),
            bound: files.bound(file),
            analysis: files.analysis(file),
            scan: scans.of(file),
            modules,
            drops_absent_exports: module.drops_absent_exports,
        };
        module.own = collector.collect_own_entries();
        module.stars = collector.collect_stars();
        let has_stars = !module.stars.is_empty();
        module.commonjs_imports = collector.collect_commonjs_imports(&module.own, has_stars);
    });
    let tables = entries.iter_mut();
    let commonjs_imports = tables.flat_map(|module| module.commonjs_imports.drain(..));
    CollectedEntries {
        commonjs_imports: commonjs_imports.collect(),
        tables: entries,
        commonjs_namespace_loads: collect_namespace_loads(input, scans, modules),
    }
}

pub(super) enum ImportedName {
    Name(Atom),
    Namespace,
}

struct EntryCollector<'a, 's> {
    files: &'a Files<'s>,
    file: FileId,
    hir: &'a hir::File<'s>,
    bound: &'a Bound<'s>,
    analysis: &'a FileAnalysis<'s>,
    scan: &'a FileScan,
    modules: &'a ModuleSet,
    drops_absent_exports: bool,
}

impl EntryCollector<'_, '_> {
    fn exporting_file_at(&self, site: usize) -> Option<FileId> {
        match &self.scan.sites[site] {
            ScannedSite::Module(module) => {
                let file = self.modules.find_commonjs_file(*module);
                file.or_else(|| self.modules.table_file(*module))
            }
            _ => None,
        }
    }

    fn add_names_of_import(&self, id: ImportId, imports: &mut Vec<WrittenImport>) {
        let site_kind = ImportSiteKind::Import(id);
        let Some(site) = self.analysis.import_site_index(site_kind) else {
            return;
        };
        let Some(exporter) = self.exporting_file_at(site) else {
            return;
        };
        for (declaration, item) in imported_items(self.files, self.hir, id) {
            let (name, part, range) = match item {
                ImportedItem::Name { name, part, range } => (name, part, range),
                ImportedItem::Namespace(_) => continue,
            };
            let symbol = self.bound.declared_symbol(declaration);
            let is_value = symbol.is_some()
                && find_imported_value_site(self.files, self.file, self.scan, id, symbol).is_some();
            if is_value {
                imports.push(WrittenImport {
                    imported: CommonJsImport {
                        importer: self.file,
                        exporter,
                        name,
                    },
                    written: WrittenPart::new(site, part, site_kind, range),
                    asked_by: None,
                    is_dropped_if_absent: false,
                });
            }
        }
    }

    fn collect_commonjs_imports(
        &self,
        own: &[(Atom, ExportEntry)],
        has_stars: bool,
    ) -> Vec<WrittenImport> {
        let mut imports = Vec::new();
        for index in 0..self.hir.imports.len() as u32 {
            self.add_names_of_import(ImportId(index), &mut imports);
        }
        for &(export_name, entry) in own {
            let ExportEntry::Indirect {
                site,
                name,
                written,
            } = entry
            else {
                continue;
            };
            let asked_by = match self.analysis.import_sites[site as usize].specifier {
                ImportSpecifier::Constant(specifier) => Some(ExportStatement {
                    export_name,
                    specifier,
                }),
                _ => None,
            };
            let Some(written) = written else {
                let mut of_statements = imports.iter_mut();
                let import = of_statements.find(|import| {
                    import.written.order.site == site
                        && import.imported.name == name
                        && import.asked_by.is_none()
                });
                if let Some(import) = import {
                    import.asked_by = asked_by;
                    import.is_dropped_if_absent = self.drops_absent_exports;
                }
                continue;
            };
            let exporter = self.exporting_file_at(site as usize);
            imports.extend(exporter.map(|exporter| WrittenImport {
                imported: CommonJsImport {
                    importer: self.file,
                    exporter,
                    name,
                },
                written,
                asked_by,
                is_dropped_if_absent: self.drops_absent_exports || has_stars,
            }));
        }
        imports
    }

    fn collect_own_entries(&self) -> Vec<(Atom, ExportEntry)> {
        let bound = self.bound;
        let mut rejected: Vec<(SymbolId, Decl)> = (bound.redeclarations.iter())
            .map(|it| (it.symbol, it.decl))
            .collect();
        rejected.shared_sort_by_key(|it| it.0);
        // A type that conflicts with a value of the same name may hold the place in the table.
        let rejected_entry = |symbol: SymbolId| {
            let first = rejected.partition_point(|it| it.0 < symbol);
            let mut of_symbol = rejected[first..].iter().take_while(|it| it.0 == symbol);
            of_symbol.find_map(|&(_, decl)| self.declaration_entry(symbol, decl))
        };
        let entry_of = |&(name, symbol): &(Atom, SymbolId)| {
            let mut declarations = bound.symbol(symbol).decls.iter();
            let entry = declarations
                .find_map(|&decl| self.declaration_entry(symbol, decl))
                .or_else(|| rejected_entry(symbol))?;
            (name != known::export_equals).then_some((name, entry))
        };
        let table = bound.table(bound.symbol(bound.file_symbol).exports);
        table.iter().filter_map(entry_of).collect()
    }

    fn collect_stars(&self) -> Vec<u32> {
        let site_of = |&(container, statement): &(SymbolId, StmtId)| {
            let kind = ImportSiteKind::ExportStar(statement);
            let site = self.analysis.import_site_index(kind)?;
            let is_loaded = matches!(self.scan.sites[site], ScannedSite::Module(_));
            (is_loaded && container == self.bound.file_symbol).then_some(site as u32)
        };
        let stars = self.bound.export_stars.iter();
        stars.filter_map(site_of).collect()
    }

    fn declaration_entry(&self, symbol: SymbolId, declaration: Decl) -> Option<ExportEntry> {
        match declaration {
            Decl::ExportSpec(specifier) => self.specifier_entry(symbol, specifier),
            Decl::ExportStarAs(statement) => {
                let site = self.find_value_site(ImportSiteKind::ExportStar(statement), symbol)?;
                Some(ExportEntry::Namespace { site })
            }
            Decl::Enum(_) | Decl::Module(_) if !self.decides_its_export(declaration) => None,
            Decl::Var(_)
            | Decl::Fn(_)
            | Decl::Class(_)
            | Decl::Enum(_)
            | Decl::Module(_)
            | Decl::ImportEquals(_)
            | Decl::ExportExpr(_) => {
                let local = self.bound.exported_variable(declaration)?;
                Some(ExportEntry::Local(local))
            }
            _ => None,
        }
    }

    fn decides_its_export(&self, declaration: Decl) -> bool {
        let bound = self.bound;
        let binding = bound.declared_symbol(declaration);
        let Some(scope) = bound.symbol_scope(binding).some() else {
            return true;
        };
        let locals = bound.scopes[scope.idx()].locals;
        let local = bound.lookup(locals, bound.symbol(binding).name);
        let local = local.unwrap_or(binding);
        // `bun run` exports the object of an enum as the enum says, whatever a namespace in front of it says.
        let is_enum = |it| matches!(it, Decl::Enum(_)) && self.produces_code(it);
        let first = bound
            .first_declaration(self.hir, local, is_enum)
            .or_else(|| bound.first_declaration(self.hir, local, |it| self.produces_code(it)));
        first.is_none_or(|first| first == declaration)
    }

    fn produces_code(&self, declaration: Decl) -> bool {
        let is_ambient = |flags: Flags| flags.contains(Flags::AMBIENT);
        match declaration {
            Decl::Class(it) => !is_ambient(self.hir[it].flags),
            Decl::Fn(it) => {
                !is_ambient(self.hir[it].flags) && !matches!(self.hir[it].body, FnBody::None)
            }
            Decl::Enum(it) => !is_ambient(self.hir[it].flags),
            Decl::Module(it) => self.bound.makes_namespace_object(self.hir, it),
            _ => false,
        }
    }

    fn specifier_entry(&self, alias: SymbolId, specifier: ExportSpecId) -> Option<ExportEntry> {
        let item = self.hir[specifier];
        let export = self.hir[item.export];
        if item.type_only || export.type_only {
            return None;
        }
        if !export.has_module_specifier {
            return match self.bound.exported_binding(specifier) {
                Binding::Symbol(local) => self.local_entry(local),
                Binding::Arguments(_) | Binding::CommonJs(_) | Binding::Free => None,
            };
        }
        let site_kind = ImportSiteKind::ExportFrom(item.export);
        let site = self.find_value_site(site_kind, alias)?;
        let part = SitePart::Name(specifier.0 - export.items.start);
        let written = WrittenPart::new(site as usize, part, site_kind, item.start..item.end);
        Some(ExportEntry::Indirect {
            site,
            name: item.local,
            written: Some(written),
        })
    }

    fn find_import_declaration(&self, local: SymbolId) -> Option<(ImportId, ImportedName)> {
        if self.bound.binding_kind(local) != BindingKind::Import {
            return None;
        }
        let mut declarations = self.bound.symbol(local).decls.iter();
        declarations.find_map(|&declaration| {
            let import = match declaration {
                Decl::ImportDefault(import) => (import, ImportedName::Name(known::default)),
                Decl::ImportNamespace(import) => (import, ImportedName::Namespace),
                Decl::ImportSpec(specifier) => {
                    let specifier = self.hir[specifier];
                    (specifier.import, ImportedName::Name(specifier.imported))
                }
                _ => return None,
            };
            (self.bound.declared_symbol(declaration) == local).then_some(import)
        })
    }

    fn local_entry(&self, local: SymbolId) -> Option<ExportEntry> {
        let Some((import, imported)) = self.find_import_declaration(local) else {
            let has_value = self.bound.has_runtime_value(local);
            return has_value.then_some(ExportEntry::Local(local));
        };
        let site = find_imported_value_site(self.files, self.file, self.scan, import, local)?;
        let is_copy = matches!(self.scan.sites[site], ScannedSite::Module(target) if is_replaced_by_object(target));
        if is_copy {
            return Some(ExportEntry::Local(local));
        }
        let site = site as u32;
        Some(match imported {
            ImportedName::Namespace => ExportEntry::ImportedNamespace {
                site,
                phase: import_phase(self.hir, import),
            },
            ImportedName::Name(name) => ExportEntry::Indirect {
                site,
                name,
                written: None,
            },
        })
    }

    fn find_value_site(&self, kind: ImportSiteKind, alias: SymbolId) -> Option<u32> {
        let site = self.analysis.import_site_index(kind)?;
        let (file, id) = (self.file, alias);
        let has_value = || may_name_value(self.files, Sym { file, id });
        let is_type = self.files.role(file) == FileRole::Checked && !has_value();
        let is_erased = is_type || self.scan.sites[site] == ScannedSite::Erased;
        (!is_erased).then_some(site as u32)
    }
}

#[cfg(test)]
mod tests {
    use super::collect_export_entries;
    use crate::modules::ExportBinding;
    use crate::modules::module_set::collect_modules;
    use crate::modules::requests::scan_files;
    use crate::modules::testing::{file_named, with_graph};
    use bstr::BStr;

    fn assert_exported_variables(files: &[(&str, &str)], expected: &[(&str, &str)]) {
        with_graph(files, |graph, input| {
            for &(exporter, declaring_file) in expected {
                let [export] = graph.exports(file_named(input, exporter)) else {
                    panic!("{exporter} does not have exactly one export");
                };
                let ExportBinding::Variable(symbol) = export.binding else {
                    panic!("{exporter}: {:?}", export.binding);
                };
                assert_eq!(symbol.file, file_named(input, declaring_file), "{exporter}");
            }
        });
    }

    #[test]
    fn export_behind_the_first_declaration_is_lost() {
        let exported = "export namespace K { export const a = 1 }";
        let local = "namespace K { export const b = 1 }";
        let cases = [
            ("class.ts", format!("class K {{}} {exported}"), "look"),
            (
                "function.ts",
                format!("function K() {{}} {exported}"),
                "look",
            ),
            ("enum.ts", format!("enum K {{ b }} {exported}"), "look"),
            (
                "enums.ts",
                "enum K { b } export enum K { c = 1 }".into(),
                "look",
            ),
            ("namespace.ts", format!("{local} {exported}"), "look"),
            ("three.ts", format!("{local} {exported} {local}"), "look"),
            (
                "default.ts",
                format!("export default class K {{}} {exported}"),
                "default look",
            ),
            (
                "types.ts",
                format!("interface K {{}} namespace K {{ type T = 1 }} {exported}"),
                "K look",
            ),
            ("first.ts", format!("{exported} {local}"), "K look"),
            (
                "class-first.ts",
                format!("export class K {{}} {local}"),
                "K look",
            ),
            (
                "both.ts",
                format!("export enum K {{ b }} {exported}"),
                "K look",
            ),
        ];
        let texts = cases
            .each_ref()
            .map(|(_, text, _)| format!("{text} export const look = 1"));
        let imports = cases
            .each_ref()
            .map(|(name, ..)| ["import './", name, "';"].concat())
            .concat();
        let mut program = vec![("main.ts", imports.as_str())];
        program.extend(
            cases
                .iter()
                .zip(&texts)
                .map(|((name, ..), text)| (*name, text.as_str())),
        );
        with_graph(&program, |graph, input| {
            for (file, _, names) in &cases {
                let exports = graph.exports(file_named(input, file)).iter();
                let mut found: Vec<&[u8]> = exports
                    .map(|export| input.files.atoms.bytes(export.name))
                    .collect();
                found.sort_unstable();
                assert_eq!(
                    BStr::new(&found.join(&b" "[..])),
                    BStr::new(names),
                    "{file}"
                );
            }
        });
    }

    #[test]
    fn local_value_replaces_import() {
        let files = [
            ("main.ts", "import './type_only'; import './named'"),
            ("types.ts", "export interface A {}"),
            (
                "type_only.ts",
                "import type { A } from './types'; function A() {} export { A }",
            ),
            (
                "named.ts",
                "import { A } from './types'; const A = 1; export { A }",
            ),
        ];
        let expected = [("type_only.ts", "type_only.ts"), ("named.ts", "named.ts")];
        assert_exported_variables(&files, &expected);
    }

    #[test]
    fn import_after_interface_is_indirect() {
        let files = [
            ("main.ts", "import './merged'"),
            ("values.ts", "export const b = 1"),
            (
                "merged.ts",
                "interface b {} import { b } from './values'; export { b }",
            ),
        ];
        assert_exported_variables(&files, &[("merged.ts", "values.ts")]);
    }

    #[test]
    fn import_calls_and_stars_load_namespaces_of_commonjs_files() {
        let main = "import { named } from './named.cjs'; export * from './star.cjs';\n\
                    export * as all from './star_as.cjs'; import('./called.cjs');\n\
                    import('./module.js'); console.log(named);\n\
                    export const load = (name) => import(`./pages/${name}.cjs`);";
        let files = [
            ("main.js", main),
            ("named.cjs", "exports.named = 1"),
            ("star.cjs", "exports.a = 1"),
            ("star_as.cjs", "exports.b = 1"),
            ("called.cjs", "exports.c = 1"),
            ("module.js", "export {}"),
            ("pages/home.cjs", "exports.d = 1"),
        ];
        with_graph(&files, |_, input| {
            let scans = scan_files(input);
            let modules = collect_modules(input, &scans);
            let entries = collect_export_entries(input, &scans, &modules);
            let mut loads = entries.commonjs_namespace_loads;
            loads.sort_unstable();
            let names = ["star.cjs", "star_as.cjs", "called.cjs", "pages/home.cjs"];
            let mut expected = names.map(|name| file_named(input, name));
            expected.sort_unstable();
            assert_eq!(loads, expected);
        });
    }
}
