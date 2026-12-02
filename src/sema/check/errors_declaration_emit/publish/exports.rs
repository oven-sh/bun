//! What a module exports, and what an import of it gets, for a build that writes every declaration file in one format.

use super::assigned::AssignedInSource;
use super::*;
use crate::bind::required_specifier;
use crate::program::CommonJsImport;
use crate::resolve::is_javascript;

/// A name that a module exports.
pub struct ExportedName {
    pub name: Vec<u8>,
    pub is_value: bool,
    /// `import a = b.name` names all that it means, where `b` is the namespace, the enum or the module that has it.
    pub can_be_aliased: bool,
    /// `export type { name }`
    pub is_type_only: bool,
    /// `typeof name` is a type.
    pub has_value: bool,
    pub as_type: Option<TypeParameters>,
    /// It's a private or protected member, it's `@internal`, or only `declare module "./a"` in another file adds it.
    pub is_out_of_reach: bool,
}

/// `<T extends A>` and `<T>`. Both are empty for a type that has none.
pub struct TypeParameters {
    pub declared: Vec<u8>,
    pub passed: Vec<u8>,
}

/// How a declaration file for `require()` has to say what `module.exports` is.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum ModuleExports {
    /// An object that has what the file exports.
    Namespace,
    /// `export =`
    Assigned,
    /// `module.exports =` in a file that isn't CommonJS to TypeScript. It's emitted with `export =` beside its exports.
    AssignedInSource,
    /// The JavaScript assigns to `module.exports` what the file calls its default export.
    DefaultExport,
    /// `exports.default = a` without `__esModule`, which is a property like any other.
    NamespaceWithDefaultProperty,
}

/// What an import has to name to mean the same after the build.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum ImportedView {
    Unchanged,
    /// A module whose default export is all of the imported module.
    WholeModule,
    /// A module whose default export is the `default` of what `export =` exports.
    DefaultMember,
    /// `* as a` is what `export =` exports.
    AssignedValue,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum ValueOrigin {
    Project,
    /// `export * from "dependency"`
    Package,
    /// `declare const enum` and `declare const a: unique symbol`, which nothing reads at run time.
    Declared,
    /// It's only a type.
    None,
}

fn published_as_types(missing: Vec<(Vec<u8>, ValueOrigin)>) -> Vec<Vec<u8>> {
    let types = missing.into_iter().filter(|it| it.1 == ValueOrigin::None);
    types.map(|it| it.0).collect()
}

impl<'p, 's> Checker<'p, 's> {
    pub fn module_of_file(&self, file: FileId) -> Option<Sym> {
        let files = self.files();
        (files.module(file).is_module()).then(|| files.file_symbol(file))
    }

    pub fn module_of_json(&self, file: FileId) -> Sym {
        self.files().file_symbol(file)
    }

    pub fn has_export_assignment(&self, module: Sym) -> bool {
        self.files().export(module, known::export_equals).is_some()
    }

    pub fn is_file(&self, module: Sym) -> bool {
        let files = self.files();
        files.module(module.file).is_module() && files.file_symbol(module.file) == module
    }

    pub fn is_json(&self, module: Sym) -> bool {
        self.files().module(module.file).facts.kind == FileKind::Json
    }

    pub fn is_commonjs_javascript(&self, module: Sym) -> bool {
        self.is_file(module)
            && self.hir(module.file).is_js
            && self.files().module(module.file).is_commonjs()
    }

    pub fn module_exports_of(&mut self, module: Sym) -> ModuleExports {
        let files = self.files();
        if self.has_export_assignment(module) {
            return ModuleExports::Assigned;
        }
        match self.assigned_in_source_of(module) {
            Some(AssignedInSource::DefaultExport) => return ModuleExports::DefaultExport,
            Some(AssignedInSource::Value(_)) => return ModuleExports::AssignedInSource,
            None => {}
        }
        if files.export(module, known::default).is_none() {
            return ModuleExports::Namespace;
        }
        if self.has_types_of_data(module) {
            return ModuleExports::DefaultExport;
        }
        let javascript = self.javascript_declared_by(module).unwrap_or(module);
        let value = self.type_of_module_value(javascript);
        if !self.is_commonjs_javascript(javascript)
            || self.is_any(value)
            || self.has_es_module_marker(javascript)
        {
            return ModuleExports::Namespace;
        }
        let is_value = self.exports_a_value_as(module, b"default");
        match self.type_of_default_member(javascript) {
            Some(member) if !self.is_identical(member, value) => match is_value {
                true => ModuleExports::NamespaceWithDefaultProperty,
                false => ModuleExports::Namespace,
            },
            _ if self.has_export_assignment(javascript)
                || is_value && javascript != module && self.named_values(module).is_empty() =>
            {
                ModuleExports::DefaultExport
            }
            _ => ModuleExports::Namespace,
        }
    }

    /// With what `export *` adds.
    fn named_values(&mut self, module: Sym) -> Vec<(Atom, Sym)> {
        let mut values = self.files().exports_of_module(module).to_vec();
        values.retain(|&(name, symbol)| {
            name != known::default
                && self.is_written_name(name)
                && !self.files().is_type_only_star_export(module, name)
                && self.get_symbol_flags_ex(symbol).intersects(SymFlags::VALUE)
        });
        values
    }

    /// True if the project imports what `module` exports, and `require()` of the package gets a value that has it.
    pub fn adds_exports_to_assigned_value(&mut self, module: Sym) -> bool {
        self.assigned_in_source_of(module).is_some() && !self.is_commonjs_to_bundler(module.file)
    }

    fn assigned_in_source_of(&mut self, module: Sym) -> Option<AssignedInSource> {
        if !self.is_file(module) {
            return None;
        }
        let Some(javascript) = self.javascript_declared_by(module) else {
            return self.assigned_in_source(module.file);
        };
        let assigned = self.assigned_in_source(javascript.file);
        assigned.filter(|it| {
            matches!(it, AssignedInSource::DefaultExport)
                && self.files().export(module, known::default).is_some()
        })
    }

