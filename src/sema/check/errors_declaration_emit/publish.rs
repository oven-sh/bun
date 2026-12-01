//! What `--dts` asks about a declaration file to write it to another place than `tsc` would, next to a bundle.

use super::super::print::{ANY_LENGTH, IGNORE_ERRORS, to_valid_utf8};
use super::*;
use crate::resolve::{best_pattern, contains_path, split_package_name};

/// What a module specifier of a declaration file names.
pub enum DeclaredImport<'p> {
    /// A file of the project that has a declaration file, or is one.
    File(FileId),
    /// A JSON file of the project, as a module.
    Json(Sym),
    /// The module that `declare module "*.txt"` declares for everything that matches, and the pattern.
    Pattern(Sym, &'p [u8]),
    /// A package, installed or not. `Some`: the specifier names a file of it in a way that only this project can
    /// follow, and this one names it through `node_modules`.
    Package(Option<Vec<u8>>),
    /// A path, a `#name` or what is bundled for its side effects, which leads to no file with types.
    Unresolved,
}

impl<'p, 's> Checker<'p, 's> {
    /// `FileName()`, which is how the paths of a declaration file's targets are spelled.
    pub fn file_path(&self, file: FileId) -> &'p [u8] {
        self.files().module(file).file_name()
    }

    /// `file_path`, but for the declaration file that a referenced project emits, the path of its source.
    pub fn source_path(&self, file: FileId) -> &'p [u8] {
        let path = self.file_path(file);
        let emitted_for = self.files().options.referenced_output_dts(path);
        emitted_for.map_or(path, |it| &it.source)
    }

    /// `ConfigFilePath` of the program. Empty if there is none.
    pub fn config_path(&self) -> &'p [u8] {
        &self.files().options.config_path
    }

    /// The text of a declaration file of the project, which is written as it is.
    pub fn file_text(&self, file: FileId) -> Option<&'p [u8]> {
        let module = self.files().module(file);
        let is_own = module.facts.kind == FileKind::Declaration
            && !module.is_lib
            && !self.is_installed(file)
            && self.source_path(file) == module.file_name();
        is_own.then(|| &self.hir(file).text[..])
    }

    /// `is_from_external_library`, which is false for a file that `files`, `include` or a `/// <reference path>` names.
    fn is_installed(&self, file: FileId) -> bool {
        let files = self.files();
        let module = files.module(file);
        let (path, cwd) = (module.file_name(), &files.options.current_directory);
        // The project can be in `node_modules` itself.
        let below_cwd = match contains_path(cwd, path, files.is_case_sensitive) {
            true => path.get(cwd.len()..).unwrap_or(path),
            false => path,
        };
        module.is_from_external_library
            || matches!(module.facts.kind, FileKind::Declaration | FileKind::Json)
                && strings::contains(below_cwd, b"/node_modules/")
    }

    /// True if `import a from` in `file` gets the whole module, which only a CommonJS file gives.
    pub fn is_its_own_default(&mut self, file: FileId, imported: &DeclaredImport<'_>) -> bool {
        let files = self.files();
        let module = match *imported {
            DeclaredImport::File(target) if files.module(target).is_module() => {
                let module = files.file_symbol(target);
                let default = files.export(module, known::default);
                // The bundler goes by the syntax of a source, and not by the `type` of its package.
                if files.module(target).facts.kind != FileKind::Declaration
                    && default.is_some_and(|it| files.has_syntactic_default(it))
                {
                    return false;
                }
                module
            }
            DeclaredImport::Pattern(module, _) => module,
            _ => return false,
        };
        self.can_have_synthetic_default(file, module)
    }

    fn package_json_field(&self, file: FileId, field: &[u8]) -> Option<&'p Json> {
        let package_jsons = &self.files().package_jsons;
        package_jsons
            .get(self.package_json_directory(file))?
            .get(field)
    }

    /// True if `specifier` has the name of the package that `file` is in, and `target` is a declaration file, as it is
    /// where `exports` names what an earlier build wrote.
    pub fn names_declarations_of_own_package(
        &self,
        file: FileId,
        specifier: &[u8],
        target: FileId,
    ) -> bool {
        let files = self.files();
        let name = (self.package_json_field(file, b"name")).and_then(Json::as_str);
        files.module(target).facts.kind == FileKind::Declaration
            && name == Some(split_package_name(specifier).0)
            && best_pattern(files.options.paths.iter(), specifier).is_none()
    }

    /// True if `specifier` has the name of a package that is installed with the one that `file` is in.
    pub fn names_a_dependency(&self, file: FileId, specifier: &[u8]) -> bool {
        let fields = [
            &b"dependencies"[..],
            b"peerDependencies",
            b"optionalDependencies",
        ];
        (fields.into_iter())
            .filter_map(|field| self.package_json_field(file, field))
            .any(|it| it.get(split_package_name(specifier).0).is_some())
    }

    /// `specifier` is in `file`, or in text that was printed for `file` since it was checked. `is_external`: whether
    /// the JavaScript gets it from a package, wherever `paths` has its types.
    pub fn resolve_declared_import(
        &self,
        file: FileId,
        specifier: &[u8],
        kind: SpecifierKind,
        specified_mode: ResolutionMode,
        is_external: Option<bool>,
    ) -> DeclaredImport<'p> {
        let files = self.files();
        let mode = match kind {
            SpecifierKind::Require => files.mode_of_require(file),
            _ => files.mode_of_import(file, specified_mode),
        };
        let atom = files.atoms.lookup(specifier).unwrap_or(Atom::NONE);
        let is_local = is_relative(specifier) || specifier.starts_with(b"#");
        let is_bundled_effect = kind == SpecifierKind::SideEffect && is_external == Some(false);
        let without_file = match is_local || is_bundled_effect {
            true => DeclaredImport::Unresolved,
            false => DeclaredImport::Package(None),
        };
        let is_only_named = !is_local && is_external.is_none();
        let is_external = !is_local && is_external == Some(true);
        let as_pattern = |module: Sym| {
            let (_, _, pattern) = self.pattern_blocks(module).next()?;
            // `virtual:routes` of a framework, which the application has too.
            let is_external = is_external
                || is_only_named
                    && self
                        .pattern_blocks(module)
                        .all(|it| self.is_installed(it.0));
            Some(match kind {
                // No file is loaded for it, so it declares no globals.
                SpecifierKind::SideEffect => DeclaredImport::Unresolved,
                _ if is_external => DeclaredImport::Package(None),
                _ => DeclaredImport::Pattern(module, pattern),
            })
        };
        if let Some(ambient) = files.try_find_ambient_module(atom) {
            // `import("*.txt")` names the pattern itself.
            return as_pattern(ambient).unwrap_or(without_file);
        }
        // A `require()` of JavaScript is emitted as an `import`, so every mode is tried, the file's own first.
        let modes = [
            mode,
            ResolutionMode::Import,
            ResolutionMode::Require,
            ResolutionMode::None,
        ];
        let preference = |mode: ResolutionMode| modes.iter().position(|&it| it == mode);
        let imported =
            (modes.iter()).find_map(|&mode| files.module(file).imports.get(&(atom, mode)));
        // The specifier may be one that the emit generated, which resolves to the file it was generated for.
        let generated = || {
            let generated = self.emit_resolver_links.specifiers.iter();
            let matching = generated.filter(|(key, (text, target))| {
                key.1 == file && text == specifier && target.is_some()
            });
            // Two modes can have generated the same specifier for different files.
            let found = matching.min_by_key(|(key, _)| preference(key.2));
            found.and_then(|(_, (_, target))| *target)
        };
        let Some(target) = imported.copied().or_else(generated) else {
            let module = files.module_of_specifier_as(file, atom, mode);
            return module.and_then(as_pattern).unwrap_or(without_file);
        };
        if is_external {
            return DeclaredImport::Package(None);
        }
        if !self.is_installed(target) {
            return match files.module(target).facts.kind {
                FileKind::Json if kind == SpecifierKind::SideEffect => DeclaredImport::Unresolved,
                FileKind::Json => DeclaredImport::Json(files.file_symbol(target)),
                _ => DeclaredImport::File(target),
            };
        }
        if !is_local && files.options.paths.is_empty() {
            return DeclaredImport::Package(None);
        }
        let path = files.module(target).file_name();
        let real = (path.to_vec(), false);
        // A package can declare a pattern, and what it imports is named from outside.
        let mut paths = self.paths_through_links(path, std::slice::from_ref(&real), b"");
        paths.push(real);
        let name = (paths.iter())
            .map(|it| self.try_get_module_name_as_node_module((&it.0, false), file, mode, true))
            .find(|name| !name.is_empty() && !strings::contains(name, b"/node_modules/"));
        match name {
            Some(name) if split_package_name(&name).0 != split_package_name(specifier).0 => {
                DeclaredImport::Package(Some(name))
            }
            None if is_local => DeclaredImport::Unresolved,
            _ => DeclaredImport::Package(None),
        }
    }

    /// The file of the project that `/// <reference path="reference" />` or `types="./reference"` names in `file`, or
    /// in the declaration file emitted for it.
    pub fn resolve_declared_reference(
        &self,
        file: FileId,
        kind: ReferenceKind,
        reference: &[u8],
    ) -> Option<FileId> {
        let files = self.files();
        let is_declaration = |it: FileId| files.module(it).facts.kind == FileKind::Declaration;
        let target = match kind {
            ReferenceKind::Path if !is_declaration(file) => (self.hir(file).references.iter())
                .filter(|it| it.0 == ReferenceKind::Path)
                .filter_map(|it| files.source_file_from_reference(file, self.atoms().bytes(it.1)))
                .find(|&target| self.emitted_reference_path(file, target) == reference),
            ReferenceKind::Path => files.source_file_from_reference(file, reference),
            ReferenceKind::Types if is_relative(reference) => {
                (files.source_file_from_reference(file, reference)).filter(|&it| is_declaration(it))
            }
            _ => None,
        };
        target.filter(|&target| !self.is_installed(target))
    }

    /// The declarations of `module` that have a pattern for a name, and the pattern. The others augment one match.
    fn pattern_blocks(
        &self,
        module: Sym,
    ) -> impl Iterator<Item = (FileId, ModuleId, &'p [u8])> + use<'p, 's> {
        let (files, atoms) = (self.files(), self.atoms());
        (files.decls_of(module).into_iter()).filter_map(move |(file, decl)| {
            let Decl::Module(block) = decl else {
                return None;
            };
            let ModuleName::String(name) = files.hir(file)[block].name else {
                return None;
            };
            let name = atoms.bytes(name);
            strings::contains_char(name, b'*').then_some((file, block, name))
        })
    }

    /// True if `module` is what a pattern declares, and what `declare module "./a.txt"` adds for that name.
    pub fn is_augmented_match(&self, module: Sym) -> bool {
        self.files().decls_of(module).len() > self.pattern_blocks(module).count()
    }

    /// True if `describe_module` writes an `export =`.
    pub fn is_described_by_export_assignment(&self, module: Sym) -> bool {
        let files = self.files();
        files.module(module.file).facts.kind == FileKind::Json
            || files.export(module, known::export_equals).is_some()
            || files.is_shorthand_ambient_module_symbol(module)
    }

    /// A declaration file for a `DeclaredImport::Json` or a `DeclaredImport::Pattern`, in parts. The specifiers of a part
    /// are those of its file. `None`: each block is a scope, and in one file a name would mean something else.
    /// `may_be_copy`: an earlier build can have written the file at this path.
    pub fn describe_module(
        &mut self,
        module: Sym,
        may_be_copy: &dyn Fn(&[u8]) -> bool,
    ) -> Option<Vec<(FileId, Vec<u8>)>> {
        let files = self.files();
        let is_json = files.module(module.file).facts.kind == FileKind::Json;
        if is_json || files.is_shorthand_ambient_module_symbol(module) {
            // A JSON file's exports are the properties of its value, which `require()` returns.
            let value = self.resolve_external_module_symbol(module);
            let ty = self.type_of_alias_target(value);
            let at = Enclosing::at_scope(module.file, ScopeId(0));
            let flags = DECLARATION_EMIT_NODE_BUILDER_FLAGS | IGNORE_ERRORS | ANY_LENGTH;
            self.declaration_indent = Some(0);
            let ty = to_valid_utf8(self.type_to_type_node(ty, Some(at), flags, None));
            self.declaration_indent = None;
            let text = cat!(b"declare const value: ", ty, b";\nexport = value;\n");
            return Some(vec![(module.file, text)]);
        }
        let mut blocks: Vec<_> = self.pattern_blocks(module).collect();
        self.drop_copies(&mut blocks, |it| it.0, may_be_copy);
        let has_export_assignment = |&&(file, block, _): &&(FileId, ModuleId, &[u8])| {
            let hir = files.hir(file);
            (hir.ids(hir[block].body)).any(|it| matches!(hir[it].kind, StmtKind::ExportAssign(_)))
        };
        if let Some(&only) = blocks.iter().find(has_export_assignment) {
            let adds_types = |&(file, block, _): &(FileId, ModuleId, &[u8])| {
                let hir = files.hir(file);
                let statements = hir.ids(hir[block].body);
                (file, block) != (only.0, only.1)
                    && (statements.flat_map(|it| names_declared_by(hir, it))).any(|it| {
                        it.0 != known::default
                            && it.1.intersects(SymFlags::TYPE | SymFlags::NAMESPACE)
                    })
            };
            if blocks.iter().any(adds_types) {
                return None;
            }
            blocks = vec![only];
        }
        let mut copied: Vec<Copied> = Vec::new();
        let mut declared: Vec<Declared> = Vec::new();
        let mut dropped: Vec<Declared> = Vec::new();
        for (index, &(file, block, _)) in blocks.iter().enumerate() {
            let hir = files.hir(file);
            let by_earlier_blocks = declared.len();
            let exports_all = !has_export_declarations(hir, hir[block].body);
            for statement in hir.ids(hir[block].body) {
                // `vite/client` and the project both declare `*.svg`. The first declaration of a name counts.
                let is_taken = |it: &Declared| {
                    (declared[..by_earlier_blocks].iter()).any(|by| {
                        by.name == it.name
                            && (by.is_private
                                || it.is_private
                                || by.includes.intersects(it.excludes))
                    })
                };
                let names = self.names_declared_by(file, statement, index, exports_all);
                let (taken, new): (Vec<_>, Vec<_>) = names.into_iter().partition(is_taken);
                let is_import = matches!(hir[statement].kind, StmtKind::Import(_));
                // The overloads of a later block come first.
                let is_overload = |it: &Declared| {
                    it.includes == SymFlags::FUNCTION
                        && (declared[..by_earlier_blocks].iter())
                            .any(|by| by.name == it.name && by.includes == it.includes)
                };
                if !taken.is_empty() && !new.is_empty() && !is_import || new.iter().any(is_overload)
                {
                    return None;
                }
                if taken.is_empty() || !new.is_empty() {
                    declared.extend(new);
                    copied.push(Copied {
                        file,
                        statement,
                        block: Some(index),
                        is_exported: exports_all,
                        taken: taken.iter().map(|it| it.name).collect(),
                    });
                }
                dropped.extend(taken);
            }
        }
        self.add_globals_named_by(&mut copied, &declared, may_be_copy);
        let means_the_same = |block: Option<usize>, name: Atom| {
            let own = (dropped.iter()).find(|it| Some(it.block) == block && it.name == name);
            let mut others =
                (declared.iter()).filter(|it| Some(it.block) != block && it.name == name);
            others.all(|other| match own {
                Some(own) => !own.is_private && !other.is_private || own.meaning == other.meaning,
                None => block.is_some() && !other.is_private,
            })
        };
        let exports = dropped.iter().filter(|it| !it.is_private);
        let used = (copied.iter()).flat_map(|it| {
            names_used_by(files.hir(it.file), it.statement).map(|name| (it.block, name))
        });
        if !(exports.map(|it| (Some(it.block), it.name)).chain(used))
            .all(|(block, name)| means_the_same(block, name))
        {
            return None;
        }
        let mut parts: Vec<(FileId, Vec<u8>)> = Vec::new();
        for of_file in copied.chunk_by(|a, b| a.file == b.file) {
            let mut text = Vec::new();
            for statement in of_file {
                self.write_at_top_level(statement, &mut text);
            }
            parts.push((of_file[0].file, text));
        }
        let has_export_declarations = |&(file, block, _): &(FileId, ModuleId, &[u8])| {
            has_export_declarations(files.hir(file), files.hir(file)[block].body)
        };
        if !blocks.iter().any(has_export_declarations) {
            parts.push((module.file, b"export {};\n".to_vec()));
        }
        Some(parts)
    }

    fn drop_copies<T>(
        &self,
        declarations: &mut Vec<T>,
        file_of: impl Fn(&T) -> FileId,
        may_be_copy: &dyn Fn(&[u8]) -> bool,
    ) {
        let is_source = |it: &T| !may_be_copy(self.file_path(file_of(it)));
        if declarations.iter().any(is_source) {
            declarations.retain(is_source);
        }
    }

    fn names_declared_by(
        &self,
        file: FileId,
        statement: StmtId,
        block: usize,
        exports_all: bool,
    ) -> Vec<Declared> {
        let hir = self.hir(file);
        let Stmt { kind, start, loc } = hir[statement];
        let modifiers = hir.modifiers_to_flags(hir.stmt_modifiers(statement));
        let is_private = |name: Atom| match kind {
            _ if name == known::default => false,
            StmtKind::ExportNamed(_) | StmtKind::ExportStar { .. } => false,
            _ if modifiers.contains(Flags::EXPORT) => modifiers.contains(Flags::DEFAULT),
            StmtKind::Import(_) | StmtKind::ImportEquals(_) => true,
            _ => !exports_all,
        };
        let meaning = |name: Atom| match kind {
            StmtKind::Import(import) => {
                let import = &hir[import];
                let imported = match import.named.iter().find(|&it| hir[it].local == name) {
                    Some(named) => self.atoms().bytes(hir[named].imported),
                    None if name == import.namespace => b"*",
                    None => b"default",
                };
                cat!(imported, b" from ", self.atoms().bytes(import.spec))
            }
            _ => {
                (hir.text.get(start as usize..loc.end as usize)).map_or(Vec::new(), <[u8]>::to_vec)
            }
        };
        (names_declared_by(hir, statement).into_iter())
            .map(|(name, includes, excludes)| Declared {
                name,
                includes,
                excludes,
                block,
                is_private: is_private(name),
                meaning: meaning(name),
            })
            .collect()
    }

    /// Adds the declarations of the globals that `copied` names, which aren't published: those of the project, and of
    /// the file that names them.
    fn add_globals_named_by(
        &self,
        copied: &mut Vec<Copied>,
        declared: &[Declared],
        may_be_copy: &dyn Fn(&[u8]) -> bool,
    ) {
        let files = self.files();
        let mut seen: Vec<Atom> = Vec::new();
        let mut next = 0;
        while let Some(&Copied {
            file, statement, ..
        }) = copied.get(next)
        {
            next += 1;
            for name in names_used_by(files.hir(file), statement) {
                if seen.contains(&name) {
                    continue;
                }
                seen.push(name);
                let Some(&global) = files.globals.get(name) else {
                    continue;
                };
                let meanings = [SymFlags::VALUE, SymFlags::TYPE, SymFlags::NAMESPACE];
                let is_hidden_by = |local: &Declared| {
                    let has =
                        |it| local.includes.intersects(it) && files.flags(global).intersects(it);
                    local.name == name && meanings.into_iter().any(has)
                };
                let statement_of = |&(of, decl): &(FileId, Decl)| {
                    if of != file && (files.module(of).is_lib || self.is_installed(of)) {
                        return None;
                    }
                    Some((of, self.ambient_statement_of(of, decl)?))
                };
                if !declared.iter().any(is_hidden_by)
                    && let Some(mut statements) = (files.decls_of(global).iter())
                        .map(statement_of)
                        .collect::<Option<Vec<_>>>()
                {
                    self.drop_copies(&mut statements, |it| it.0, may_be_copy);
                    for (file, statement) in statements {
                        if !(copied.iter()).any(|it| (it.file, it.statement) == (file, statement)) {
                            copied.push(Copied {
                                file,
                                statement,
                                block: None,
                                is_exported: false,
                                taken: Vec::new(),
                            });
                        }
                    }
                }
            }
        }
    }

    /// The statement at the top level of `file` that has `decl`, if a declaration file can have it as it is.
    fn ambient_statement_of(&self, file: FileId, decl: Decl) -> Option<StmtId> {
        let hir = self.hir(file);
        if hir.is_js {
            return None;
        }
        let start = self.files().start_of_declaration(file, decl);
        let statement =
            (hir.ids(hir.body)).find(|&it| (hir[it].start..hir[it].loc.end).contains(&start))?;
        let is_ambient = match hir[statement].kind {
            StmtKind::Interface(_) | StmtKind::TypeAlias(_) => true,
            // `declare global`
            StmtKind::Module(it) if !matches!(hir[it].name, ModuleName::Ident(_)) => false,
            _ => (hir.modifiers_to_flags(hir.stmt_modifiers(statement))).contains(Flags::AMBIENT),
        };
        is_ambient.then_some(statement)
    }

    /// Such a statement starts with `export` or `declare`.
    fn write_at_top_level(&self, copied: &Copied, out: &mut Vec<u8>) {
        let hir = self.hir(copied.file);
        let Stmt { kind, start, loc } = hir[copied.statement];
        let text =
            |from: u32, to: u32| hir.text.get(from as usize..to as usize).unwrap_or_default();
        for line in strings::split(text(loc.pos, start), b"\n").map(<[u8]>::trim_ascii) {
            if !line.is_empty() && !line.starts_with(b"/// <") && !line.starts_with(b"#!") {
                let indent: &[u8] = if line.starts_with(b"*") { b" " } else { b"" };
                out.extend(cat!(indent, line, b"\n"));
            }
        }
        if let StmtKind::Import(import) = kind
            && !copied.taken.is_empty()
        {
            let import = &hir[import];
            let is_new = |name: Atom| name.is_some() && !copied.taken.contains(&name);
            let named = (import.named.iter().map(|it| &hir[it]))
                .filter(|it| is_new(it.local))
                .map(|it| text(it.start, it.end));
            let named = named.collect::<Vec<_>>().join(&b", "[..]);
            let name = |it: Atom| self.atoms().bytes(it);
            let bindings = [
                is_new(import.default).then(|| name(import.default).to_vec()),
                is_new(import.namespace).then(|| cat!(b"* as ", name(import.namespace))),
                (!named.is_empty()).then(|| cat!(b"{ ", named, b" }")),
            ];
            let bindings: Vec<Vec<u8>> = bindings.into_iter().flatten().collect();
            let keyword: &[u8] = match import.type_only {
                true => b"import type ",
                false => b"import ",
            };
            let from = text(import.clause_end, loc.end);
            out.extend(cat!(keyword, bindings.join(&b", "[..]), from, b"\n"));
            return;
        }
        let modifiers = hir.modifiers_to_flags(hir.stmt_modifiers(copied.statement));
        let is_named = match kind {
            StmtKind::Module(it) => matches!(hir[it].name, ModuleName::Ident(_)),
            _ => true,
        };
        let modifier: &[u8] = match kind {
            StmtKind::Var(_)
            | StmtKind::Fn(_)
            | StmtKind::Class(_)
            | StmtKind::Interface(_)
            | StmtKind::TypeAlias(_)
            | StmtKind::Enum(_)
            | StmtKind::Module(_)
                if !modifiers.contains(Flags::EXPORT) =>
            {
                match copied.is_exported && is_named {
                    true => b"export ",
                    false if modifiers.contains(Flags::AMBIENT) => b"",
                    false => b"declare ",
                }
            }
            _ => b"",
        };
        out.extend(cat!(modifier, text(start, loc.end), b"\n"));
    }

    /// The names that `import` gets from the declaration file of `file`: `getExportsAndPropertiesOfModule`, without
    /// what is only a type.
    pub fn declared_value_exports(&mut self, file: FileId) -> Vec<Vec<u8>> {
        let files = self.files();
        if !files.module(file).is_module() {
            return Vec::new();
        }
        let module = files.file_symbol(file);
        let atoms = self.atoms();
        let is_written = |name: Atom| {
            name != known::export_equals
                && name != known::prototype
                && !atoms.is_symbol_name(name)
                && !atoms.is_private_symbol_name(name)
        };
        let mut values: Vec<Vec<u8>> = Vec::new();
        for &(name, symbol) in files.exports_of_module(module) {
            if is_written(name)
                && !files.is_type_only_star_export(module, name)
                && self.get_symbol_flags_ex(symbol).intersects(SymFlags::VALUE)
            {
                values.push(atoms.bytes(name).to_vec());
            }
        }
        if files.export(module, known::export_equals).is_none() {
            return values;
        }
        // Its own static members are there. Node doesn't export the ones that it inherits.
        if (files.flags(files.module_value(module))).contains(SymFlags::CLASS) {
            return values;
        }
        let value = self.resolve_external_module_symbol(module);
        let ty = self.type_of_alias_target(value);
        // `shouldTreatPropertiesOfExternalModuleAsExports`
        let is_instance = match *self.data(ty) {
            TypeData::Ref { target, .. } => files.flags(target).contains(SymFlags::CLASS),
            _ => false,
        };
        if self.flags(ty) & tf::PRIMITIVE == 0 && !is_instance && !self.is_array_or_tuple(ty) {
            let ty = self.reduced_apparent_type_as_object(ty);
            let properties = self.members(ty).map(|it| &it.shape().props[..]);
            let names = properties.unwrap_or_default().iter().map(|it| it.name);
            let names = names.filter(|&name| is_written(name));
            values.extend(names.map(|name| atoms.bytes(name).to_vec()));
        }
        values
    }
}

