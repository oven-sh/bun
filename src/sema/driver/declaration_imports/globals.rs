//! What a declaration file gets without an import, and the files that aren't modules.

use super::edits::{
    Edits, FreshNames, Parsed, braced, cat, end_line, export_specifier, start_of_directives,
    with_parsed,
};
use super::exports::type_alias;
use super::generated::{suffixed, without_extension};
use super::imports::{Binding, FileForm, bindings_of, specifier_of_file};
use super::{
    Global, GlobalName, GlobalStatement, ImportedNames, NamedGlobal, Place, Published, Publisher,
    Target, module_of, native,
};
use bun_core::strings;
use bun_sema::check::{
    Addition, DeclaredGlobal, DeclaredImport, ExportedName, javascript_typed_by,
};
use bun_sema::hir::{
    ExprKind, Flags, ImportEqualsTarget, ModuleId, ModuleName, ResolutionMode, SpecifierKind,
    StmtId, StmtKind, TypeNodeId, TypeNodeKind,
};
use bun_sema::program::FileId;
use std::collections::{BTreeMap, BTreeSet};

const CODE_OF: &[u8] = b"*code:";

impl Target {
    /// The file of the project that has to be checked for it.
    pub fn source(&self) -> Option<&[u8]> {
        match self {
            Target::Source(path) => Some(path),
            Target::Generated(id) => id.strip_prefix(CODE_OF),
            Target::Package(_) | Target::Unresolved => None,
        }
    }
}

/// The names in a file, whatever scope they are in.
#[derive(Default)]
pub(super) struct Names {
    /// `a` in `a.b`
    used: BTreeSet<Vec<u8>>,
    /// `b` in `a.b`, in `A["b"]` and in `A<"b">`
    members: BTreeSet<Vec<u8>>,
    /// `b` in `import { b }`
    imported: BTreeSet<Vec<u8>>,
    /// `type A = "b"`, which can be for `B[A]`
    literals: BTreeSet<Vec<u8>>,
    /// `a` in `export { a }` and in `import b = a.b`
    aliased: BTreeSet<Vec<u8>>,
    /// By the top level of a module.
    declared: BTreeMap<Vec<u8>, Meanings>,
}

impl Names {
    pub(super) fn add(&mut self, parsed: &Parsed<'_, '_>, form: FileForm) {
        let hir = &parsed.hir;
        let text = |it| parsed.name(it).to_vec();
        let qualifiers = hir.types.iter().filter_map(|it| match it.kind {
            TypeNodeKind::Import { name, .. } => name.iter().next().map(|it| hir[it].pos()),
            _ => None,
        });
        let qualifiers: BTreeSet<u32> = qualifiers.collect();
        for name in hir.names.iter() {
            match name.is_qualified() || qualifiers.contains(&name.pos()) {
                true => self.members.insert(text(name.text)),
                false => self.used.insert(text(name.text)),
            };
        }
        for expression in hir.exprs.iter() {
            match expression.kind {
                ExprKind::Ident(name) => self.used.insert(text(name)),
                ExprKind::Dot { name, .. } => self.members.insert(text(name)),
                _ => false,
            };
        }
        let mut keys: Vec<TypeNodeId> = Vec::new();
        for node in hir.types.iter() {
            match node.kind {
                TypeNodeKind::StringLit(name) => _ = self.literals.insert(text(name)),
                TypeNodeKind::IndexedAccess { index, .. } => keys.push(index),
                TypeNodeKind::Ref { args, .. } | TypeNodeKind::Import { args, .. } => {
                    keys.extend(hir.ids(args));
                }
                _ => {}
            }
        }
        while let Some(key) = keys.pop() {
            match hir[key].kind {
                TypeNodeKind::StringLit(name) => _ = self.members.insert(text(name)),
                TypeNodeKind::Union(it) => keys.extend(hir.ids(it)),
                _ => {}
            }
        }
        (self.imported).extend(hir.import_specs.iter().map(|it| text(it.imported)));
        for export in hir.exports.iter() {
            for item in export.items.iter().map(|it| &hir[it]) {
                if export.has_module_specifier {
                    self.imported.insert(text(item.local));
                    continue;
                }
                self.used.insert(text(item.local));
                if !export.type_only && !item.type_only {
                    self.aliased.insert(text(item.local));
                }
            }
        }
        for statement in hir.stmts.iter() {
            let aliased = match statement.kind {
                StmtKind::ExportDefault(it) | StmtKind::ExportAssign(it) => parsed.expression(it),
                StmtKind::ImportEquals(it) => match hir[it].target {
                    ImportEqualsTarget::Entity(name) => {
                        (name.iter().next()).map_or(&b""[..], |it| parsed.name(hir[it].text))
                    }
                    ImportEqualsTarget::Require(_) => continue,
                },
                _ => continue,
            };
            let first = strings::split(aliased, b".").next().unwrap_or_default();
            self.aliased.insert(first.trim_ascii().to_vec());
        }
        for statement in parsed.top_level().filter(|_| form != FileForm::Script) {
            for name in parsed.names_bound_by(statement) {
                let declared = self.declared.entry(name.to_vec()).or_default();
                let added = meanings_of(parsed, statement);
                *declared = [0, 1, 2].map(|it| declared[it] || added[it]);
            }
        }
    }

