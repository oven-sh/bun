//! Makes each import of a declaration file mean the same after the build.

use super::edits::{
    Edits, Parsed, braced, cat, end_line, end_of_string_literal, export_specifier, quoted,
    with_parsed,
};
use super::exports::{
    AUGMENTED, export_explicitly, export_specifier_as_is, exported_names, import_specifier,
    is_assigned,
};
use super::generated::{Adapter, MEMBER};
use super::globals::Names;
use super::{
    Import, ImportedNames, OptionalExport, Published, Publisher, Target, Warning, has_globals,
    stays_an_import,
};
use bun_core::strings;
use bun_sema::atom::{Atom, known};
use bun_sema::check::{DeclaredImport, ImportedView, ModuleExports, ValueOrigin};
use bun_sema::hir::{
    Flags, ImportAttributesToken, ImportEqualsTarget, ModuleName, ReferenceKind, ResolutionMode,
    SpecifierKind, StmtId, StmtKind, TypeNode, TypeNodeKind, end_of_expr,
};
use bun_sema::program::{FileId, Sym};
use bun_sema::resolve::split_package_name;
use bun_sema::util::FxHashSet;
use std::collections::BTreeSet;

/// A specifier that names a file by its `FileId`, for the statements that the build makes up.
const FILE_SCHEME: &[u8] = b"bun:declaration/";

pub(super) fn specifier_of_file(file: FileId) -> Vec<u8> {
    quoted(&cat!(FILE_SCHEME, file.0.to_string().as_bytes()))
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum FileForm {
    /// All of a module, or a part of one.
    Module,
    /// In another format than the build.
    ModuleIn(ResolutionMode),
    Script,
}

pub(super) enum Resolved {
    /// The build writes the file, in the format of the package. `None`: it's a script.
    Published(Target, Option<Sym>),
    /// A file of a package.
    Installed(Target, Sym),
    /// Nothing about it depends on the importer.
    Kept(Target),
    Untyped,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Imported<'a> {
    Default,
    Name(&'a [u8]),
    /// `import * as a`
    Namespace,
    /// `import a = require()`, `export * as a`
    Module,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Route {
    Direct,
    /// With `resolution-mode`, which only goes with `import type` and `export type`.
    TypesIn(ResolutionMode),
    Through(Adapter),
}

#[derive(Clone, Copy)]
pub(super) struct Binding<'a> {
    imported: Imported<'a>,
    /// What it's called here, or exported as.
    pub(super) name: &'a [u8],
    pub(super) is_type_only: bool,
    route: Route,
}

impl<'a> Binding<'a> {
    pub(super) fn named(name: &'a [u8], is_type_only: bool) -> Self {
        Binding {
            imported: Imported::Name(name),
            name,
            is_type_only,
            route: Route::Direct,
        }
    }

    pub(super) fn imports(&self, name: &[u8]) -> bool {
        match self.imported {
            Imported::Default => name == b"default",
            Imported::Name(imported) => name == imported,
            Imported::Namespace | Imported::Module => false,
        }
    }

    pub(super) fn import_as(&self, local: &[u8], is_type_only: bool, specifier: &[u8]) -> Vec<u8> {
        let binding = Binding {
            name: local,
            is_type_only,
            ..*self
        };
        let statements = statements_for(false, &[binding]).into_iter();
        let statements =
            statements.map(|(_, _, [before, after])| cat!(before, specifier, after, b"\n"));
        statements.collect::<Vec<_>>().concat()
    }
}

/// How Node.js gets to a file of a package from a file of this one.
struct Reach {
    /// The format of the importer doesn't lead to it, or can't load it. This one does.
    other_mode: Option<ResolutionMode>,
    /// It's the CommonJS file that the project has the types from.
    is_same_commonjs_file: bool,
}

struct Part<'p, 'a, 's> {
    parsed: &'p Parsed<'a, 's>,
    file: FileId,
    format: ResolutionMode,
    edits: Edits,
    /// At their places in the old text.
    imports: Vec<Import>,
    /// What is added at the end.
    tail: Published,
    untyped: FxHashSet<&'a [u8]>,
    exports_explicitly: bool,
}

impl<'p, 'a, 's> Part<'p, 'a, 's> {
    fn new(parsed: &'p Parsed<'a, 's>, file: FileId, format: ResolutionMode) -> Self {
        Part {
            parsed,
            file,
            format,
            edits: Edits::default(),
            imports: Vec::new(),
            tail: Published::default(),
            untyped: FxHashSet::default(),
            exports_explicitly: false,
        }
    }

    fn append_to(self, published: &mut Published, optional_exports: &mut Vec<OptionalExport>) {
        let (text, moved) = self.edits.apply(self.parsed.text);
        optional_exports.retain_mut(|it| {
            let range = moved.range((it.start, it.end));
            (it.start, it.end) = range.unwrap_or_default();
            range.is_some()
        });
        published.optional_exports.append(optional_exports);
        let imports = self.imports.into_iter().filter_map(|import| {
            let (start, end) = moved.range((import.start, import.end))?;
            Some(Import {
                start,
                end,
                statement: import.statement.and_then(|it| moved.range(it)),
                ..import
            })
        });
        published.append(text, imports.collect());
        published.append(self.tail.text, self.tail.imports);
    }

    fn add(&mut self, (start, end): (u32, u32), target: Target, names: ImportedNames) {
        self.imports.push(Import {
            start,
            end,
            statement: None,
            makes_module: false,
            is_reference: false,
            names,
            target,
        });
    }

    /// The end of the `with { .. }` that starts between `start` and `end`.
    fn end_of_attributes(&self, start: u32, end: u32) -> Option<u32> {
        let hir = &self.parsed.hir;
        let mut attributes = hir.import_attributes.iter();
        let found = attributes.find(|it| (start..end).contains(&it.0))?;
        Some(end_of_expr(hir, found.1))
    }

    fn remove_attributes(&mut self, specifier: (u32, u32), statement: StmtId) {
        let end = self.parsed.range(statement).1;
        if let Some(end) = self.end_of_attributes(specifier.1, end) {
            self.edits.replace((specifier.1, end), b"");
        }
    }

    fn export_explicitly(&mut self) {
        if !std::mem::replace(&mut self.exports_explicitly, true) {
            export_explicitly(self.parsed, &mut self.edits);
        }
    }

    fn add_export(&mut self, specifier: &[u8]) {
        self.export_explicitly();
        (self.tail.text).extend(cat!(b"export { ", specifier, b" };\n"));
    }
}

fn attributes_for(mode: ResolutionMode) -> &'static [u8] {
    match mode {
        ResolutionMode::Require => b"{ \"resolution-mode\": \"require\" }",
        _ => b"{ \"resolution-mode\": \"import\" }",
    }
}