/// A statement that `describe_module` writes.
struct Copied {
    file: FileId,
    statement: StmtId,
    /// `None`: it declares a global.
    block: Option<usize>,
    /// It's in a block that exports all that it declares.
    is_exported: bool,
    /// The names that it declares and that an earlier block has taken.
    taken: Vec<Atom>,
}

struct Declared {
    name: Atom,
    /// As for `declareSymbol`.
    includes: SymFlags,
    excludes: SymFlags,
    block: usize,
    /// Only its block sees it.
    is_private: bool,
    /// Equal for two declarations of the same thing.
    meaning: Vec<u8>,
}

fn names_used_by<'a>(hir: &'a hir::File, statement: StmtId) -> impl Iterator<Item = Atom> + 'a {
    let range = hir[statement].start..hir[statement].loc.end;
    let in_types = (hir.names.iter())
        .filter(|it| !it.is_qualified())
        .map(|it| (it.text, it.pos()));
    // `extends A`, `export default a`
    let in_expressions = hir.exprs.iter().filter_map(|it| match it.kind {
        ExprKind::Ident(name) => Some((name, it.pos)),
        _ => None,
    });
    let in_exports = (hir.exports.iter())
        .filter(|it| !it.has_module_specifier)
        .flat_map(|it| it.items.iter())
        .map(|it| (hir[it].local, hir[it].local_pos));
    (in_types.chain(in_expressions).chain(in_exports))
        .filter(move |it| range.contains(&it.1))
        .map(|it| it.0)
}