    pub(super) fn is_used(&self, name: &[u8]) -> bool {
        self.used.contains(name)
    }

    fn may_mean(&self, addition: &Addition<'_>) -> bool {
        let is_export = |name| self.members.contains(name) || self.imported.contains(name);
        match addition.interface {
            Some(interface) => {
                self.members.contains(addition.name)
                    && (self.is_used(interface) || is_export(interface))
            }
            None => is_export(addition.name),
        }
    }

    pub(super) fn is_aliased(&self, name: &[u8]) -> bool {
        self.aliased.contains(name)
    }
}

/// As in `Checker::meanings_of_global`.
type Meanings = [bool; 3];

pub(super) fn meanings_of(parsed: &Parsed<'_, '_>, statement: StmtId) -> Meanings {
    match parsed.hir[statement].kind {
        StmtKind::Var(_) | StmtKind::Fn(_) => [true, false, false],
        StmtKind::Class(_) => [true, true, false],
        StmtKind::Interface(_) | StmtKind::TypeAlias(_) => [false, true, false],
        StmtKind::Module(_) => [!parsed.only_declares_types(statement), false, true],
        _ => [true; 3],
    }
}

fn is_ambient_module(parsed: &Parsed<'_, '_>, statement: StmtId) -> bool {
    matches!(parsed.hir[statement].kind, StmtKind::Module(it)
        if matches!(parsed.hir[it].name, ModuleName::String(_)))
}