    fn has_types_of_data(&self, module: Sym) -> bool {
        let path = self.file_path(module.file);
        let mut named = self.files().options.build_files.hand_written_types.iter();
        self.is_file(module) && named.any(|it| it.0 == path && !is_javascript(&it.1))
    }

    /// True if `module` has `export =` for what the JavaScript beside it exports with `export default`.
    pub fn assigns_a_default_export(&mut self, module: Sym) -> bool {
        self.has_export_assignment(module)
            && self.javascript_declared_by(module).is_some_and(|it| {
                self.files().export(it, known::default).is_some()
                    && self.has_only_known_exports(it, &mut Vec::new())
                    && self.assigned_in_source(it.file).is_none()
            })
    }

    /// False if it only shows at run time whether `module.exports.default` exists.
    pub fn is_default_member_assigned(&mut self, module: Sym) -> bool {
        let javascript = self.javascript_declared_by(module).unwrap_or(module);
        let value = self.type_of_module_value(javascript);
        !self.is_any(value) && self.type_of_default_member(javascript).is_some()
    }

    /// True if the JavaScript that `module` describes has `exports.default` and `__esModule`, whatever `module` says.
    pub fn describes_a_compiled_default_export(&mut self, module: Sym) -> bool {
        self.javascript_declared_by(module).is_some_and(|it| {
            self.is_commonjs_javascript(it)
                && self.has_es_module_marker(it)
                && self.type_of_default_member(it).is_some()
        })
    }

    /// `a.js`, if `module` is `a.d.ts` and the program has both.
    fn javascript_declared_by(&self, module: Sym) -> Option<Sym> {
        let files = self.files();
        let path = files.module(module.file).file_name();
        if !self.is_file(module) || files.module(module.file).facts.kind != FileKind::Declaration {
            return None;
        }
        let mut named = files.options.build_files.hand_written_types.iter();
        if let Some((_, javascript)) = named.find(|it| it.0 == path) {
            return self.module_of_file(files.by_path.get(javascript)?);
        }
        (javascript_typed_by(path).iter())
            .find_map(|it| self.module_of_file(files.by_path.get(it)?))
    }

    fn type_of_module_value(&mut self, module: Sym) -> TypeId {
        let value = self.resolve_external_module_symbol(module);
        self.type_of_alias_target(value)
    }

    /// The type of `module.exports.name`.
    fn type_of_member(&mut self, module: Sym, name: Atom) -> Option<TypeId> {
        let mut adding = self.modules_that_add_members(module).into_iter();
        if let Some(own) = adding.find_map(|it| self.files().export(it, name)) {
            return Some(self.type_of_symbol(own));
        }
        let (_, property, mapper) = self.resolve_export_by_name(module, name)?;
        Some(self.type_of_prop(property, mapper))
    }

    /// `module`, and the files whose `exports.b = ..` it has after `module.exports = require("./a")`.
    fn modules_that_add_members(&self, module: Sym) -> Vec<Sym> {
        let mut modules = vec![module];
        while let Some(next) = modules.last().and_then(|&it| self.module_passed_on(it))
            && self.is_commonjs_javascript(next)
            && self.has_export_assignment(next)
            && !self.is_installed(next.file)
            && !modules.contains(&next)
        {
            modules.push(next);
        }
        modules
    }

    /// `./a` in `module.exports = require("./a")`. The type of the call lacks what `exports.b = ..` adds in `./a`.
    pub(in super::super) fn required_module_that_adds_members(
        &self,
        file: FileId,
        value: ExprId,
    ) -> Option<Sym> {
        let files = self.files();
        if files.options.build_files.entry_points.is_empty() {
            return None;
        }
        let specifier = required_specifier(self.hir(file), value)?;
        let required =
            files.module_of_specifier_as(file, specifier, files.mode_of_require(file))?;
        let modules = self.modules_that_add_members(self.module_of_file(file)?);
        let adds_members =
            |&it: &Sym| (files.each_export(it)).any(|(name, _)| name != known::export_equals);
        (modules.get(1) == Some(&required) && modules[1..].iter().any(adds_members))
            .then_some(required)
    }

    fn module_passed_on(&self, module: Sym) -> Option<Sym> {
        let files = self.files();
        let assigned = files.export(module, known::export_equals)?;
        let named = Some(assigned).filter(|&it| files.flags(it).contains(SymFlags::ALIAS));
        let value = named.and_then(|it| files.alias_target(it));
        let &(file, decl) = files.decls_of(value.unwrap_or(assigned)).first()?;
        let hir = self.hir(file);
        let specifier = match decl {
            Decl::ModuleExports(mut value) => {
                while let ExprKind::Assign { value: inner, .. } = hir[value].kind {
                    value = inner;
                }
                required_specifier(hir, value)?
            }
            Decl::Require(name) => match self.bound(file).pat_parent[name.idx()] {
                PatParent::Var(it) => required_specifier(hir, hir[it].init)?,
                _ => return None,
            },
            Decl::ImportEquals(it) if matches!(hir[it].target, ImportEqualsTarget::Require(_)) => {
                hir[it].target.spec()
            }
            _ => return None,
        };
        files.module_of_specifier_as(file, specifier, files.mode_of_require(file))
    }

    fn type_of_default_member(&mut self, module: Sym) -> Option<TypeId> {
        self.type_of_member(module, known::default)
    }

    pub fn has_es_module_marker(&mut self, module: Sym) -> bool {
        let marker = self.atoms().lookup(b"__esModule");
        marker.is_some_and(|name| self.type_of_member(module, name).is_some())
            || self.files().export(module, known::default).is_some()
                && self.adds_exports_to_assigned_value(module)
    }

    /// `module.exports.default = module.exports`
    pub fn is_default_member_itself(&mut self, module: Sym) -> bool {
        if let Some(assigned) = self.assigned_in_source_of(module) {
            return matches!(assigned, AssignedInSource::DefaultExport);
        }
        let module = match self.has_export_assignment(module) {
            true => module,
            false => self.javascript_declared_by(module).unwrap_or(module),
        };
        if !self.has_export_assignment(module) {
            return false;
        }
        let value = self.type_of_module_value(module);
        (self.type_of_default_member(module)).is_some_and(|it| self.is_identical(it, value))
    }