/// With `default` for a default export and for `export =`.
fn names_declared_by(hir: &hir::File, statement: StmtId) -> Vec<(Atom, SymFlags, SymFlags)> {
    let anything = (SymFlags::all(), SymFlags::all());
    let (names, (includes, excludes)) = match hir[statement].kind {
        StmtKind::Var(declarations) => {
            let mut bound = Vec::new();
            for declaration in declarations.iter() {
                hir::names_bound_by(hir, hir[declaration].pat, &mut bound);
            }
            let names = bound.into_iter().map(|it| it.0).collect();
            (names, (SymFlags::VARIABLE, SymFlags::VALUE))
        }
        StmtKind::Fn(it) => (
            vec![hir[it].name],
            (SymFlags::FUNCTION, SymFlags::FUNCTION_EXCLUDES),
        ),
        StmtKind::Class(it) => (
            vec![hir[it].name],
            (SymFlags::CLASS, SymFlags::CLASS_EXCLUDES),
        ),
        StmtKind::Interface(it) => (
            vec![hir[it].name],
            (SymFlags::INTERFACE, SymFlags::INTERFACE_EXCLUDES),
        ),
        StmtKind::TypeAlias(it) => (
            vec![hir[it].name],
            (SymFlags::TYPE_ALIAS, SymFlags::TYPE_ALIAS_EXCLUDES),
        ),
        StmtKind::Enum(it) => (
            vec![hir[it].name],
            (SymFlags::REGULAR_ENUM, SymFlags::REGULAR_ENUM_EXCLUDES),
        ),
        StmtKind::Module(it) => match hir[it].name {
            ModuleName::Ident(name) => {
                (vec![name], (SymFlags::NAMESPACE_MODULE, SymFlags::empty()))
            }
            _ => (Vec::new(), anything),
        },
        StmtKind::Import(it) => {
            let named = hir[it].named.iter().map(|named| hir[named].local);
            let names = named.chain([hir[it].default, hir[it].namespace]);
            (names.collect(), anything)
        }
        StmtKind::ImportEquals(it) => (vec![hir[it].name], anything),
        StmtKind::ExportNamed(it) => {
            let names = hir[it].items.iter().map(|item| hir[item].exported);
            (names.collect(), anything)
        }
        StmtKind::ExportStar { alias, .. } => (vec![alias], anything),
        StmtKind::ExportDefault(_) | StmtKind::ExportAssign(_) => (vec![known::default], anything),
        _ => (Vec::new(), anything),
    };
    let is_default =
        (hir.modifiers_to_flags(hir.stmt_modifiers(statement))).contains(Flags::DEFAULT);
    (names.into_iter())
        .filter(|name| name.is_some())
        .map(|name| (name, includes, excludes))
        .chain(is_default.then_some((known::default, anything.0, anything.1)))
        .collect()
}