impl Publisher<'_, '_, '_, '_> {
    pub(super) fn find_globals(
        &mut self,
        file: FileId,
        names: &Names,
        form: FileForm,
        published: &mut Published,
    ) {
        let importer = self.importer(file);
        let maybe_members = || names.members.iter().chain(&names.literals);
        let of_global_this = maybe_members().filter(|_| names.used.contains(&b"globalThis"[..]));
        let used = names.used.iter().map(|it| (it, false));
        let mut loaded: Vec<FileId> = Vec::new();
        let mut packages: BTreeSet<Vec<u8>> = BTreeSet::new();
        for (name, is_member) in used.chain(of_global_this.map(|it| (it, true))) {
            let global = self.checker.meanings_of_global(name);
            let own = names.declared.get(name).copied().unwrap_or_default();
            let meanings = global.iter().filter(|&&it| it).count();
            let hidden = (global.iter().zip(own)).filter(|it| *it.0 && it.1).count();
            if meanings == 0 || hidden == meanings && !is_member {
                continue;
            }
            let import: Option<&'static [u8]> = match names.is_aliased(name) {
                _ if is_member || hidden > 0 || form == FileForm::Script => None,
                true => Some(b"import "),
                false => Some(b"import type "),
            };
            match self.checker.declared_global(importer, name) {
                None => {}
                Some(DeclaredGlobal::Files(mut files)) => {
                    if files.iter().any(|&it| self.applies_to(it, file)) {
                        files.retain(|&it| self.applies_to(it, file));
                    }
                    loaded.extend(files);
                }
                Some(DeclaredGlobal::Package(name)) => _ = packages.insert(name),
                Some(DeclaredGlobal::Module(_) | DeclaredGlobal::OfScript(_))
                    if import.is_none() => {}
                Some(declared) => {
                    let name = GlobalName {
                        project: self.checker.config_path().to_vec(),
                        text: name.clone(),
                    };
                    self.add_global(&name, declared);
                    published.globals.push(NamedGlobal { name, import });
                }
            }
        }
        let members = maybe_members().chain(&names.imported);
        let members: Vec<&[u8]> = members.map(Vec::as_slice).collect();
        let is_in_outdir = |it: FileId| (self.build.is_in_outdir)(self.checker.file_path(it));
        let is_needed = |it: &Addition<'_>| {
            names.may_mean(it)
                && (it.declared_in.as_ref())
                    .is_some_and(|it| !it.iter().any(|&it| self.applies_to(it, file)))
        };
        for it in self.checker.additions_of(&members) {
            let is_to_output = it.is_to_file && is_in_outdir(it.file) && !is_in_outdir(file);
            if !is_to_output && (self.applies_to(it.file, file) || is_needed(&it)) {
                loaded.push(it.file);
            }
        }
        loaded.sort_unstable();
        loaded.dedup();
        for file in loaded {
            published.loads.push(self.target_of_file(file));
        }
        published.packages.extend(packages);
    }

    /// True if what `file` adds to globals and to modules is there for whoever loads `other`. A plugin can be opt-in.
    pub(super) fn applies_to(&self, file: FileId, other: FileId) -> bool {
        (self.checker.is_loaded_with(file, other)).unwrap_or_else(|| {
            let javascript = javascript_typed_by(self.checker.file_path(file));
            !self.checker.has_code(file)
                && !(javascript.iter()).any(|it| bun_sys::exists(&native(it)))
        })
    }

    fn add_global(&mut self, global: &GlobalName, declared: DeclaredGlobal) {
        let name = &global.text[..];
        let id = cat!(b"*global:", name, b":", global.project);
        if !self.has_to_generate(&id, || Place::Root(Vec::new())) {
            return;
        }
        let statements = match declared {
            DeclaredGlobal::Statements(statements) => (statements.into_iter())
                .map(|(file, start, text)| GlobalStatement {
                    source: Some((self.target_of_file(file), start)),
                    published: self.rewrite_part_of_globals(name, file, text),
                })
                .collect(),
            DeclaredGlobal::Module(file) => {
                let text = cat!(
                    b"import ",
                    name,
                    b" = require(",
                    specifier_of_file(file),
                    b");\n"
                );
                vec![GlobalStatement {
                    source: None,
                    published: self.rewrite_part_of_globals(name, file, text),
                }]
            }
            DeclaredGlobal::OfScript(file) => {
                let mut published = Published::default();
                let before = cat!(b"import { ", name, b" } from ");
                let names = ImportedNames::All;
                published.add_import([&before, b"\"\"", b";"], self.code_of(file), names);
                vec![GlobalStatement {
                    source: None,
                    published,
                }]
            }
            DeclaredGlobal::Files(_) | DeclaredGlobal::Package(_) => return,
        };
        self.globals.push(Global {
            name: global.clone(),
            statements,
        });
    }

    fn rewrite_part_of_globals(&mut self, name: &[u8], file: FileId, text: Vec<u8>) -> Published {
        let mut published = self.rewrite_imports(vec![(file, text)], Vec::new(), FileForm::Module);
        published.globals.retain(|it| it.name.text != name);
        published
    }

    fn code_of(&self, script: FileId) -> Target {
        Target::Generated(cat!(CODE_OF, native(self.checker.source_path(script))))
    }

    /// The globals among `names` that only a module can have after the build.
    fn have_to_be_imported(&self, file: FileId, names: &Names) -> Vec<Vec<u8>> {
        let is_meant = |name: &&Vec<u8>| {
            matches!(
                self.checker.declared_global(self.importer(file), name),
                Some(DeclaredGlobal::Module(_) | DeclaredGlobal::OfScript(_))
            )
        };
        names.used.iter().filter(is_meant).cloned().collect()
    }

    pub(super) fn publish_script(
        &mut self,
        file: FileId,
        text: &[u8],
        is_entry_point: bool,
    ) -> Published {
        let of_code = self.checker.names_of_script_code(file);
        let text = self.unnest_imports(file, text);
        let is_commonjs = self.is_commonjs();
        let split = with_parsed(&text.text, |it| Split::new(it, &of_code, is_commonjs));
        let mut names = Names::default();
        with_parsed(&split.module, |it| names.add(it, FileForm::Module));
        if !(is_entry_point && self.checker.do_scripts_become_modules())
            && of_code.is_empty()
            && self.have_to_be_imported(file, &names).is_empty()
        {
            return self.finish_script(file, text);
        }

        let path = native(self.checker.source_path(file));
        let place = Place::Like(without_extension(&path));
        let mut module =
            self.rewrite_imports(vec![(file, split.module)], Vec::new(), FileForm::Module);
        module.declares_globals = true;
        if !split.code.is_empty() {
            let code = self.rewrite_imports(vec![(file, split.code)], Vec::new(), FileForm::Module);
            let place = suffixed(Some(&place), b".code");
            self.add_generated(cat!(CODE_OF, path), place, code, None);
        }
        if !split.ambient_modules.is_empty() {
            let blocks = Unnested {
                text: split.ambient_modules,
                helpers: text.helpers,
            };
            let blocks = self.finish_script(file, blocks);
            let place = suffixed(Some(&place), b".ambient");
            let blocks = self.add_generated(cat!(b"*blocks:", path), place, blocks, Some(file));
            module.loads.push(blocks);
        }
        module
    }

    pub(super) fn finish_script(&mut self, file: FileId, script: Unnested) -> Published {
        let parts = vec![(file, script.text)];
        let mut published = self.rewrite_imports(parts, Vec::new(), FileForm::Script);
        published.loads.extend(script.helpers);
        published
    }

    /// A statement in `declare module "a" { .. }` can't have a relative specifier (TS2439). A module imports the names
    /// for it, and hands them over in a namespace.
    pub(super) fn unnest_imports(&mut self, file: FileId, text: &[u8]) -> Unnested {
        let mut helpers = Vec::new();
        let text = with_parsed(text, |parsed| {
            let mut edits = Edits::default();
            let blocks = parsed
                .top_level()
                .filter(|&it| is_ambient_module(parsed, it));
            for block in blocks {
                if let StmtKind::Module(block) = parsed.hir[block].kind {
                    helpers.extend(self.unnest_imports_of_block(file, parsed, block, &mut edits));
                }
            }
            edits.apply(parsed.text).0
        });
        Unnested { text, helpers }
    }

    fn unnest_imports_of_block(
        &mut self,
        file: FileId,
        parsed: &Parsed<'_, '_>,
        block: ModuleId,
        edits: &mut Edits,
    ) -> Option<Target> {
        let hir = &parsed.hir;
        let (start, end) = parsed.range(hir[block].stmt);
        let id = cat!(
            b"*imports:",
            native(self.checker.file_path(file)),
            b":",
            parsed.slice(start, end)
        );
        let namespace = cat!(b"_", self.unique_name(parsed.slice(start, end)));
        let mut helper = Helper::default();
        let alias = |local: &[u8]| cat!(b"import ", local, b" = ", namespace, b".", local, b";");
        for statement in hir.ids(hir[block].body) {
            let (spec, kind) = match hir[statement].kind {
                StmtKind::Import(it) => (hir[it].spec, SpecifierKind::Import),
                StmtKind::ImportEquals(it) => (hir[it].target.spec(), SpecifierKind::Require),
                StmtKind::ExportNamed(it) => (hir[it].spec, SpecifierKind::Import),
                StmtKind::ExportStar { spec, .. } => (spec, SpecifierKind::Import),
                _ => continue,
            };
            if spec.is_none() {
                continue;
            }
            let declared =
                self.resolve_as_declared(file, parsed.name(spec), kind, ResolutionMode::None);
            let stays = match declared {
                DeclaredImport::Package { .. } => true,
                DeclaredImport::Ambient(_, name) => parsed.declares_ambient_module(name),
                _ => false,
            };
            if stays {
                continue;
            }
            let exported = self.names_to_hand_over(file, &declared);
            let (is_export, mut bindings) = bindings_of(parsed, statement);
            if let StmtKind::ExportStar {
                alias, type_only, ..
            } = hir[statement].kind
                && alias.is_none()
            {
                let names = exported.iter().filter(|it| it.name != b"default");
                bindings = (names.map(|it| Binding::named(&it.name, type_only))).collect();
            }
            let (from, to) = parsed.specifier_after(hir[statement].start)?;
            let specifier = parsed.slice(from, to);
            let modifier: &[u8] = match parsed.modifiers(statement).contains(Flags::EXPORT) {
                true if !is_export => b"export ",
                _ => b"",
            };
            let (mut lines, mut exports) = (Vec::new(), Vec::new());
            helper.text.extend(cat!(b"import ", specifier, b";\n"));
            for binding in &bindings {
                let local = match is_export {
                    true => helper.fresh.like(parsed, binding.name),
                    false => binding.name.to_vec(),
                };
                helper.import(parsed, binding, &local, specifier, &exported);
                lines.push(cat!(modifier, alias(&local)));
                let modifier: &[u8] = if binding.is_type_only { b"type " } else { b"" };
                exports.push(cat!(modifier, export_specifier(&local, binding.name)));
            }
            lines.extend(is_export.then(|| cat!(b"export ", braced(&exports), b";")));
            edits.replace(parsed.range(statement), lines.join(&b"\n    "[..]));
        }

        let mut names = Names::default();
        with_parsed(parsed.slice(start, end), |it| {
            names.add(it, FileForm::Script)
        });
        let bound: Vec<&[u8]> = (hir.ids(hir[block].body))
            .flat_map(|it| parsed.names_bound_by(it))
            .collect();
        let after_brace = hir.ids(hir[block].body).next().map(|it| hir[it].loc.pos);
        for name in self.have_to_be_imported(file, &names) {
            if let Some(at) = after_brace.filter(|_| !bound.contains(&&name[..])) {
                helper.hand_over(parsed, &name, None);
                edits.insert(at, cat!(b"\n    ", alias(&name)));
            }
        }
        self.add_helper(id, file, &namespace, helper)
    }

    /// `is_type_only` is also true for what only becomes a type in the file that is written.
    pub(super) fn names_to_hand_over(
        &mut self,
        file: FileId,
        declared: &DeclaredImport<'_>,
    ) -> Vec<ExportedName> {
        let Some(module) = module_of(self.checker, declared) else {
            return Vec::new();
        };
        let without_value = self.checker.exports_without_value(module);
        let mut names = self.checker.names_exported_to(file, module);
        for it in &mut names {
            it.is_type_only |= without_value.contains(&it.name);
        }
        names
    }

    pub(super) fn add_helper(
        &mut self,
        id: Vec<u8>,
        file: FileId,
        namespace: &[u8],
        mut helper: Helper,
    ) -> Option<Target> {
        if helper.text.is_empty() && helper.handed_over.is_empty() {
            return None;
        }
        (helper.text).extend(global_namespace(namespace, &helper.handed_over));
        helper.text.extend_from_slice(b"\nexport {};\n");
        let published =
            self.rewrite_imports(vec![(file, helper.text)], Vec::new(), FileForm::Module);
        let place = Place::Like(without_extension(&native(self.checker.source_path(file))));
        let place = suffixed(Some(&place), b".imports");
        Some(self.add_generated(id, place, published, Some(file)))
    }
}