    /// True if TypeScript before 7.0 lets `import { a }` name a part of what `export =` exports (TS2497).
    pub fn has_importable_members(&mut self, module: Sym) -> bool {
        let value = self.resolve_external_module_symbol(module).symbol();
        let allowed = SymFlags::MODULE | SymFlags::VARIABLE;
        // What has no name in JavaScript is emitted as a variable, or as a function with a namespace.
        value.is_none_or(|it| {
            let flags = self.files().flags(it);
            flags.intersects(allowed) || !flags.intersects(SymFlags::CLASS | SymFlags::ENUM)
        })
    }

    /// True if `import a from` in `file` gets the whole module, which only a CommonJS file gives.
    pub fn is_imported_whole(&mut self, file: FileId, module: Sym) -> bool {
        let files = self.files();
        let default = files.export(module, known::default);
        // The bundler goes by the syntax of a source, and not by the `type` of its package.
        if self.is_file(module)
            && files.module(module.file).facts.kind != FileKind::Declaration
            && default.is_some_and(|it| files.has_syntactic_default(it))
        {
            return false;
        }
        // `const { default: a } = require("m")`
        if self.hir(file).is_js && files.module(file).is_commonjs() {
            return self.type_of_default_member(module).is_none();
        }
        self.can_have_synthetic_default(file, module)
    }

    /// `Some` if the default has types in `file`, which are those of `exports.default`: whether that has a `default` too.
    pub fn imports_default_member(
        &mut self,
        file: FileId,
        import: &CommonJsImport,
    ) -> Option<bool> {
        let files = self.files();
        let (mode, syntax) = match import.is_dynamic {
            true => (
                files.mode_of_import_call(file),
                files.emit_syntax_of_import_call(file),
            ),
            false => (
                files.mode_of_import(file, ResolutionMode::None),
                files.emit_syntax_of_import(file),
            ),
        };
        let specifier = self.atoms().lookup(&import.specifier)?;
        let module = files.module_of_specifier_as(file, specifier, mode)?;
        let member = self.type_of_default_member(module)?;
        let inner = self.get_property_of_type(member, known::default);
        (!self.can_have_synthetic_default((file, syntax), module))
            .then(|| inner.is_some_and(|it| !it.0.flags.contains(PropFlags::OPTIONAL)))
    }

    /// `A.default.B` for the type `A.B` in a comment, where the default import `A` is all of a CommonJS module.
    pub(in crate::check) fn name_through_default_member(
        &self,
        file: FileId,
        scope: ScopeId,
        name: Span<NameId>,
    ) -> Option<Vec<Atom>> {
        let (files, hir) = (self.files(), self.hir(file));
        if files.options.build_files.commonjs_imports.is_empty() {
            return None;
        }
        let names: Vec<Atom> = hir.texts(name).collect();
        let (&first, rest) = names.split_first()?;
        let alias = files.resolve_entity(file, scope, &[first], SymFlags::NAMESPACE)?;
        let import = (files.decls_of(alias).iter()).find_map(|&(of, decl)| match decl {
            _ if of != file => None,
            Decl::ImportDefault(it) => Some(it),
            Decl::ImportSpec(it) if hir[it].imported == known::default => Some(hir[it].import),
            _ => None,
        })?;
        let mode = files.mode_of_import(file, hir[import].mode);
        let module = files.module_of_specifier_as(file, hir[import].spec, mode)?;
        let longer = [&[first, known::default], rest].concat();
        let is_type =
            |it: &[Atom]| (files.resolve_entity(file, scope, it, SymFlags::TYPE)).is_some();
        (files.is_imported_as_in_node(file, module.file) && !is_type(&names) && is_type(&longer))
            .then_some(longer)
    }

    /// True if the code that `file` is, or describes, gets `exports.default` as the default of `module` in Node.js too.
    pub fn is_default_member_at_run_time(&mut self, file: FileId, module: Sym) -> bool {
        let code = (self.module_of_file(file)).and_then(|it| self.javascript_declared_by(it));
        let code = code.map_or(file, |it| it.file);
        self.files().is_commonjs_import(code, module.file)
            && self.has_default_member(module)
            && !self.can_have_synthetic_default(code, module)
    }

    /// The same for an importer that isn't an ECMAScript module to Node.js, or that doesn't ask what it is to Node.js.
    pub fn is_required_whole(&mut self, module: Sym) -> bool {
        self.can_have_synthetic_default(ResolutionMode::Require, module)
    }

    pub fn exports_a_value_as(&mut self, module: Sym, name: &[u8]) -> bool {
        let Some(name) = self.atoms().lookup(name) else {
            return false;
        };
        let symbol = self.export_of_symbol(module, name);
        symbol.is_some_and(|it| self.get_symbol_flags_ex(it).intersects(SymFlags::VALUE))
            || self.has_export_assignment(module) && self.type_of_member(module, name).is_some()
    }

    /// `is_imported_whole` for the files that the build writes.
    fn is_published_whole(&mut self, module: Sym, format: ResolutionMode) -> bool {
        let exports = self.module_exports_of(module);
        if format == ResolutionMode::Import {
            return matches!(
                exports,
                ModuleExports::Assigned | ModuleExports::AssignedInSource
            );
        }
        if self.has_es_module_marker(module) {
            return false;
        }
        match exports {
            ModuleExports::Namespace => self.files().export(module, known::default).is_none(),
            ModuleExports::Assigned if !self.is_commonjs_javascript(module) => {
                self.is_required_whole(module)
            }
            _ => true,
        }
    }