impl<'p> Publisher<'_, 'p, '_, '_> {
    /// The specifiers of a part are those of its file. `optional_exports` are in the first part.
    pub(super) fn rewrite_imports(
        &mut self,
        parts: Vec<(FileId, Vec<u8>)>,
        mut optional_exports: Vec<OptionalExport>,
        form: FileForm,
    ) -> Published {
        let mut published = Published {
            other_format: match form {
                FileForm::ModuleIn(format) => Some(format),
                _ => None,
            },
            ..Default::default()
        };
        let mut names = Names::default();
        let (first, is_whole) = (parts.first().map(|it| it.0), parts.len() == 1);
        for (file, text) in parts {
            with_parsed(&text, |parsed| {
                let assigns =
                    |it: &bun_sema::hir::Stmt| matches!(it.kind, StmtKind::ExportAssign(_));
                if !self.is_commonjs() && parsed.hir.stmts.iter().any(assigns) {
                    published.other_format = Some(ResolutionMode::Require);
                }
                published.declares_globals |= (form == FileForm::Script
                    || parsed.hir.has_module_syntax)
                    && has_globals(&parsed.hir, &|it| parsed.name(it));
                names.add(parsed, form);
                let format = published.other_format.unwrap_or(self.build.format);
                let mut part = Part::new(parsed, file, format);
                self.rewrite_statements(&mut part, &names, is_whole);
                self.rewrite_types(&mut part);
                self.rewrite_references(&mut part, &mut published.loads);
                part.append_to(&mut published, &mut optional_exports);
            });
        }
        published.warnings = std::mem::take(&mut self.warnings);
        published.packages = std::mem::take(&mut self.packages);
        if let Some(file) = first {
            self.find_globals(file, &names, form, &mut published);
        }
        (published.packages).retain(|it| !strings::contains(&published.text, &quoted_types(it)));
        published
    }

    /// Only the paths to other files change.
    pub(super) fn publish_as_written(&mut self, file: FileId, text: &[u8]) -> Published {
        let mut published = Published {
            other_format: match bun_paths::extension(self.checker.source_path(file)) {
                b".cts" | b".cjs" => Some(ResolutionMode::Require),
                b".mts" | b".mjs" => Some(ResolutionMode::Import),
                _ => None,
            },
            ..Default::default()
        };
        let mut names = Names::default();
        with_parsed(text, |parsed| {
            let hir = &parsed.hir;
            published.declares_globals = has_globals(hir, &|it| parsed.name(it));
            let form = match hir.has_module_syntax {
                true => FileForm::Module,
                false => FileForm::Script,
            };
            names.add(parsed, form);
            // A statement in `declare module "a" { .. }` can't have a relative specifier (TS2439).
            let is_in_block = |pos| {
                (hir.modules.iter()).any(|it| (it.name_pos..hir[it.stmt].loc.end).contains(&pos))
            };
            let used = (hir.specifier_uses.iter())
                .filter(|it| it.kind == SpecifierKind::ImportType || !is_in_block(it.pos))
                .map(|it| (it.pos, it.spec, it.kind, it.mode));
            let augmented = hir.modules.iter().filter_map(|it| match it.name {
                ModuleName::String(name) if hir.has_module_syntax => Some((
                    it.name_pos,
                    name,
                    SpecifierKind::Import,
                    ResolutionMode::None,
                )),
                _ => None,
            });
            let mut part = Part::new(parsed, file, ResolutionMode::None);
            for (start, specifier, kind, mode) in used.chain(augmented) {
                let specifier = parsed.name(specifier);
                let target = match self.resolve_as_declared(file, specifier, kind, mode) {
                    DeclaredImport::File(it)
                        if !(self.checker)
                            .names_declarations_of_own_package(file, specifier, it) =>
                    {
                        self.target_of_file(it)
                    }
                    // `paths` leads to code of the project.
                    DeclaredImport::Package {
                        module: Some(it), ..
                    } if self.checker.is_file(it)
                        && !self.checker.is_installed(it.file)
                        && self.checker.file_text(it.file).is_none() =>
                    {
                        self.target_of_file(it.file)
                    }
                    DeclaredImport::Package { name, .. } => Target::Package(name),
                    DeclaredImport::Ambient(module, _) => {
                        // `declare module "./a.txt"` adds to `*.txt` for each file with that specifier.
                        published.declares_globals |=
                            hir.modules.iter().any(|it| it.name_pos == start);
                        published.loads.extend(self.sources_that_declare(module));
                        continue;
                    }
                    _ => continue,
                };
                if let Some(end) = end_of_string_literal(text, start as usize) {
                    part.add((start, end as u32), target, ImportedNames::All);
                }
            }
            self.rewrite_references(&mut part, &mut published.loads);
            part.append_to(&mut published, &mut Vec::new());
        });
        published.packages = std::mem::take(&mut self.packages);
        self.find_globals(file, &names, FileForm::Script, &mut published);
        (published.packages).retain(|it| !strings::contains(&published.text, &quoted_types(it)));
        published
    }

    pub(super) fn resolve_as_declared(
        &self,
        file: FileId,
        specifier: &[u8],
        kind: SpecifierKind,
        mode: ResolutionMode,
    ) -> DeclaredImport<'p> {
        let index = specifier.strip_prefix(FILE_SCHEME);
        if let Some(index) = index.and_then(|it| bun_core::fmt::parse_int(it, 10).ok()) {
            return DeclaredImport::File(FileId(index));
        }
        (self.build).resolve(self.checker, self.importer(file), specifier, kind, mode)
    }

    pub(super) fn resolve(
        &mut self,
        parsed: &Parsed<'_, '_>,
        file: FileId,
        specifier: &[u8],
        kind: SpecifierKind,
        mode: ResolutionMode,
    ) -> Resolved {
        match self.resolve_as_declared(file, specifier, kind, mode) {
            DeclaredImport::File(target) => {
                if (self.build.is_external)(specifier) != Some(false)
                    && (self.checker).names_declarations_of_own_package(file, specifier, target)
                    && self.checker.can_depend_on_conditions(specifier)
                    && !(self.build.is_in_outdir)(self.checker.file_path(target))
                {
                    return Resolved::Kept(Target::Package(None));
                }
                let module = self.checker.module_of_file(target);
                Resolved::Published(self.target_of_file(target), module)
            }
            DeclaredImport::Json(module) => {
                Resolved::Published(self.target_of_json(module.file), Some(module))
            }
            DeclaredImport::Ambient(module, name) => {
                if parsed.declares_ambient_module(name) {
                    return Resolved::Kept(Target::Package(None));
                }
                let target = self.target_of_ambient(module, name, specifier);
                Resolved::Published(target, Some(module))
            }
            DeclaredImport::Package { name: None, .. }
                if split_package_name(specifier).0 == self.build.package.name =>
            {
                Resolved::Kept(Target::Package(None))
            }
            DeclaredImport::Package { name, module } => {
                let importer = self.importer(file);
                (self.packages)
                    .extend(module.and_then(|it| self.checker.types_reference_for(importer, it)));
                // A style sheet of a dependency.
                if kind == SpecifierKind::SideEffect
                    && module.is_none()
                    && !matches!(
                        bun_paths::extension(specifier),
                        b"" | b".js" | b".mjs" | b".cjs"
                    )
                    && !split_package_name(specifier).1.is_empty()
                {
                    return Resolved::Untyped;
                }
                match module.filter(|&it| self.checker.is_file(it)) {
                    Some(module) => {
                        let missing =
                            (self.checker).missing_dependency(self.importer(file), module);
                        (self.warnings)
                            .extend(missing.map(|package| Warning::MissingDependency { package }));
                        let name = name.or_else(|| self.file_in_dependency(specifier, module));
                        Resolved::Installed(Target::Package(name), module)
                    }
                    None => Resolved::Kept(Target::Package(name)),
                }
            }
            DeclaredImport::Untyped => Resolved::Untyped,
        }
    }

    /// `lodash/fp.js` for `lodash/fp`, as in the JavaScript.
    fn file_in_dependency(&self, specifier: &[u8], module: Sym) -> Option<Vec<u8>> {
        let (node, package, mode) = (self.build.node, self.build.package, ResolutionMode::Import);
        if self.build.format != mode
            || split_package_name(specifier).1.is_empty()
            || !self.checker.can_name_file_in_dependency(specifier)
            || (node.types_of(specifier, &package.entry_point, mode)).is_some()
        {
            return None;
        }
        let file = Some(self.checker.file_path(module.file));
        let named = [&b".js"[..], b"/index.js"].map(|it| cat!(specifier, it));
        (named.into_iter()).find(|it| node.types_of(it, &package.entry_point, mode) == file)
    }

    /// The format that leads to a file of a package, if that of the build doesn't.
    pub(super) fn other_format_for(
        &self,
        specifier: &[u8],
        target: &Target,
    ) -> Option<ResolutionMode> {
        (self.reach(self.build.format, specifier, target, None)).other_mode
    }

    fn reach(
        &self,
        format: ResolutionMode,
        specifier: &[u8],
        target: &Target,
        module: Option<Sym>,
    ) -> Reach {
        let name = match target {
            Target::Package(Some(name)) => name,
            _ => specifier,
        };
        let (node, from) = (self.build.node, &self.build.package.entry_point);
        let found = node.types_of(name, from, format);
        let is_commonjs = found.is_some_and(|it| !node.is_ecmascript_module(it));
        let (other, is_out_of_reach) = match format {
            ResolutionMode::Require => (ResolutionMode::Import, !is_commonjs),
            _ => (ResolutionMode::Require, found.is_none()),
        };
        Reach {
            other_mode: (is_out_of_reach && node.types_of(name, from, other).is_some())
                .then_some(other),
            is_same_commonjs_file: is_commonjs
                && found == module.map(|it| self.checker.file_path(it.file)),
        }
    }

    /// `Some` if the file has an `export =` that the project doesn't know of.
    fn adapter_to_lost_shape(&mut self, module: Sym) -> Option<Adapter> {
        match self.checker.module_exports_of(module) {
            _ if !self.is_commonjs() => None,
            ModuleExports::DefaultExport | ModuleExports::AssignedInSource => {
                match self.checker.adds_exports_to_assigned_value(module) {
                    true => Some(Adapter::DefaultMember),
                    false => Some(Adapter::Whole),
                }
            }
            _ => None,
        }
    }

    fn rewrite_statements(&mut self, part: &mut Part<'_, '_, '_>, names: &Names, is_whole: bool) {
        let (parsed, hir) = (part.parsed, &part.parsed.hir);
        let has_other_module_syntax =
            !is_whole || parsed.top_level().any(|it| parsed.binds_or_exports(it));
        let blocks = hir.modules.iter().flat_map(|it| hir.ids(it.body));
        let statements =
            (parsed.top_level().map(|it| (it, true))).chain(blocks.map(|it| (it, false)));
        for (statement, is_top_level) in statements {
            let (spec, kind, mode) = match hir[statement].kind {
                StmtKind::Import(it) => match parsed.binds_or_exports(statement) {
                    true => (hir[it].spec, SpecifierKind::Import, hir[it].mode),
                    false => (hir[it].spec, SpecifierKind::SideEffect, hir[it].mode),
                },
                StmtKind::ImportEquals(it) => {
                    let spec = hir[it].target.spec();
                    (spec, SpecifierKind::Require, ResolutionMode::None)
                }
                StmtKind::ExportNamed(it) => (hir[it].spec, SpecifierKind::Import, hir[it].mode),
                StmtKind::ExportStar { spec, mode, .. } => (spec, SpecifierKind::Import, mode),
                StmtKind::Module(it) if is_top_level && hir.has_module_syntax => {
                    self.rewrite_augmentation(part, it);
                    continue;
                }
                _ => continue,
            };
            let at = (spec.is_some()).then(|| parsed.specifier_after(hir[statement].start));
            let Some(at) = at.flatten() else {
                continue;
            };
            let resolved = self.resolve(parsed, part.file, parsed.name(spec), kind, mode);
            let site = Site {
                statement,
                at,
                specifier: parsed.name(spec),
                has_mode: mode != ResolutionMode::None,
            };
            if !matches!(resolved, Resolved::Installed(..) | Resolved::Kept(_)) {
                part.remove_attributes(at, statement);
            }
            match hir[statement].kind {
                _ if kind == SpecifierKind::SideEffect => {
                    let makes_module = is_top_level && !has_other_module_syntax;
                    self.rewrite_side_effect(part, site, resolved, makes_module);
                }
                StmtKind::ExportStar {
                    alias, type_only, ..
                } if alias.is_none() => self.rewrite_star(part, site, resolved, type_only),
                _ => self.rewrite_bindings(part, site, resolved, names, is_top_level),
            }
        }
    }

    /// In a module, `declare module "./a" { .. }` adds to what `./a` names.
    fn rewrite_augmentation(
        &mut self,
        part: &mut Part<'_, '_, '_>,
        block: bun_sema::hir::ModuleId,
    ) {
        let parsed = part.parsed;
        let block = &parsed.hir[block];
        let ModuleName::String(name) = block.name else {
            return;
        };
        let Some(end) = end_of_string_literal(parsed.text, block.name_pos as usize) else {
            return;
        };
        let (kind, mode) = (SpecifierKind::Import, ResolutionMode::None);
        let mut names = ImportedNames::All;
        let target = match self.resolve(parsed, part.file, parsed.name(name), kind, mode) {
            Resolved::Published(target, Some(module))
                if self.checker.is_file(module)
                    && self.checker.has_export_assignment(module)
                    && self.build_for(module).format == ResolutionMode::Import =>
            {
                self.add_to_default_export(part, block, module);
                names = ImportedNames::Some(vec![AUGMENTED.to_vec()]);
                target
            }
            Resolved::Published(target, _) | Resolved::Installed(target, _) => target,
            Resolved::Kept(target) => {
                return part.add((block.name_pos, end as u32), target, ImportedNames::All);
            }
            Resolved::Untyped => {
                return part.edits.remove(parsed.text, parsed.range(block.stmt));
            }
        };
        // The block doesn't load the file that it adds to.
        if !parsed.hir.specifier_uses.iter().any(|it| it.spec == name) {
            let quoted = parsed.slice(block.name_pos, end as u32);
            let names = ImportedNames::Some(Vec::new());
            (part.tail).add_import(
                [b"import type {} from ", quoted, b";"],
                target.clone(),
                names,
            );
        }
        part.add((block.name_pos, end as u32), target, names);
    }

    fn add_to_default_export(
        &mut self,
        part: &mut Part<'_, '_, '_>,
        block: &bun_sema::hir::Module,
        module: Sym,
    ) {
        let (parsed, hir) = (part.parsed, &part.parsed.hir);
        let (Some(first), Some(last)) = (hir.ids(block.body).next(), hir.ids(block.body).last())
        else {
            return;
        };
        let names_in = |block: &bun_sema::hir::Module| -> BTreeSet<&[u8]> {
            (hir.ids(block.body).flat_map(|it| parsed.names_bound_by(it))).collect()
        };
        let earlier =
            (hir.modules.iter()).filter(|it| it.name == block.name && it.name_pos < block.name_pos);
        let earlier: BTreeSet<&[u8]> = earlier.flat_map(names_in).collect();
        let mut after = b"\n    }".to_vec();
        for name in names_in(block).difference(&earlier) {
            if self.checker.is_type_first_added_by(part.file, module, name) {
                after.extend(cat!(b"\n    export import ", name, b" = "));
                after.extend(cat!(AUGMENTED, b".", name, b";"));
            }
        }
        let before = cat!(b"\n    namespace ", AUGMENTED, b" {");
        part.edits.insert(hir[first].loc.pos, before);
        part.edits.insert(hir[last].loc.end, after);
    }

    fn rewrite_side_effect(
        &mut self,
        part: &mut Part<'_, '_, '_>,
        site: Site<'_>,
        resolved: Resolved,
        makes_module: bool,
    ) {
        let parsed = part.parsed;
        let target = match resolved {
            Resolved::Installed(target, module) => {
                if let Some(mode) = self
                    .reach(part.format, site.specifier, &target, Some(module))
                    .other_mode
                {
                    part.edits.insert(site.at.0, b"type {} from ");
                    part.edits
                        .insert(site.at.1, cat!(b" with ", attributes_for(mode)));
                }
                target
            }
            Resolved::Published(target, _) | Resolved::Kept(target) => target,
            Resolved::Untyped => Target::Unresolved,
        };
        if makes_module {
            part.export_explicitly();
        }
        part.add(site.at, target, ImportedNames::Some(Vec::new()));
        if let Some(import) = part.imports.last_mut() {
            import.statement = Some(parsed.range(site.statement));
            import.makes_module = makes_module;
        }
    }

    fn rewrite_star(
        &mut self,
        part: &mut Part<'_, '_, '_>,
        site: Site<'_>,
        resolved: Resolved,
        is_type_only: bool,
    ) {
        let quoted = part.parsed.slice(site.at.0, site.at.1);
        let mut values = match resolved {
            Resolved::Published(_, Some(module)) if is_type_only && self.is_commonjs() => {
                self.values_of(module)
            }
            // It can be written as a reference to the file that declares it.
            Resolved::Published(_, Some(module)) if !self.checker.is_file(module) => {
                self.checker.exports_without_value(module)
            }
            _ => Vec::new(),
        };
        let own = exported_names(part.parsed);
        values.retain(|it| it != b"default" && !own.contains(&&it[..]));
        let target = match resolved {
            Resolved::Published(target, Some(module))
                if self.build_for(module).format == ResolutionMode::Require
                    && is_assigned(self.checker, module, &self.build) =>
            {
                self.adapter(Adapter::Whole, module, quoted, &target)
            }
            Resolved::Installed(target, module) => {
                let reach = self.reach(part.format, site.specifier, &target, Some(module));
                if let Some(mode) = reach.other_mode.filter(|_| !site.has_mode)
                    && (is_type_only || !self.exports_values(part.file, module))
                {
                    let start = part.parsed.range(site.statement).0;
                    part.edits
                        .replace((start, site.at.0), b"export type * from ");
                    part.edits
                        .insert(site.at.1, cat!(b" with ", attributes_for(mode)));
                }
                match reach.is_same_commonjs_file && self.checker.has_export_assignment(module) {
                    true => self.adapter(Adapter::Whole, module, quoted, &target),
                    false => target,
                }
            }
            Resolved::Published(target, _) | Resolved::Kept(target) => target,
            Resolved::Untyped => {
                let statement = part.parsed.range(site.statement);
                return part.edits.replace(statement, b"export {};");
            }
        };
        if !values.is_empty() {
            let values: Vec<_> = values.iter().map(|it| export_specifier_as_is(it)).collect();
            let before = cat!(b"export type ", braced(&values), b" from ");
            (part.tail).add_import([&before, quoted, b";"], target.clone(), ImportedNames::All);
        }
        part.add(site.at, target, ImportedNames::All);
    }

    fn exports_values(&mut self, importer: FileId, module: Sym) -> bool {
        let names = self.checker.names_exported_to(importer, module);
        names.iter().any(|it| it.is_value && it.name != b"default")
    }

    /// Tools that ask for the meaning of each exported symbol take these for values that `export type *` exports.
    fn values_of(&mut self, module: Sym) -> Vec<Vec<u8>> {
        let build = &self.build;
        let names =
            (self.checker).declared_value_exports(module, build.format, &|checker, file, name| {
                stays_an_import(checker, file, name, build)
            });
        (names.into_iter())
            .filter(|it| matches!(it.1, ValueOrigin::Project | ValueOrigin::Declared))
            .map(|it| it.0)
            .collect()
    }

    fn rewrite_bindings<'a>(
        &mut self,
        part: &mut Part<'_, 'a, '_>,
        site: Site<'_>,
        resolved: Resolved,
        names: &Names,
        is_top_level: bool,
    ) {
        let parsed = part.parsed;
        let (is_export, written) = bindings_of(parsed, site.statement);
        let mut bindings = written.clone();
        let (target, module) = match resolved {
            Resolved::Kept(target) => return part.add(site.at, target, ImportedNames::All),
            Resolved::Published(target, None) => (target, None),
            Resolved::Published(target, Some(module)) => {
                for binding in &mut bindings {
                    self.bind_to_published(part.file, module, is_export, binding);
                }
                (target, Some(module))
            }
            Resolved::Installed(target, module) => {
                let reach = self.reach(part.format, site.specifier, &target, Some(module));
                for binding in bindings.iter_mut().filter(|_| !site.has_mode) {
                    let is_passed_on = is_export || names.is_aliased(binding.name);
                    let is_star = is_export && binding.imported == Imported::Module;
                    match is_star && reach.is_same_commonjs_file {
                        true => self.bind_star_to_commonjs(part, module, binding),
                        false => {
                            self.bind_to_installed(part, module, &reach, is_passed_on, binding);
                        }
                    }
                }
                (target, Some(module))
            }
            Resolved::Untyped if bindings.is_empty() => {
                let statement = parsed.range(site.statement);
                if is_top_level {
                    part.export_explicitly();
                } else if !is_export {
                    return part.edits.remove(parsed.text, statement);
                }
                return part.edits.replace(statement, b"export {};");
            }
            Resolved::Untyped => {
                for binding in &mut bindings {
                    binding.imported = Imported::Default;
                    part.untyped.extend((!is_export).then_some(binding.name));
                }
                (self.target_of_untyped(), None)
            }
        };

        let quoted = parsed.slice(site.at.0, site.at.1);
        let mut target_by = |route: Route| match (route, module) {
            (Route::Through(adapter), Some(module)) => {
                self.adapter(adapter, module, quoted, &target)
            }
            _ => target.clone(),
        };
        let route = bindings.first().map_or(Route::Direct, |it| it.route);
        let is_as_written = !matches!(route, Route::TypesIn(_))
            && (bindings.iter().zip(&written))
                .all(|(new, old)| new.route == route && new.imported == old.imported);
        let statements = statements_for(is_export, &bindings);
        if is_as_written || statements.len() > 1 && !is_top_level {
            return part.add(site.at, target_by(route), names_of(&bindings));
        }
        let range = parsed.range(site.statement);
        for (index, (route, group, [before, after])) in statements.into_iter().enumerate() {
            let (target, names) = (target_by(route), names_of(&group));
            if index == 0 {
                part.edits.replace((range.0, site.at.0), before);
                part.edits.replace((site.at.1, range.1), after);
                part.add(site.at, target, names);
            } else {
                part.tail
                    .add_import([&before, quoted, &after], target, names);
            }
        }
        // `export import a = require("a")`
        if !is_export && parsed.modifiers(site.statement).contains(Flags::EXPORT) {
            for it in &written {
                let modifier: &[u8] = if it.is_type_only { b"type " } else { b"" };
                part.add_export(&cat!(modifier, it.name));
            }
        }
    }

    fn bind_to_published(
        &mut self,
        file: FileId,
        module: Sym,
        is_export: bool,
        binding: &mut Binding<'_>,
    ) {
        let format = self.build_for(module).format;
        let is_commonjs = format == ResolutionMode::Require;
        if let Some(adapter) = self.adapter_to_lost_shape(module) {
            binding.route = Route::Through(adapter);
            return;
        }
        let is_namespace = binding.imported == Imported::Namespace
            || binding.imported == Imported::Module && is_export;
        let view = match binding.imported {
            // The bundler leaves out the properties that aren't names.
            _ if is_namespace && is_commonjs && self.checker.is_json(module) => {
                ImportedView::WholeModule
            }
            Imported::Default => self.checker.view_of_default_import(file, module, format),
            Imported::Namespace => self.checker.view_of_namespace_import(file, module, format),
            Imported::Module if is_export => {
                (self.checker).view_of_exported_namespace(file, module, format)
            }
            Imported::Module if !is_commonjs => {
                binding.imported = match self.checker.has_export_assignment(module) {
                    true => Imported::Default,
                    false => Imported::Namespace,
                };
                ImportedView::Unchanged
            }
            Imported::Name(_) | Imported::Module => ImportedView::Unchanged,
        };
        match view {
            ImportedView::Unchanged => {
                if is_commonjs
                    && matches!(binding.imported, Imported::Name(_) | Imported::Namespace)
                    && !self.checker.has_importable_members(module)
                {
                    binding.route = Route::Through(Adapter::Whole);
                }
            }
            ImportedView::WholeModule => binding.route = Route::Through(Adapter::Whole),
            ImportedView::DefaultMember => binding.route = Route::Through(Adapter::DefaultMember),
            ImportedView::AssignedValue => binding.imported = Imported::Default,
        }
    }

    /// `export * as a from "dependency"`
    fn bind_star_to_commonjs(
        &mut self,
        part: &Part<'_, '_, '_>,
        module: Sym,
        binding: &mut Binding<'_>,
    ) {
        if part.format == ResolutionMode::Require {
            match (self.checker).view_of_exported_namespace(part.file, module, part.format) {
                ImportedView::WholeModule => binding.route = Route::Through(Adapter::Whole),
                ImportedView::DefaultMember => {
                    binding.route = Route::Through(Adapter::DefaultMember);
                }
                _ => {}
            }
        } else if (self.checker).is_default_member_at_run_time(part.file, module) {
            binding.imported = Imported::Name(MEMBER);
            binding.route = Route::Through(Adapter::NamespaceOfPackage);
        } else if self.checker.has_export_assignment(module)
            || self.checker.has_default_member(module)
        {
            binding.imported = Imported::Default;
            binding.route = Route::Through(Adapter::Namespace);
        }
    }

    /// `is_passed_on`: it's exported, so that it has to stay a value if it is one.
    fn bind_to_installed(
        &mut self,
        part: &Part<'_, '_, '_>,
        module: Sym,
        reach: &Reach,
        is_passed_on: bool,
        binding: &mut Binding<'_>,
    ) {
        let (file, format) = (part.file, part.format);
        let is_whole = self.checker.is_imported_whole(file, module);
        let stays_value = is_passed_on
            && !binding.is_type_only
            && match binding.imported {
                Imported::Name(name) => self.checker.exports_a_value_as(module, name),
                Imported::Default if !is_whole => {
                    self.checker.exports_a_value_as(module, b"default")
                }
                _ => true,
            };
        if let Some(mode) = reach.other_mode {
            if !stays_value {
                binding.route = Route::TypesIn(mode);
            }
            return;
        }
        if !reach.is_same_commonjs_file {
            // `require()` leads to another file than the `import` that the bundle has, or can't load it.
            if binding.imported == Imported::Module
                && format == ResolutionMode::Import
                && !is_passed_on
                && !self.checker.has_export_assignment(module)
            {
                binding.imported = Imported::Namespace;
            }
            return;
        }
        if format == ResolutionMode::Require {
            let view = match binding.imported {
                Imported::Default => self.checker.view_of_default_import(file, module, format),
                Imported::Namespace => self.checker.view_of_namespace_import(file, module, format),
                _ => ImportedView::Unchanged,
            };
            match view {
                ImportedView::WholeModule => binding.route = Route::Through(Adapter::Whole),
                ImportedView::DefaultMember => {
                    binding.route = Route::Through(Adapter::DefaultMember);
                }
                _ => {}
            }
        } else if self.checker.is_default_member_at_run_time(file, module) {
            let adapter = match binding.imported {
                Imported::Default => Adapter::DefaultOfPackage,
                Imported::Namespace => Adapter::NamespaceOfPackage,
                Imported::Name(_) | Imported::Module => return,
            };
            (binding.imported, binding.route) = (Imported::Name(MEMBER), Route::Through(adapter));
        } else if binding.imported == Imported::Default
            && !stays_value
            && !self.checker.is_required_whole(module)
            && !self.checker.is_default_member_itself(module)
        {
            (binding.imported, binding.route) = match is_whole {
                true => (Imported::Default, Route::Through(Adapter::Whole)),
                false => (
                    Imported::Name(MEMBER),
                    Route::Through(Adapter::DefaultOfPackage),
                ),
            };
        }
    }

    fn rewrite_types(&mut self, part: &mut Part<'_, '_, '_>) {
        let (parsed, hir) = (part.parsed, &part.parsed.hir);
        let mut seen: FxHashSet<u32> = FxHashSet::default();
        for node in hir.types.iter() {
            match node.kind {
                TypeNodeKind::Import { spec, .. } if spec.is_some() && seen.insert(node.pos) => {
                    self.rewrite_import_type(part, node);
                }
                // What is `any` has no members that are types.
                TypeNodeKind::Ref { name, .. } if name.len > 1 => {
                    let first = name.iter().next().map(|it| parsed.name(hir[it].text));
                    if let Some(first) = first.filter(|it| part.untyped.contains(it)) {
                        part.edits.replace((node.pos, node.end), first);
                    }
                }
                _ => {}
            }
        }
    }

    fn rewrite_import_type(&mut self, part: &mut Part<'_, '_, '_>, node: &TypeNode) {
        let (parsed, hir) = (part.parsed, &part.parsed.hir);
        let TypeNodeKind::Import {
            spec,
            name,
            mode,
            attributes,
            ..
        } = node.kind
        else {
            return;
        };
        let Some(at) = parsed.specifier_after(node.pos) else {
            return;
        };
        let arguments_end = match attributes {
            ImportAttributesToken::None => at.1,
            _ => part.end_of_attributes(at.1, node.end).unwrap_or(at.1),
        };
        let rest = parsed.slice(arguments_end, node.end);
        let Some(closing) = strings::index_of_char_usize(rest, b')') else {
            return;
        };
        let closing = arguments_end + closing as u32;
        let with_mode = |mode| cat!(b", { with: ", attributes_for(mode), b" }");
        let (specifier, kind) = (parsed.name(spec), SpecifierKind::ImportType);
        let first = name.iter().next().map(|it| hir[it].text);
        let (target, module) = match self.resolve(parsed, part.file, specifier, kind, mode) {
            Resolved::Untyped => return part.edits.replace((node.pos, node.end), b"any"),
            Resolved::Kept(target) => return part.add(at, target, ImportedNames::All),
            Resolved::Installed(target, module) => {
                let reach = self.reach(part.format, specifier, &target, Some(module));
                if let (Some(other), ResolutionMode::None) = (reach.other_mode, mode) {
                    part.edits.replace((at.1, closing), with_mode(other));
                }
                return part.add(at, target, ImportedNames::All);
            }
            Resolved::Published(target, module) => (target, module),
        };
        let attributes = match part.format == self.build.format {
            true => Vec::new(),
            false => with_mode(self.build.format),
        };
        part.edits.replace((at.1, closing), attributes);
        let target = match module {
            Some(module) if let Some(adapter) = self.adapter_to_lost_shape(module) => {
                self.adapter(adapter, module, parsed.slice(at.0, at.1), &target)
            }
            Some(module)
                if self.build_for(module).format == ResolutionMode::Import
                    && first.is_none_or(|it| it == known::default)
                    && self.checker.has_export_assignment(module) =>
            {
                part.edits.insert(closing + 1, b".default");
                return part.add(at, target, ImportedNames::Some(Vec::new()));
            }
            _ => target,
        };
        let names = first.map(|it| vec![parsed.name(it).to_vec()]);
        part.add(
            at,
            target,
            names.map_or(ImportedNames::All, ImportedNames::Some),
        );
    }

    fn rewrite_references(&mut self, part: &mut Part<'_, '_, '_>, loads: &mut Vec<Target>) {
        let (parsed, file) = (part.parsed, part.file);
        for &(kind, value, pos, _) in parsed.hir.references.iter() {
            let value = parsed.name(value);
            let line = parsed.line_at(pos);
            let Some(target) = self.checker.resolve_declared_reference(file, kind, value) else {
                if kind == ReferenceKind::Path {
                    part.edits.remove(parsed.text, line);
                }
                continue;
            };
            let name = (self.checker.is_installed(target))
                .then(|| self.checker.types_reference_to(self.importer(file), target));
            if let Some(name) = name.flatten() {
                part.edits.remove(parsed.text, line);
                self.packages.push(name);
            } else if kind == ReferenceKind::Types {
                part.edits.remove(parsed.text, line);
                loads.push(self.target_of_file(target));
            } else {
                let at = (pos.saturating_sub(1), pos + value.len() as u32 + 1);
                part.add(
                    at,
                    self.target_of_file(target),
                    ImportedNames::Some(Vec::new()),
                );
                if let Some(import) = part.imports.last_mut() {
                    import.is_reference = true;
                    import.statement = Some(line);
                }
            }
        }
    }
}