pub(super) struct Unnested {
    pub(super) text: Vec<u8>,
    /// What `text` has to load.
    pub(super) helpers: Vec<Target>,
}

pub(super) fn global_namespace(name: &[u8], specifiers: &[Vec<u8>]) -> Vec<u8> {
    cat!(
        b"declare global {\n    namespace ",
        name,
        b" {\n        export ",
        braced(specifiers),
        b";\n    }\n}"
    )
}

#[derive(Default)]
pub(super) struct Helper {
    text: Vec<u8>,
    handed_over: Vec<Vec<u8>>,
    fresh: FreshNames,
}

impl Helper {
    pub(super) fn import(
        &mut self,
        parsed: &Parsed<'_, '_>,
        binding: &Binding<'_>,
        local: &[u8],
        specifier: &[u8],
        exported: &[ExportedName],
    ) {
        (self.text).extend(binding.import_as(local, false, specifier));
        let found = exported.iter().find(|it| binding.imports(&it.name));
        self.hand_over(parsed, local, found.filter(|it| it.is_type_only));
    }

    /// `import a = b.a` can't name what is exported with `export type` (TS1379).
    fn hand_over(
        &mut self,
        parsed: &Parsed<'_, '_>,
        local: &[u8],
        type_only: Option<&ExportedName>,
    ) {
        let Some(exported) = type_only else {
            return self.handed_over.push(local.to_vec());
        };
        let copy = self.fresh.like(parsed, local);
        if let Some(parameters) = &exported.as_type {
            self.text.extend(type_alias(&copy, local, parameters));
        }
        if exported.has_value || exported.as_type.is_none() {
            (self.text).extend(cat!(b"declare const ", copy, b": typeof ", local, b";\n"));
        }
        self.handed_over.push(export_specifier(&copy, local));
    }
}