    /// For `import a from` in `file`, where `module` and `file` are published in `format`.
    pub fn view_of_default_import(
        &mut self,
        file: FileId,
        module: Sym,
        format: ResolutionMode,
    ) -> ImportedView {
        if self.is_default_member_itself(module)
            || self.module_exports_of(module) == ModuleExports::DefaultExport
        {
            return ImportedView::Unchanged;
        }
        let imported = self.is_imported_whole(file, module);
        match (imported, self.is_published_whole(module, format)) {
            (true, false) => ImportedView::WholeModule,
            (false, true) if self.type_of_default_member(module).is_some() => {
                ImportedView::DefaultMember
            }
            _ => ImportedView::Unchanged,
        }
    }

    /// For `import * as a from`. See `type_of_namespace_import`.
    pub fn view_of_namespace_import(
        &mut self,
        file: FileId,
        module: Sym,
        format: ResolutionMode,
    ) -> ImportedView {
        let files = self.files();
        let value = self.type_of_module_value(module);
        let is_always_copied = !self.signatures(value, false).is_empty()
            || !self.signatures(value, true).is_empty()
            || (self.get_property_of_type_ex(value, known::default, true)).is_some();
        let is_assigned = self.has_export_assignment(module);
        if is_always_copied {
            return self.view_of_default_import(file, module, format);
        }
        if is_assigned && self.every_type(value, Self::is_primitive) {
            return self.view_of_exported_namespace(file, module, format);
        }
        let has_default = files.is_commonjs_to_node(file, module)
            || files.is_only_importable_as_default(file, module);
        match (has_default, format == ResolutionMode::Import && is_assigned) {
            (false, true) => ImportedView::AssignedValue,
            // The bundler gives a source with `export` statements no other default.
            (true, false)
                if is_assigned || files.module(module.file).facts.kind == FileKind::Declaration =>
            {
                ImportedView::WholeModule
            }
            _ => ImportedView::Unchanged,
        }
    }

    /// For `export * as a from`, which TypeScript only gives the default that `module` declares.
    pub fn view_of_exported_namespace(
        &mut self,
        file: FileId,
        module: Sym,
        format: ResolutionMode,
    ) -> ImportedView {
        let is_assigned = self.module_exports_of(module) != ModuleExports::Namespace;
        if !is_assigned && !self.has_default_member(module) {
            return ImportedView::Unchanged;
        }
        match self.view_of_default_import(file, module, format) {
            // TS2498
            ImportedView::Unchanged if is_assigned && format == ResolutionMode::Require => {
                match self.is_imported_whole(file, module) {
                    true => ImportedView::WholeModule,
                    false => ImportedView::DefaultMember,
                }
            }
            view => view,
        }
    }

    pub fn has_default_member(&mut self, module: Sym) -> bool {
        self.type_of_default_member(module).is_some()
    }

    fn is_written_name(&self, name: Atom) -> bool {
        let atoms = self.atoms();
        name != known::export_equals
            && name != known::prototype
            && !atoms.is_symbol_name(name)
            && !atoms.is_private_symbol_name(name)
    }

    /// `getExportsAndPropertiesOfModule`, and the values that JavaScript adds to `module.exports` after it assigns to it.
    /// For a module without `export =`, only what it exports by name. Type parameters are printed for `module`.
    pub fn exported_names(&mut self, module: Sym) -> Vec<ExportedName> {
        let is_assigned = self.has_export_assignment(module);
        self.collect_exported_names(module, is_assigned, None)
    }

    /// With what `export *` adds, and printed for `importer`.
    pub fn names_exported_to(&mut self, importer: FileId, module: Sym) -> Vec<ExportedName> {
        self.collect_exported_names(module, true, Some(importer))
    }

    fn collect_exported_names(
        &mut self,
        module: Sym,
        follows_stars: bool,
        importer: Option<FileId>,
    ) -> Vec<ExportedName> {
        let files = self.files();
        let mut symbols: Vec<(Atom, Sym)> = Vec::new();
        let mut properties: Vec<Atom> = Vec::new();
        if follows_stars {
            symbols.extend(files.exports_of_module(module));
        }
        if let Some(value) = self.type_of_commonjs_value(module) {
            properties = self.properties_that_are_exports(value);
        }
        let mut seen: FxHashSet<Atom> = symbols.iter().map(|it| it.0).collect();
        for adding in self.modules_that_add_members(module) {
            symbols.extend(files.each_export(adding).filter(|it| seen.insert(it.0)));
        }
        symbols.retain(|it| self.is_written_name(it.0));
        let is_property: FxHashSet<Atom> = properties.iter().copied().collect();
        let mut names: Vec<ExportedName> = Vec::with_capacity(symbols.len() + properties.len());
        for (name, symbol) in symbols {
            let text = self.atoms().bytes(name);
            let is_type_only_star = files.is_type_only_star_export(module, name);
            let is_own_value =
                !is_type_only_star && self.get_symbol_flags_ex(symbol).intersects(SymFlags::VALUE);
            let is_type_only = is_type_only_star
                || files.flags(symbol).contains(SymFlags::ALIAS)
                    && files.type_only_alias_declaration_ex(symbol).is_some();
            names.push(ExportedName {
                name: text.to_vec(),
                is_value: is_own_value || is_property.contains(&name),
                can_be_aliased: bun_core::lexer::is_identifier(text)
                    && !is_reserved_word(text)
                    && !is_type_only
                    && !files.flags(symbol).intersects(SymFlags::CLASS_MEMBER)
                    && (is_own_value || !is_property.contains(&name)),
                is_type_only,
                has_value: self.get_symbol_flags(symbol).intersects(SymFlags::VALUE),
                as_type: self.type_parameters_of(symbol, module, importer),
                is_out_of_reach: self.is_defined_without_type(symbol)
                    || (files.decls_of(symbol).iter())
                        .all(|&(file, decl)| self.is_out_of_reach(file, decl)),
            });
        }
        let properties = properties.into_iter().filter(|&name| seen.insert(name));
        names.extend(properties.map(|name| ExportedName {
            name: self.atoms().bytes(name).to_vec(),
            is_value: true,
            can_be_aliased: false,
            is_type_only: false,
            has_value: true,
            as_type: None,
            is_out_of_reach: false,
        }));
        names
    }