fn quoted_types(name: &[u8]) -> Vec<u8> {
    cat!(b"types=\"", name, b"\"")
}

pub(super) fn types_directive(name: &[u8]) -> Vec<u8> {
    cat!(b"/// <reference ", quoted_types(name), b" />")
}

impl Published {
    pub(super) fn append(&mut self, text: Vec<u8>, imports: Vec<Import>) {
        if !text.is_empty() {
            end_line(&mut self.text);
        }
        let offset = self.text.len() as u32;
        self.text.extend(text);
        self.imports
            .extend(imports.into_iter().map(|import| Import {
                start: import.start + offset,
                end: import.end + offset,
                statement: (import.statement).map(|(start, end)| (start + offset, end + offset)),
                ..import
            }));
    }
}

#[derive(Clone, Copy)]
struct Site<'a> {
    statement: StmtId,
    /// The specifier, with its quotes.
    at: (u32, u32),
    specifier: &'a [u8],
    /// It has a `resolution-mode`.
    has_mode: bool,
}

/// And whether the statement exports them.
pub(super) fn bindings_of<'a>(
    parsed: &Parsed<'a, '_>,
    statement: StmtId,
) -> (bool, Vec<Binding<'a>>) {
    let hir = &parsed.hir;
    let binding = |imported: Imported<'a>, name: Atom, is_type_only: bool| Binding {
        imported,
        name: parsed.name(name),
        is_type_only,
        route: Route::Direct,
    };
    let by_name = |name: Atom| match name == known::default {
        true => Imported::Default,
        false => Imported::Name(parsed.name(name)),
    };
    match hir[statement].kind {
        StmtKind::Import(it) => {
            let it = &hir[it];
            let unnamed = [
                (Imported::Default, it.default),
                (Imported::Namespace, it.namespace),
            ];
            let unnamed = (unnamed.into_iter().filter(|it| it.1.is_some()))
                .map(|(imported, name)| binding(imported, name, it.type_only));
            let named = (it.named.iter().map(|named| &hir[named])).map(|named| {
                let is_type_only = it.type_only || named.type_only;
                binding(by_name(named.imported), named.local, is_type_only)
            });
            (false, unnamed.chain(named).collect())
        }
        StmtKind::ImportEquals(it) if matches!(hir[it].target, ImportEqualsTarget::Require(_)) => {
            let is_type_only = hir[it].flags.contains(Flags::TYPE_ONLY);
            let binding = binding(Imported::Module, hir[it].name, is_type_only);
            (false, vec![binding])
        }
        StmtKind::ExportNamed(it) => {
            let items = (hir[it].items.iter().map(|item| &hir[item])).map(|item| {
                let is_type_only = hir[it].type_only || item.type_only;
                binding(by_name(item.local), item.exported, is_type_only)
            });
            (true, items.collect())
        }
        StmtKind::ExportStar {
            alias, type_only, ..
        } => (true, vec![binding(Imported::Module, alias, type_only)]),
        _ => (false, Vec::new()),
    }
}