/// The parts of a script that is written as a module.
struct Split {
    /// What stays global.
    module: Vec<u8>,
    /// What its code makes, which isn't global in a bundle.
    code: Vec<u8>,
    /// In a module, `declare module "a"` would add to a module that is declared elsewhere.
    ambient_modules: Vec<u8>,
}

impl Split {
    fn new(parsed: &Parsed<'_, '_>, of_code: &[&[u8]], is_commonjs: bool) -> Split {
        let hir = &parsed.hir;
        let directives = hir.references.iter().map(|it| parsed.line_at(it.2).1);
        let header = (directives.max()).unwrap_or_else(|| start_of_directives(parsed.text) as u32);
        let (mut global, mut code, mut ambient_modules) = (Vec::new(), Vec::new(), Vec::new());
        // For `module.exports = value`.
        let value = parsed.top_level().find_map(|it| match hir[it].kind {
            StmtKind::ExportAssign(value) => Some(parsed.expression(value)),
            _ => None,
        });
        let declares_value =
            |it: StmtId| value.is_some_and(|value| parsed.names_bound_by(it).contains(&value));
        let mut exported = Vec::new();
        for statement in parsed.top_level() {
            let (start, end) = parsed.range(statement);
            let comments = parsed.slice(hir[statement].loc.pos.max(header).min(start), start);
            let (comments, text) = (comments.trim_ascii_start(), parsed.slice(start, end));
            if is_ambient_module(parsed, statement) {
                ambient_modules.extend(cat!(comments, text, b"\n"));
            } else if (parsed.names_bound_by(statement).iter()).any(|it| of_code.contains(it)) {
                code.extend(cat!(comments, b"export ", text, b"\n"));
            } else if declares_value(statement) {
                exported.extend(cat!(comments, text, b"\n"));
            } else if !matches!(hir[statement].kind, StmtKind::ExportAssign(_)) {
                let after = parsed.range_of_modifier(statement, Flags::AMBIENT);
                let text = parsed.slice(after.map_or(start, |it| it.1), end);
                let export: &[u8] = match hir[statement].kind {
                    StmtKind::ImportEquals(_) => b"export ",
                    _ => b"",
                };
                global.extend(indented(&cat!(comments, export, text)));
            }
        }
        let mut module = parsed.slice(0, header).to_vec();
        end_line(&mut module);
        if !global.is_empty() {
            module.extend(cat!(b"declare global {\n", global, b"}\n"));
        }
        match value {
            None => module.extend_from_slice(b"export {};\n"),
            Some(value) if is_commonjs => {
                // See TS2497.
                let namespace = cat!(b"declare namespace ", value, b" {}\n");
                match of_code.contains(&value) {
                    true => code.extend(cat!(b"export ", namespace)),
                    false => exported.extend(namespace),
                }
                module.extend(cat!(exported, b"export = ", value, b";\n"));
            }
            Some(value) => module.extend(cat!(exported, b"export default ", value, b";\n")),
        }
        Split {
            module,
            code,
            ambient_modules,
        }
    }
}

fn indented(text: &[u8]) -> Vec<u8> {
    // A line can be a part of a template.
    if strings::contains_char(text, b'`') {
        return cat!(text, b"\n");
    }
    let lines = strings::split(text, b"\n").map(|line| match line.trim_ascii().is_empty() {
        true => cat!(line, b"\n"),
        false => cat!(b"    ", line, b"\n"),
    });
    lines.collect::<Vec<_>>().concat()
}