    fn is_out_of_reach(&self, file: FileId, decl: Decl) -> bool {
        let hir = self.hir(file);
        if self.is_stripped(file, decl) {
            return true;
        }
        if let Decl::Member(member) = decl {
            return (hir[member].flags).intersects(Flags::PRIVATE | Flags::PROTECTED);
        }
        let start = self.files().start_of_declaration(file, decl);
        hir.has_module_syntax
            && hir.modules.iter().any(|it| {
                matches!(it.name, ModuleName::String(_))
                    && (it.name_pos..hir[it.stmt].loc.end).contains(&start)
            })
    }

    /// Nothing is emitted for `Object.defineProperty(a, "b", ..)` if `a` is emitted as a function or as a class.
    fn is_defined_without_type(&self, member: Sym) -> bool {
        let files = self.files();
        let is_call = |&(file, decl): &(FileId, Decl)| match decl {
            Decl::Expando(it) => !matches!(self.hir(file)[it].kind, ExprKind::Assign { .. }),
            _ => false,
        };
        let is_emitted_as_type = |&(file, decl): &(FileId, Decl)| match decl {
            Decl::Class(it) => {
                matches!(self.bound(file).class_owner[it.idx()], ClassOwner::Expr(_))
            }
            _ => matches!(decl, Decl::ObjectLiteral(_)),
        };
        files.decls_of(member).iter().all(is_call)
            && (files.parent_of_symbol(member))
                .is_some_and(|it| !files.decls_of(it).iter().any(is_emitted_as_type))
    }

    /// By `stripInternal`.
    fn is_stripped(&self, file: FileId, decl: Decl) -> bool {
        let (files, hir) = (self.files(), self.hir(file));
        if !files.options.strips_internal_declarations || hir.kind == FileKind::Declaration {
            return false;
        }
        let is_statement = |it| matches!(hir.data(it), NodeData::Stmt(_));
        let statement = Some(hir.find_ancestor(hir.node(decl), is_statement));
        let statement = match statement.filter(|it| it.is_some()).map(|it| hir.data(it)) {
            Some(NodeData::Stmt(it)) => Some(hir[it].loc),
            _ => None,
        };
        (files
            .loc_of_declaration(file, decl)
            .into_iter()
            .chain(statement))
        .any(|it| self.should_strip_internal(file, it.pos))
    }

    /// `None` if `export *` only passes on what `module` exports by name.
    fn type_of_commonjs_value(&mut self, module: Sym) -> Option<TypeId> {
        if self.has_export_assignment(module) {
            return Some(self.type_of_module_value(module));
        }
        match self.assigned_in_source_of(module)? {
            AssignedInSource::Value(it) if self.is_commonjs_to_bundler(module.file) => {
                Some(self.type_of_expr(module.file, it))
            }
            _ => None,
        }
    }