fn names_of(bindings: &[Binding<'_>]) -> ImportedNames {
    let names = bindings.iter().filter_map(|it| match it.imported {
        Imported::Default => None,
        Imported::Name(name) => Some(Some(name.to_vec())),
        Imported::Namespace | Imported::Module => Some(None),
    });
    (names.collect::<Option<Vec<_>>>()).map_or(ImportedNames::All, ImportedNames::Some)
}

type Statement<'a> = (Route, Vec<Binding<'a>>, [Vec<u8>; 2]);

/// With what comes before the specifier, and what comes after it.
fn statements_for<'a>(is_export: bool, bindings: &[Binding<'a>]) -> Vec<Statement<'a>> {
    let is_alone = |it: &Binding<'_>| matches!(it.imported, Imported::Namespace | Imported::Module);
    let mut groups: Vec<Vec<Binding<'a>>> = Vec::new();
    for &binding in bindings {
        let group = (groups.iter_mut())
            .find(|it| it[0].route == binding.route && !is_alone(&it[0]) && !is_alone(&binding));
        match group {
            Some(group) => group.push(binding),
            None => groups.push(vec![binding]),
        }
    }
    let statements = groups.into_iter().map(|group| {
        let first = group[0];
        let (is_type_only, attributes) = match first.route {
            Route::TypesIn(mode) => (true, cat!(b" with ", attributes_for(mode))),
            _ => (group.iter().all(|it| it.is_type_only), Vec::new()),
        };
        let keyword: &[u8] = match (is_export, is_type_only) {
            (true, true) => b"export type ",
            (true, false) => b"export ",
            (false, true) => b"import type ",
            (false, false) => b"import ",
        };
        let clause = match first.imported {
            Imported::Module if !is_export && attributes.is_empty() => {
                let before = cat!(keyword, first.name, b" = require(");
                return (first.route, group, [before, b");".to_vec()]);
            }
            Imported::Namespace | Imported::Module => export_specifier(b"*", first.name),
            Imported::Default if !is_export && group.len() == 1 => first.name.to_vec(),
            _ => {
                let items = group.iter().map(|it| {
                    let imported = match it.imported {
                        Imported::Name(name) => name,
                        _ => b"default",
                    };
                    let modifier: &[u8] = match it.is_type_only && !is_type_only {
                        true => b"type ",
                        false => b"",
                    };
                    cat!(modifier, import_specifier(imported, it.name))
                });
                braced(&items.collect::<Vec<_>>())
            }
        };
        let around = [cat!(keyword, clause, b" from "), cat!(attributes, b";")];
        (first.route, group, around)
    });
    statements.collect()
}