    pub(super) fn properties_that_are_exports(&mut self, ty: TypeId) -> Vec<Atom> {
        // `shouldTreatPropertiesOfExternalModuleAsExports`
        let is_instance = match *self.data(ty) {
            TypeData::Ref { target, .. } => self.files().flags(target).contains(SymFlags::CLASS),
            _ => false,
        };
        if self.flags(ty) & tf::PRIMITIVE != 0 || is_instance || self.is_array_or_tuple(ty) {
            return Vec::new();
        }
        let ty = self.reduced_apparent_type_as_object(ty);
        let properties = self.members(ty).map(|it| &it.shape().props[..]);
        let has_no_type = |source: &PropSource<'_>| match *source {
            PropSource::Symbol(member) => self.is_defined_without_type(member),
            _ => false,
        };
        (properties.unwrap_or_default().iter())
            .filter(|it| self.is_written_name(it.name) && !has_no_type(&it.source))
            .map(|it| it.name)
            .collect()
    }

    /// What `import { a }` can name if the file that is written has `export =`, and whether it can be inherited.
    pub fn properties_of_module_exports(&mut self, module: Sym) -> Vec<(Vec<u8>, bool)> {
        let files = self.files();
        let ty = match self.module_exports_of(module) {
            ModuleExports::Assigned => self.type_of_module_value(module),
            ModuleExports::DefaultExport => match files.export(module, known::default) {
                Some(default) => self.type_of_symbol(default),
                None => return Vec::new(),
            },
            ModuleExports::AssignedInSource => {
                return self.properties_assigned_in(module.file).unwrap_or_default();
            }
            _ => return Vec::new(),
        };
        self.importable_properties(ty)
    }

    /// The same for the value that `file` is emitted with an `export =` for, which TypeScript doesn't know of.
    pub fn properties_assigned_in(&mut self, file: FileId) -> Option<Vec<(Vec<u8>, bool)>> {
        let AssignedInSource::Value(value) = self.assigned_in_source(file)? else {
            return None;
        };
        let ty = self.type_of_expr(file, value);
        Some(self.importable_properties(ty))
    }

    fn importable_properties(&mut self, ty: TypeId) -> Vec<(Vec<u8>, bool)> {
        let files = self.files();
        if self.flags(ty) & tf::PRIMITIVE != 0 || self.is_array_or_tuple(ty) {
            return Vec::new();
        }
        let class = match *self.data(ty) {
            TypeData::Anon {
                origin: Origin::ClassStatic(class),
                ..
            } => Some(class),
            _ => None,
        };
        let can_be_inherited = |source: &PropSource<'_>| match *source {
            PropSource::Symbol(member) => files.parent_of_symbol(member).is_some_and(|it| {
                Some(it) != class
                    && files
                        .flags(it)
                        .intersects(SymFlags::CLASS | SymFlags::INTERFACE)
            }),
            _ => false,
        };
        let promise = self.atoms().lookup(b"Promise");
        let promise = promise.and_then(|it| files.globals.get(it)).copied();
        let is_on_prototype = |source: &PropSource<'_>| match *source {
            PropSource::Symbol(member) if files.flags(member).contains(SymFlags::METHOD) => {
                let parent = files
                    .parent_of_symbol(member)
                    .filter(|&it| Some(it) != class);
                parent.is_some_and(|it| {
                    Some(it) == promise || files.flags(it).contains(SymFlags::CLASS)
                })
            }
            _ => false,
        };
        let ty = self.reduced_apparent_type_as_object(ty);
        let properties = self.members(ty).map(|it| &it.shape().props[..]);
        (properties.unwrap_or_default().iter())
            .filter(|it| self.is_written_name(it.name))
            .filter_map(|it| match self.atoms().bytes(it.name) {
                // `import()` fails if the namespace has a function of that name, so it has to stay where it is.
                name @ b"then" => is_on_prototype(&it.source).then(|| (name.to_vec(), false)),
                name => Some((name.to_vec(), can_be_inherited(&it.source))),
            })
            .collect()
    }

    /// `None` if `symbol` isn't a type. They are printed for the top level of `importer`, or else of `module`.
    fn type_parameters_of(
        &mut self,
        symbol: Sym,
        module: Sym,
        importer: Option<FileId>,
    ) -> Option<TypeParameters> {
        let files = self.files();
        let symbol = match files.flags(symbol).intersects(SymFlags::TYPE) {
            true => symbol,
            false if files.flags(symbol).contains(SymFlags::ALIAS) => {
                self.resolve_alias(symbol).symbol()?
            }
            false => return None,
        };
        if !files.flags(symbol).intersects(SymFlags::TYPE) {
            return None;
        }
        let scope_of = |&(file, decl): &(FileId, Decl)| match decl {
            Decl::Module(block) => {
                Enclosing::at_scope(file, self.bound(file).module_scope[block.idx()])
            }
            _ => Enclosing::at_scope(file, ScopeId(0)),
        };
        let at = match importer {
            Some(file) => Enclosing::at_scope(file, ScopeId(0)),
            None => files.decls_of(module).first().map(scope_of)?,
        };
        let flags = DECLARATION_EMIT_NODE_BUILDER_FLAGS | IGNORE_ERRORS | ANY_LENGTH;
        let (declared, passed) = self.type_parameter_lists_to_text(symbol, at, flags);
        Some(TypeParameters { declared, passed })
    }

    /// `None` if what `export =` exports isn't a type.
    pub fn type_parameters_of_module_value(
        &mut self,
        module: Sym,
        importer: Option<FileId>,
    ) -> Option<TypeParameters> {
        let value = match self.assigned_in_source_of(module) {
            Some(AssignedInSource::Value(it)) => match self.hir(module.file)[it].kind {
                ExprKind::Ident(name) => self.symbol_of_identifier(module.file, it, name)?,
                ExprKind::Class(it) => self.class_sym(module.file, it),
                _ => return None,
            },
            _ => self.resolve_external_module_symbol(module).symbol()?,
        };
        self.type_parameters_of(value, module, importer)
    }

    /// True if nothing in the bundle makes the value that `symbol` names: a source only has it after `declare`.
    fn is_only_declared(&mut self, symbol: Sym) -> bool {
        let files = self.files();
        let Some(symbol) = self.resolve_symbol(symbol).symbol() else {
            return false;
        };
        let is_value = |it: &(FileId, Decl)| !matches!(it.1, Decl::Interface(_) | Decl::Alias(_));
        files.flags(symbol).intersects(SymFlags::VALUE)
            && (files.decls_of(symbol).into_iter().filter(is_value)).all(|it| {
                matches!(files.module(it.0).facts.kind, FileKind::Ts | FileKind::Tsx)
                    && !matches!(it.1, Decl::File)
                    && self.is_in_ambient_context(it)
            })
    }

    fn is_inlined(&mut self, symbol: Sym) -> bool {
        let files = self.files();
        self.resolve_symbol(symbol).symbol().is_some_and(|it| {
            files.flags(it).contains(SymFlags::CONST_ENUM)
                && (files.decls_of(it).into_iter()).all(|it| self.is_in_ambient_context(it))
        })
    }

    /// True if `module` has `name` from a `declare module` in `file`, and it's no value.
    pub fn is_type_first_added_by(&mut self, file: FileId, module: Sym, name: &[u8]) -> bool {
        let value = self.files().module_value(module);
        let name = self.atoms().lookup(name);
        let symbol = name.and_then(|it| self.export_of_symbol(value, it));
        symbol.is_some_and(|it| {
            (self.files().decls_of(it).first()).is_some_and(|first| first.0 == file)
                && !self.get_symbol_flags(it).intersects(SymFlags::VALUE)
        })
    }

    /// `{ [a.name]: T }` doesn't find what `a` exports with `export type`.
    fn is_key_of_members(&mut self, symbol: Sym) -> bool {
        let ty = self.type_of_symbol(symbol);
        self.flags(ty) & tf::UNIQUE_ES_SYMBOL != 0
    }

    /// Each name that `module` exports, and the file that declares what it means. `None`: it can have any member.
    pub fn origins_of_exports(&mut self, module: Sym) -> Option<Vec<(&'p [u8], FileId)>> {
        if !matches!(self.module_exports_of(module), ModuleExports::Namespace)
            || self.is_commonjs_javascript(module)
        {
            return None;
        }
        let files = self.files();
        let origins = (files.exports_of_module(module).iter()).map(|&(name, symbol)| {
            let meant = self.resolve_symbol(symbol).symbol().unwrap_or(symbol);
            (self.atoms().bytes(name), meant.file)
        });
        Some(origins.collect())
    }

    /// The specifier and the name of each type that `file` imports, or exports from another module, without `type`.
    pub fn types_imported_like_values(&mut self, file: FileId) -> Vec<(Vec<u8>, Vec<u8>)> {
        let (hir, options) = (self.hir(file), self.files().options);
        let preserves_const_enums = options.preserve_const_enums || options.isolated_modules;
        let is_exported = |e: ExprId| {
            (hir.ids(hir.body))
                .any(|it| matches!(hir[it].kind, StmtKind::ExportDefault(it) if it == e))
        };
        let read: FxHashSet<Sym> = (self.bound(file).alias_idents.iter())
            .filter_map(|&(e, _)| match hir[e].kind {
                ExprKind::Ident(name) if !is_exported(e) => {
                    self.resolve_identifier(file, e, name, true).ok()?
                }
                _ => None,
            })
            .collect();
        let mut types = Vec::new();
        for (&decl, &alias) in self.symbols_of_alias_declarations(file).iter() {
            let (specifier, name, is_type_only) = match decl {
                Decl::ImportDefault(it) => (hir[it].spec, known::default, hir[it].type_only),
                Decl::ImportSpec(it) => {
                    let (it, import) = (&hir[it], &hir[hir[it].import]);
                    (import.spec, it.imported, it.type_only || import.type_only)
                }
                Decl::ExportSpec(it) => {
                    let (it, export) = (&hir[it], &hir[hir[it].export]);
                    (export.spec, it.local, it.type_only || export.type_only)
                }
                _ => continue,
            };
            if specifier.is_some()
                && !is_type_only
                && !read.contains(&alias)
                && (!self.get_symbol_flags_ex(alias).intersects(SymFlags::VALUE)
                    || !preserves_const_enums && self.is_inlined(alias))
            {
                let text = |it: Atom| self.atoms().bytes(it).to_vec();
                types.push((text(specifier), text(name)));
            }
        }
        types
    }

    /// The names in `export { a } from "dependency"` that are types, which only shows where the dependency is installed.
    pub fn exported_types_of_packages(&mut self, module: Sym) -> Vec<Vec<u8>> {
        let files = self.files();
        let mut names = Vec::new();
        for (name, symbol) in files.each_export(module) {
            let keyword = files.type_only_alias_declaration_ex(symbol);
            if files.flags(symbol).contains(SymFlags::ALIAS)
                && name != known::default
                && self.is_written_name(name)
                && keyword.is_none_or(|it| self.is_installed(it.file()))
                && !self.get_symbol_flags_ex(symbol).intersects(SymFlags::VALUE)
                && (self.resolve_symbol(symbol).symbol())
                    .is_some_and(|it| self.is_installed(it.file))
            {
                names.push(self.atoms().bytes(name).to_vec());
            }
        }
        names
    }

    /// The names under which `module` exports a value that its JavaScript doesn't have, and that can be a type.
    pub fn exports_without_value(&mut self, module: Sym) -> Vec<Vec<u8>> {
        published_as_types(self.missing_values(module))
    }

    fn missing_values(&mut self, module: Sym) -> Vec<(Vec<u8>, ValueOrigin)> {
        let files = self.files();
        let javascript = self.exports_of_javascript(module);
        if !self.is_file(module) && javascript.is_none() {
            return Vec::new();
        }
        let mut missing = Vec::new();
        if self.has_export_assignment(module) {
            let Some(javascript) = javascript else {
                return Vec::new();
            };
            for ExportedName { name, is_value, .. } in self.exported_names(module) {
                if is_value && !javascript.contains(&name[..]) {
                    let atom = self.atoms().lookup(&name);
                    let symbol = atom.and_then(|it| self.export_of_symbol(module, it));
                    missing.push((name, self.origin_of_missing_value(symbol)));
                }
            }
            return missing;
        }
        for (name, symbol) in files.each_export(module) {
            let is_missing = match &javascript {
                Some(javascript) => !javascript.contains(self.atoms().bytes(name)),
                None => name != known::default && self.is_only_declared(symbol),
            };
            if is_missing
                && self.is_written_name(name)
                && self.get_symbol_flags_ex(symbol).intersects(SymFlags::VALUE)
            {
                let origin = self.origin_of_missing_value(Some(symbol));
                missing.push((self.atoms().bytes(name).to_vec(), origin));
            }
        }
        missing
    }

    fn origin_of_missing_value(&mut self, symbol: Option<Sym>) -> ValueOrigin {
        match symbol.is_some_and(|it| self.is_inlined(it) || self.is_key_of_members(it)) {
            true => ValueOrigin::Declared,
            false => ValueOrigin::None,
        }
    }

    /// The same for what `export * from` in `module` adds, where `target` is the module that it names.
    pub fn added_exports_without_value(&mut self, module: Sym, target: Sym) -> Vec<Vec<u8>> {
        published_as_types(self.added_missing_values(module, target))
    }

    fn added_missing_values(&mut self, module: Sym, target: Sym) -> Vec<(Vec<u8>, ValueOrigin)> {
        let files = self.files();
        let Some(javascript) = self.exports_of_javascript(module) else {
            return Vec::new();
        };
        let mut missing = Vec::new();
        for &(name, symbol) in files.exports_of_module(target) {
            if name != known::default
                && self.is_written_name(name)
                && files.export(module, name).is_none()
                && !javascript.contains(self.atoms().bytes(name))
                && self.get_symbol_flags(symbol).intersects(SymFlags::VALUE)
            {
                let origin = self.origin_of_missing_value(Some(symbol));
                missing.push((self.atoms().bytes(name).to_vec(), origin));
            }
        }
        missing
    }

    /// All that the JavaScript exports which `module` describes. `None`: that only shows at run time.
    fn exports_of_javascript(&self, module: Sym) -> Option<FxHashSet<&'p [u8]>> {
        let files = self.files();
        if let Some(javascript) = self.javascript_declared_by(module) {
            let names = files.exports_of_module(javascript).iter();
            return (self.has_only_known_exports(javascript, &mut Vec::new()))
                .then(|| names.map(|it| self.atoms().bytes(it.0)).collect());
        }
        if self.is_file(module) && files.module(module.file).facts.kind != FileKind::Declaration {
            return None;
        }
        let bundled = files
            .options
            .build_files
            .bundled_exports
            .iter()
            .filter(|it| {
                let importer = files.by_path.get(&it.importer);
                let found = importer.zip(self.atoms().lookup(&it.specifier));
                found.is_some_and(|(file, specifier)| {
                    let mode = files.mode_of_import(file, ResolutionMode::None);
                    files.module_of_specifier_as(file, specifier, mode) == Some(module)
                })
            });
        let mut bundled = bundled.peekable();
        bundled.peek()?;
        Some(
            bundled
                .flat_map(|it| &it.names)
                .map(Vec::as_slice)
                .collect(),
        )
    }

    /// True for an ECMAScript module, if each `export *` leads to another one.
    fn has_only_known_exports(&self, module: Sym, visited: &mut Vec<Sym>) -> bool {
        if visited.contains(&module) {
            return true;
        }
        visited.push(module);
        let files = self.files();
        self.is_file(module)
            && files.module(module.file).facts.kind != FileKind::Declaration
            && !files.module(module.file).is_commonjs()
            && self.hir(module.file).has_module_syntax
            && !self.hir(module.file).is_forced_module
            && !self.has_export_assignment(module)
            && (self.export_stars(module).into_iter()).all(|it| {
                it.2.is_some_and(|it| self.has_only_known_exports(it, visited))
            })
    }

    /// The file and the specifier of each `export *` without `type`, and what it names.
    fn export_stars(&self, module: Sym) -> Vec<(FileId, &'p [u8], Option<Sym>)> {
        let files = self.files();
        let stars = files.export_stars_of(module).into_iter();
        let stars = stars.filter_map(|(file, star)| match self.hir(file)[star].kind {
            StmtKind::ExportStar {
                spec,
                type_only: false,
                mode,
                ..
            } => {
                let mode = files.mode_of_import(file, mode);
                let target = files.module_of_specifier_as(file, spec, mode);
                Some((file, self.atoms().bytes(spec), target))
            }
            _ => None,
        });
        stars.collect()
    }

    /// The names that `import` gets from the published declaration file of `module`, with `default`.
    /// `stays_an_import`: for a specifier in a file.
    pub fn declared_value_exports(
        &mut self,
        module: Sym,
        format: ResolutionMode,
        stays_an_import: &dyn Fn(&Self, FileId, &[u8]) -> bool,
    ) -> Vec<(Vec<u8>, ValueOrigin)> {
        let files = self.files();
        let mut values: Vec<(Vec<u8>, ValueOrigin)> = Vec::new();
        let mut seen: FxHashSet<Vec<u8>> = FxHashSet::default();
        let mut pending = vec![(module, ValueOrigin::Project)];
        let mut next = 0;
        while let Some(&(exporter, origin)) = pending.get(next) {
            next += 1;
            let missing = self.missing_values(exporter);
            let is_assigned = self.type_of_commonjs_value(exporter).is_some();
            let becomes_default = format == ResolutionMode::Import && is_assigned;
            for exported in self.exported_names(exporter) {
                if (exporter != module && exported.name == b"default")
                    || becomes_default && !bun_core::lexer::is_identifier(&exported.name)
                    || is_assigned && exported.name == b"then"
                    || !seen.insert(exported.name.clone())
                {
                    continue;
                }
                let atom = self.atoms().lookup(&exported.name);
                let symbol = atom.and_then(|name| self.export_of_symbol(exporter, name));
                let origin = match missing.iter().find(|it| it.0 == exported.name) {
                    _ if !exported.is_value => ValueOrigin::None,
                    Some(missing) => missing.1,
                    None if symbol.is_some_and(|it| self.is_inlined(it)) => ValueOrigin::Declared,
                    None => origin,
                };
                values.push((exported.name, origin));
            }
            let exporter = files.module_value(exporter);
            for (file, specifier, target) in self.export_stars(exporter) {
                let added = target.map(|it| self.added_missing_values(exporter, it));
                let added = added.into_iter().flatten();
                values.extend(added.filter(|it| seen.insert(it.0.clone())));
                let origin = match stays_an_import(self, file, specifier) {
                    true => ValueOrigin::Package,
                    false => origin,
                };
                if let Some(target) = target.filter(|&it| pending.iter().all(|by| by.0 != it)) {
                    pending.push((target, origin));
                }
            }
        }
        values
    }

    /// True if the only value that `module` exports by name is its default, and that's an object that can't be called.
    /// As CommonJS, that looks like a wrong description of `module.exports = {}`.
    fn has_lone_default_object(&mut self, module: Sym) -> bool {
        let files = self.files();
        let Some(default) = files.export(module, known::default) else {
            return false;
        };
        if self.module_exports_of(module) != ModuleExports::Namespace {
            return false;
        }
        let has_other_value = files.each_export(module).any(|(name, symbol)| {
            name != known::default
                && self.is_written_name(name)
                && self.get_symbol_flags(symbol).intersects(SymFlags::VALUE)
                && !(files.decls_of(symbol).iter()).all(|it| self.is_stripped(it.0, it.1))
        });
        let ty = self.type_of_symbol(default);
        let ty = self.non_nullable(ty);
        !has_other_value
            && self.flags(ty) & tf::OBJECT != 0
            && self.signatures(ty, false).is_empty()
            && self.signatures(ty, true).is_empty()
    }

    fn lacks_es_module_marker(&mut self, module: Sym) -> bool {
        let javascript = self.javascript_declared_by(module).unwrap_or(module);
        self.is_commonjs_javascript(javascript) && !self.has_es_module_marker(javascript)
    }

    pub fn has_to_declare_es_module_marker(&mut self, module: Sym) -> bool {
        !self.lacks_es_module_marker(module) && self.has_lone_default_object(module)
    }

    /// What tells it apart without `__esModule`: a value that `module` has from `export * from` with `target`.
    pub fn value_to_name_beside_default(&mut self, module: Sym, target: Sym) -> Option<Vec<u8>> {
        if !self.lacks_es_module_marker(module) || !self.has_lone_default_object(module) {
            return None;
        }
        let added = self.files().exports_of_module(target);
        let mut values = self.named_values(module).into_iter();
        let (name, _) = values.find(|it| added.contains(it))?;
        Some(self.atoms().bytes(name).to_vec())
    }
}
