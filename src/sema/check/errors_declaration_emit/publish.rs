//! What `--dts` asks about a declaration file to write it to another place than `tsc` would, next to a bundle.

use std::ops::Range;

use super::super::print::{ANY_LENGTH, IGNORE_ERRORS, to_valid_utf8};
use super::*;
use crate::atom::Interner;
use crate::program::{ImportAttribute, ImportAttributes};
use crate::resolve::{
    contains_path, join, mangle_scoped, output_declaration_file_name, split_package_name,
};
use crate::util::FxHashSet;

/// What a module specifier of a declaration file names.
pub enum DeclaredImport<'p> {
    /// A file that has a declaration file, or is one: of the project, or of a package that is in the bundle.
    File(FileId),
    /// A JSON file, as a module.
    Json(Sym),
    /// `declare module "*.txt"` or `declare module "name"`, and that name.
    Ambient(Sym, &'p [u8]),
    /// A package, installed or not. `Some`: the specifier names a file of it in a way that only this project can
    /// follow, and this one names it through `node_modules`.
    Package(Option<Vec<u8>>, Dependency),
    /// A path, a `#name` or what is bundled, which leads to no file with types.
    Unresolved,
}

/// Whether those who install the package have what a [`DeclaredImport::Package`] names.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Dependency {
    /// Nothing says that they don't.
    Assumed,
    /// Its types are installed here and nothing else of it is imported, so nothing is bundled, and no field of
    /// `package.json` installs it with the package.
    Unlisted {
        /// Its types are those of the `@types` package for it.
        has_types_package: bool,
        /// The file doesn't have the specifier: the emit wrote it for a type that it inferred.
        is_inferred: bool,
    },
}

/// Why a specifier is [`DeclaredImport::Unresolved`].
pub enum Untyped {
    /// It names JavaScript of the project, at this path.
    Source(Vec<u8>),
    /// It names JavaScript of the installed package whose name it starts with.
    Package,
    /// `declare module "name";` in the file of the project at this path, and that name.
    Shorthand(Vec<u8>, Vec<u8>),
    /// `declare module "*.a";` in an installed package.
    InstalledShorthand,
    /// `with { type: "text" }` makes another value of it than its own types say.
    Loaded,
    Unknown,
}

/// Where the JavaScript gets what a module specifier names, wherever `paths` has its types.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Linkage {
    Bundled,
    /// From a package: the specifier stays an import.
    External,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum ExportKind {
    Type,
    /// By `export type *`.
    ValueAsType,
    ConstEnum,
    /// A statement of the file has its name.
    OwnValue,
    /// By `export *`.
    ValueOfProject,
    ValueOfPackage,
    /// Of the value of `export =`.
    Property,
}

/// How a declaration file gets a global that isn't published.
pub enum NamedGlobal<'p> {
    /// `describe_globals` exports it for this file.
    Import(FileId, &'p [u8]),
    Reference(FileId),
}

/// What [`Checker::resolve_declared_import`] asks about the whole program. Nothing drops a `Program`, so it's in the arena.
pub(in crate::check) struct Published<'s> {
    /// The `package.json` of each package that is built.
    manifests: &'s [&'s Json],
    /// `Module::package_json_directory` of each file that a file of the project imports. Sorted.
    imported: &'s [Atom],
}

/// True if a field of the `package.json` installs the package that `specifier` names, or its types, with the package.
fn lists_as_dependency(manifest: &Json, specifier: &[u8]) -> bool {
    let fields = [
        &b"dependencies"[..],
        b"peerDependencies",
        b"optionalDependencies",
    ];
    let name = split_package_name(specifier).0;
    let types = cat!(b"@types/", mangle_scoped(name));
    (fields.into_iter())
        .filter_map(|field| manifest.get(field))
        .any(|it| it.get(name).or_else(|| it.get(&types)).is_some())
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

    fn file_at(&self, path: &[u8]) -> Option<FileId> {
        self.files().by_path.get(path)
    }

    pub fn is_module_at(&self, path: &[u8]) -> bool {
        (self.file_at(path)).is_some_and(|it| self.files().module(it).is_module())
    }

    pub fn has_exports_at(&self, path: &[u8]) -> bool {
        let files = self.files();
        let module = (self.file_at(path)).filter(|&it| files.module(it).is_module());
        module.is_some_and(|it| {
            files.module(it).facts.has_export_stars
                || files.each_export(files.file_symbol(it)).len() > 0
        })
    }

    /// True if a file has `declare module "name"`.
    pub fn is_ambient_module(&self, name: &[u8]) -> bool {
        let files = self.files();
        (files.atoms.lookup(name)).is_some_and(|it| files.try_find_ambient_module(it).is_some())
    }

    /// The text of a declaration file, which is written as it is.
    pub fn file_text(&self, file: FileId) -> Option<&'p [u8]> {
        let module = self.files().module(file);
        let is_own = module.facts.kind == FileKind::Declaration
            && !module.is_lib()
            && self.source_path(file) == module.file_name();
        is_own.then(|| &self.hir(file).text[..])
    }

    /// `is_from_external_library`, which is false for a file that `files`, `include` or a `/// <reference path>` names.
    pub fn is_installed(&self, file: FileId) -> bool {
        let files = self.files();
        let module = files.module(file);
        if files.is_in_node_modules(module.file_name()) {
            return module.is_from_external_library
                || matches!(module.facts.kind, FileKind::Declaration | FileKind::Json);
        }
        // A workspace links the package that's being built into `node_modules` too.
        let name = || (self.package_json_field(file, b"name")).and_then(Json::as_str);
        let is_built = |name| (files.options.build_files.packages.iter()).any(|it| it == name);
        module.is_from_external_library && !name().is_some_and(is_built)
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
            DeclaredImport::Ambient(module, _) => module,
            DeclaredImport::Json(_) => return true,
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

    /// What follows the name of the package that `file` is in, if `specifier` starts with that.
    fn subpath_of_own_package<'a>(&self, file: FileId, specifier: &'a [u8]) -> Option<&'a [u8]> {
        let (name, subpath) = split_package_name(specifier);
        ((self.package_json_field(file, b"name")).and_then(Json::as_str) == Some(name))
            .then_some(subpath)
    }

    /// Without `exports`, the name of a package only resolves once it's installed.
    fn file_of_own_package(&self, file: FileId, specifier: &[u8]) -> Option<FileId> {
        let subpath = self.subpath_of_own_package(file, specifier)?;
        let types = [&b"types"[..], b"typings"].into_iter();
        let types = (types.filter_map(|it| self.package_json_field(file, it)?.as_str()))
            .filter(|_| subpath.is_empty())
            .map(<[u8]>::to_vec);
        let path = |end: &[u8]| cat!(b"./", subpath, end);
        (types.chain([path(b".d.ts"), path(b"/index.d.ts")]))
            .find_map(|it| self.file_at(&join(self.package_json_directory(file), &it)))
    }

    /// True if `specifier` has the name of a package that is installed with the one that `file` is in, or its types are.
    pub fn names_a_dependency(&self, file: FileId, specifier: &[u8]) -> bool {
        let package_jsons = &self.files().package_jsons;
        (package_jsons.get(self.package_json_directory(file)))
            .is_some_and(|it| lists_as_dependency(it, specifier))
    }

    fn published(&self) -> &'p Published<'s> {
        self.p.published.get_or_init(|| {
            let files = self.files();
            let built = &files.options.build_files.packages;
            let is_built = |manifest: &Json| {
                let name = manifest.get(b"name").and_then(Json::as_str);
                name.is_some_and(|name| !name.is_empty() && built.iter().any(|it| it == name))
            };
            let manifests = files.package_jsons.iter();
            let manifests = manifests
                .filter(|(directory, it)| !files.is_in_node_modules(directory) && is_built(it));
            let manifests: Vec<&'s Json> = manifests.map(|(_, &it)| it).collect();
            let of_project =
                (0..files.modules.len() as u32).filter(|&it| !self.is_installed(FileId(it)));
            let imported = of_project.flat_map(|it| files.modules[it as usize].imports.values());
            let mut imported: Vec<Atom> =
                (imported.map(|&it| files.module(it).package_json_directory)).collect();
            imported.shared_sort_unstable_by_key(|it| it.0);
            imported.dedup();
            let arena = self.p.session.arena();
            Published {
                manifests: arena.alloc_slice_copy(&manifests),
                imported: arena.alloc_slice_copy(&imported),
            }
        })
    }

    /// The specifiers of `file`, and those that the emit made up for it, which its declaration file has in another
    /// form: that form, and the specifier. The emit writes `./App.js` for `./App.vue` if a content mapper says that the
    /// one is built to the other. Sorted.
    pub fn rewritten_specifiers(&self, file: FileId) -> Vec<(Vec<u8>, Vec<u8>)> {
        let options = &self.files().options;
        if options.content_mapper_extension_rewrites.is_empty() {
            return Vec::new();
        }
        let written = self.hir(file).specifier_uses.iter();
        let written = written.map(|it| self.atoms().bytes(it.spec));
        let generated = self.emit_resolver_links.specifiers.iter();
        let generated = generated.filter(|(key, _)| key.1 == file);
        let all = written.chain(generated.map(|(_, (text, _))| &text[..]));
        let importing_file = Some(self.files().module(file).file_name());
        let rewrite = |it: &[u8]| options.rewritten_module_specifier(importing_file, it);
        let mut rewritten: Vec<(Vec<u8>, Vec<u8>)> = all
            .filter_map(|it| Some((rewrite(it)?, it.to_vec())))
            .collect();
        rewritten.shared_sort_unstable();
        rewritten.dedup();
        rewritten
    }

    /// `specifier` is in `file`, or in text that was printed for `file` since it was checked: as it was, if it's one of
    /// the `rewritten_specifiers`. `owner`: the file of the project that leads to `file`.
    pub fn resolve_declared_import(
        &self,
        (file, owner): (FileId, FileId),
        (specifier, attributes): (&[u8], &[(&[u8], &[u8])]),
        kind: SpecifierKind,
        specified_mode: ResolutionMode,
        linkage: Option<Linkage>,
    ) -> DeclaredImport<'p> {
        let files = self.files();
        let mode = match kind {
            SpecifierKind::Require => files.mode_of_require(file),
            _ => files.mode_of_import(file, specified_mode),
        };
        let atom = files.atoms.lookup(specifier).unwrap_or(Atom::NONE);
        let is_local = is_relative(specifier) || specifier.starts_with(b"#");
        let is_bundled = is_local || linkage == Some(Linkage::Bundled);
        let is_dependency = !is_local && self.names_a_dependency(owner, specifier);
        let without_file = match is_bundled && (!is_dependency || kind == SpecifierKind::SideEffect)
        {
            true => DeclaredImport::Unresolved,
            false => DeclaredImport::Package(None, Dependency::Assumed),
        };
        // No loader runs for an external package, so the attributes don't change its types.
        let is_left_out = linkage == Some(Linkage::External) && !is_relative(specifier);
        let attributes = (attributes.iter())
            .filter(|_| !is_left_out || kind == SpecifierKind::SideEffect)
            .filter_map(|(name, value)| {
                let (name, value) = (files.atoms.lookup(name)?, files.atoms.lookup(value));
                Some(ImportAttribute { name, value })
            });
        let attributes: ImportAttributes = attributes.collect();
        let is_external = !is_local
            && linkage == Some(Linkage::External)
            && self.subpath_of_own_package(owner, specifier).is_none();
        let as_ambient = |module: Sym| {
            let (_, _, name) = self.ambient_blocks(module).next()?;
            let mut declaring = self.ambient_blocks(module).map(|it| it.0);
            // `node:fs`, and `virtual:routes` of a framework, which the application has too.
            let stays = match strings::contains_char(name, b'*') {
                true => is_external || !is_bundled && declaring.all(|it| self.is_installed(it)),
                false => declaring.any(|it| self.is_installed(it)),
            };
            Some(match kind {
                // No file is loaded for it, so it declares no globals.
                SpecifierKind::SideEffect if strings::contains_char(name, b'*') => {
                    DeclaredImport::Unresolved
                }
                SpecifierKind::SideEffect => return None,
                _ if stays => DeclaredImport::Package(None, Dependency::Assumed),
                _ if files.is_shorthand_ambient_module_symbol(module) => DeclaredImport::Unresolved,
                _ => DeclaredImport::Ambient(module, name),
            })
        };
        // TypeScript prefers `declare module "*" with { type: "text" }` to the file that the specifier names.
        if !attributes.is_empty()
            && kind != SpecifierKind::SideEffect
            && let Some(module) = files.module_of_specifier_with(file, atom, mode, &attributes)
            && !files.attributes_of_module(module).is_empty()
            && let Some(ambient) = as_ambient(module)
        {
            return ambient;
        }
        if let Some(ambient) = files.try_find_ambient_module(atom) {
            // `import("*.txt")` names the pattern itself.
            return as_ambient(ambient).unwrap_or(without_file);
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
        let target = imported.copied().or_else(generated);
        // The conditions can lead to the types that another tool wrote for another format.
        let of_own_package = (self.file_of_own_package(file, specifier))
            .filter(|_| target.is_none_or(|it| self.file_text(it).is_some()));
        let Some(target) = of_own_package.or(target) else {
            let module = files.module_of_specifier_with(file, atom, mode, &attributes);
            return module.and_then(as_ambient).unwrap_or(without_file);
        };
        if is_external {
            return DeclaredImport::Package(None, Dependency::Assumed);
        }
        let as_file = match files.module(target).facts.kind {
            FileKind::Json if kind == SpecifierKind::SideEffect => DeclaredImport::Unresolved,
            FileKind::Json => DeclaredImport::Json(files.file_symbol(target)),
            _ => {
                let module = files.module(target);
                let beside = output_declaration_file_name(module.file_name(), None);
                let beside = beside.filter(|it| module.facts.kind.is_js() && self.is_module_at(it));
                DeclaredImport::File(beside.and_then(|it| self.file_at(&it)).unwrap_or(target))
            }
        };
        if !self.is_installed(target) {
            return as_file;
        }
        if is_dependency && files.options.paths.is_empty() {
            return DeclaredImport::Package(None, Dependency::Assumed);
        }
        let path = files.module(target).file_name();
        let real = (path.to_vec(), false);
        // A package can declare a pattern, and what it imports is named from outside.
        let mut paths = self.paths_through_links(path, std::slice::from_ref(&real), b"");
        paths.push(real);
        let name = (paths.iter())
            .map(|it| self.try_get_module_name_as_node_module((&it.0, false), file, mode, true))
            .find(|name| !name.is_empty() && !strings::contains(name, b"/node_modules/"));
        let follows_bundle = is_bundled || self.is_installed(file);
        let is_left_out = !is_dependency
            && follows_bundle
            && !(name.as_ref()).is_some_and(|it| self.names_a_dependency(owner, it));
        if is_left_out {
            return as_file;
        }
        let name = name.filter(|it| split_package_name(it).0 != split_package_name(specifier).0);
        // With `--packages=external`, the user leaves every package to those who install this one.
        let can_be_unlisted = linkage.is_none()
            && !is_dependency
            && !follows_bundle
            && !files.options.build_files.are_packages_external
            && self.subpath_of_own_package(owner, specifier).is_none();
        if !can_be_unlisted {
            return DeclaredImport::Package(name, Dependency::Assumed);
        }
        let is_written = |it: &SpecifierUse| {
            it.kind == SpecifierKind::ImportType && self.atoms().bytes(it.spec) == specifier
        };
        let is_inferred = kind == SpecifierKind::ImportType
            && !self.hir(file).specifier_uses.iter().any(is_written);
        let published = self.published();
        // A dependency installs the packages that only its own types name.
        let package = files.module(target).package_json_directory;
        if is_inferred
            && (published
                .imported
                .binary_search_by_key(&package.0, |it| it.0))
            .is_err()
        {
            return DeclaredImport::Package(name, Dependency::Assumed);
        }
        // A package that is built can have the code of another package of its workspace.
        let named = name.as_deref().unwrap_or(specifier);
        let is_listed = |it: &&Json| lists_as_dependency(it, named);
        if (name.as_ref()).is_some_and(|it| self.names_a_dependency(owner, it))
            || published.manifests.iter().any(is_listed)
        {
            return DeclaredImport::Package(name, Dependency::Assumed);
        }
        // A workspace can link one that it has itself.
        let types_of = self
            .package_json_field(target, b"name")
            .and_then(Json::as_str);
        let unlisted = Dependency::Unlisted {
            has_types_package: types_of.is_some_and(|it| it.starts_with(b"@types/"))
                || strings::contains(path, b"/node_modules/@types/"),
            is_inferred,
        };
        DeclaredImport::Package(name, unlisted)
    }

    pub fn why_untyped(&self, file: FileId, specifier: &[u8]) -> Untyped {
        let files = self.files();
        let atom = files.atoms.lookup(specifier).unwrap_or(Atom::NONE);
        let ambient = (files.module_of_specifier(file, atom))
            .filter(|&it| files.is_shorthand_ambient_module_symbol(it));
        if let Some((by, _, name)) = ambient.and_then(|it| self.ambient_blocks(it).next()) {
            return match self.is_installed(by) {
                true => Untyped::InstalledShorthand,
                false => Untyped::Shorthand(self.file_path(by).to_vec(), name.to_vec()),
            };
        }
        let module = files.module(file);
        let Some(index) = module.untyped_imports.iter().position(|it| it.0 == atom) else {
            return Untyped::Unknown;
        };
        let (path, package) = module.untyped_import_files[index];
        let (path, package) = (
            files.atoms.bytes(path),
            package.map(|it| files.atoms.bytes(it)),
        );
        // A workspace links its packages into `node_modules`.
        let directory = self.package_json_directory(file);
        let own_name = (self.package_json_field(file, b"name")).and_then(Json::as_str);
        let is_own = (package.is_none() || package == own_name)
            && !files.is_in_node_modules(path)
            && (is_relative(specifier) || contains_path(directory, path, files.case_sensitivity));
        match package {
            _ if is_own => Untyped::Source(path.to_vec()),
            Some(name) if name == split_package_name(specifier).0 => Untyped::Package,
            _ => Untyped::Unknown,
        }
    }

    /// The text of `file`, and where it has `specifier`, unless a content mapper generated the text.
    pub fn find_specifier(&self, file: FileId, specifier: &[u8]) -> (&'p [u8], Vec<u32>) {
        let hir = self.hir(file);
        let is_written = self.files().module(file).content_mapped.is_none();
        let uses = (hir.specifier_uses.iter())
            .filter(|it| is_written && self.atoms().bytes(it.spec) == specifier);
        (&hir.text[..], uses.map(|it| it.pos).collect())
    }

    /// The file that `/// <reference path="reference" />` or `types="./reference"` names in `file`, or in the
    /// declaration file emitted for it.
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
        target.filter(|&target| !self.is_installed(target) || self.is_installed(file))
    }

    /// The declarations of `module` that don't augment it, and its name.
    fn ambient_blocks(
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
            (strings::contains_char(name, b'*') || !files.module(file).is_module())
                .then_some((file, block, name))
        })
    }

    /// True if `module` is what a pattern declares, and what `declare module "./a.txt"` adds for that name.
    pub fn is_augmented_match(&self, module: Sym) -> bool {
        self.files().decls_of(module).len() > self.ambient_blocks(module).count()
    }

    /// `{ type: "css" }` for `declare module "*" with { type: "css" }`
    pub fn attributes_of_pattern(&self, module: Sym) -> &'p [u8] {
        let attributes = self.files().attributes_type_literal_of_module(module);
        let text = attributes.and_then(|(file, node)| {
            let hir = self.hir(file);
            hir.text.get(hir[node].pos as usize..hir[node].end as usize)
        });
        text.unwrap_or_default()
    }

    /// A declaration file for a `DeclaredImport::Json` or a `DeclaredImport::Ambient`, in parts. The specifiers of a part
    /// are those of its file. `None`: each block is a scope, and in one file a name would mean something else.
    pub fn describe_module(&mut self, module: Sym) -> Option<Vec<(FileId, Vec<u8>)>> {
        let files = self.files();
        if files.module(module.file).facts.kind == FileKind::Json {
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
        let mut blocks: Vec<_> = self.ambient_blocks(module).collect();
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
                        block: index,
                        is_exported: exports_all,
                        taken: taken.iter().map(|it| it.name).collect(),
                    });
                }
                dropped.extend(taken);
            }
        }
        let means_the_same = |block: usize, name: Atom| {
            let own = (dropped.iter()).find(|it| it.block == block && it.name == name);
            let mut others = (declared.iter()).filter(|it| it.block != block && it.name == name);
            others.all(|other| match own {
                Some(own) => !own.is_private && !other.is_private || own.meaning == other.meaning,
                None => !other.is_private,
            })
        };
        let exports = dropped.iter().filter(|it| !it.is_private);
        let used = (copied.iter()).flat_map(|it| {
            let hir = files.hir(it.file);
            let range = hir[it.statement].start..hir[it.statement].loc.end;
            names_used_in(hir, &hir.text, range).map(|name| (it.block, name))
        });
        if !(exports.map(|it| (it.block, it.name)).chain(used))
            .all(|(block, name)| means_the_same(block, name))
        {
            return None;
        }
        let mut parts = self.write_in_parts(&copied);
        let has_export_declarations = |&(file, block, _): &(FileId, ModuleId, &[u8])| {
            has_export_declarations(files.hir(file), files.hir(file)[block].body)
        };
        if !blocks.iter().any(has_export_declarations) {
            parts.push((module.file, b"export {};\n".to_vec()));
        }
        Some(parts)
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

    fn write_in_parts(&self, copied: &[Copied]) -> Vec<(FileId, Vec<u8>)> {
        let parts = copied.chunk_by(|a, b| a.file == b.file).map(|of_file| {
            let mut text = Vec::new();
            for statement in of_file {
                self.write_at_top_level(statement, &mut text);
            }
            (of_file[0].file, text)
        });
        parts.collect()
    }

    /// The globals that the declaration file `parsed` names, if only the project or one of the files that it's `from`
    /// declares them.
    pub fn globals_named_by(
        &self,
        (parsed, text): (&hir::File, &[u8]),
        atoms: &Interner<'_>,
        (from, own): (&[FileId], Option<FileId>),
    ) -> Vec<NamedGlobal<'p>> {
        let files = self.files();
        let top_level = parsed.ids(parsed.body);
        let declared: Vec<_> = (top_level.flat_map(|it| names_declared_by(parsed, it))).collect();
        let mut used: Vec<Atom> = names_used_in(parsed, text, 0..u32::MAX).collect();
        used.shared_sort_unstable_by_key(|&it| atoms.bytes(it));
        used.dedup();
        let mut named = Vec::new();
        for used in used {
            let name = files.atoms.lookup(atoms.bytes(used)).unwrap_or(Atom::NONE);
            let Some(&global) = files.globals.get(name) else {
                continue;
            };
            let meanings = [SymFlags::VALUE, SymFlags::TYPE, SymFlags::NAMESPACE];
            let is_hidden_by = |local: &(Atom, SymFlags, SymFlags)| {
                let has = |it| local.1.intersects(it) && files.flags(global).intersects(it);
                local.0 == used && meanings.into_iter().any(has)
            };
            let declaring: Vec<FileId> = files.decls_of(global).iter().map(|it| it.0).collect();
            let is_elsewhere = |it: &FileId| {
                files.module(*it).is_lib() || self.is_installed(*it) && !from.contains(it)
            };
            if declared.iter().any(is_hidden_by) || declaring.iter().any(is_elsewhere) {
                continue;
            }
            // An import would make a module of a script.
            if parsed.has_module_syntax
                && !declared.iter().any(|it| it.0 == used)
                && let Some([(first, _), ..]) = self.statements_of_global(global).as_deref()
            {
                named.push(NamedGlobal::Import(*first, files.atoms.bytes(name)));
            } else {
                let others = declaring.into_iter().filter(|&it| Some(it) != own);
                named.extend(
                    (others.filter(|&it| !self.hir(it).is_js())).map(NamedGlobal::Reference),
                );
            }
        }
        named
    }

    /// A module that exports the globals which `file` is the first to declare, in parts like `describe_module`.
    pub fn describe_globals(&self, file: FileId) -> Vec<(FileId, Vec<u8>)> {
        let (files, hir) = (self.files(), self.hir(file));
        let mut copied: Vec<Copied> = Vec::new();
        for (name, ..) in hir.ids(hir.body).flat_map(|it| names_declared_by(hir, it)) {
            let global = files.globals.get(name);
            let statements = global.and_then(|&it| self.statements_of_global(it));
            let statements = statements.filter(|it| it.first().map(|it| it.0) == Some(file));
            for (file, statement) in statements.into_iter().flatten() {
                if !(copied.iter()).any(|it| (it.file, it.statement) == (file, statement)) {
                    copied.push(Copied {
                        file,
                        statement,
                        block: 0,
                        is_exported: true,
                        taken: Vec::new(),
                    });
                }
            }
        }
        self.write_in_parts(&copied)
    }

    fn statements_of_global(&self, global: Sym) -> Option<Vec<(FileId, StmtId)>> {
        let declarations = self.files().decls_of(global);
        let is_copied = |it: FileId| it == declarations[0].0 || !self.is_installed(it);
        (declarations.iter())
            .map(|&(file, decl)| Some((file, self.ambient_statement_of(file, decl)?)))
            .map(|it| it.filter(|it| is_copied(it.0)))
            .collect()
    }

    /// The statement at the top level of `file` that has `decl`, if a declaration file can have it as it is.
    fn ambient_statement_of(&self, file: FileId, decl: Decl) -> Option<StmtId> {
        let hir = self.hir(file);
        if hir.is_js() {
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

    /// The properties of `module.exports` of the CommonJS file at `path`, if they're known.
    pub fn properties_assigned_at(&mut self, path: &[u8]) -> Option<Vec<Vec<u8>>> {
        let file = (self.file_at(path)).filter(|&it| self.files().module(it).is_commonjs())?;
        let value = self.resolve_external_module_symbol(self.files().file_symbol(file));
        let ty = self.type_of_alias_target(value);
        let names = self.declared_exports(file).into_iter().map(|it| it.0);
        (self.flags(ty) & tf::ANY == 0).then(|| names.collect())
    }

    /// True if `export * from` can't have what `imported` exports (TS2498).
    pub fn has_export_assignment(&self, imported: &DeclaredImport<'_>) -> bool {
        let files = self.files();
        let module = match *imported {
            DeclaredImport::File(it) if files.module(it).is_module() => files.file_symbol(it),
            DeclaredImport::Ambient(module, _) => module,
            DeclaredImport::Json(_) => return true,
            _ => return false,
        };
        files.export(module, known::export_equals).is_some()
    }

    /// By `stripInternal`.
    fn is_stripped(&self, symbol: Sym) -> bool {
        let files = self.files();
        let is_kept = |&(file, decl): &(FileId, Decl)| {
            let start = files.start_of_declaration(file, decl);
            let mut around =
                (self.hir(file).stmts.iter()).filter(|it| (it.start..it.loc.end).contains(&start));
            self.file_text(file).is_some()
                || !around.any(|it| self.should_strip_internal(file, it.loc.pos))
        };
        let declarations = files.decls_of(symbol);
        files.options.strips_internal_declarations
            && !declarations.is_empty()
            && !declarations.iter().any(is_kept)
    }

    /// The names that `import` gets from the declaration file of `file`.
    pub fn declared_exports(&mut self, file: FileId) -> Vec<(Vec<u8>, ExportKind)> {
        match self.files().module(file).is_module() {
            true => self.exports_and_properties(self.files().file_symbol(file)),
            false => Vec::new(),
        }
    }

    /// `getExportsAndPropertiesOfModule`
    pub fn exports_and_properties(&mut self, module: Sym) -> Vec<(Vec<u8>, ExportKind)> {
        let (files, atoms) = (self.files(), self.atoms());
        let is_written = |name: Atom| {
            name != known::export_equals
                && name != known::prototype
                && !atoms.is_symbol_name(name)
                && !atoms.is_private_symbol_name(name)
        };
        let mut exports: Vec<(Vec<u8>, ExportKind)> = Vec::new();
        let resolved = files.exports_of_module(module);
        let has_export_equals = files.export(module, known::export_equals).is_some();
        // `module.exports.a = 1`
        let added = (files.each_export(module))
            .filter(|it| has_export_equals && !resolved.iter().any(|other| other.0 == it.0));
        for (name, symbol) in (resolved.iter().copied().chain(added)).filter(|it| is_written(it.0))
        {
            if self.is_stripped(symbol) {
                continue;
            }
            let flags = self.get_symbol_flags_ex(symbol);
            let kind = if !flags.intersects(SymFlags::VALUE) {
                ExportKind::Type
            } else if files.is_type_only_star_export(module, name) {
                ExportKind::ValueAsType
            } else if flags.contains(SymFlags::CONST_ENUM) && flags != SymFlags::all() {
                ExportKind::ConstEnum
            } else if files.flags(symbol).intersects(SymFlags::CLASS_MEMBER) {
                ExportKind::Property
            } else if symbol.file == module.file {
                ExportKind::OwnValue
            } else if files.module(symbol.file).is_module() && !self.is_installed(symbol.file) {
                ExportKind::ValueOfProject
            } else {
                ExportKind::ValueOfPackage
            };
            exports.push((atoms.bytes(name).to_vec(), kind));
        }
        if !has_export_equals {
            return exports;
        }
        // Node has no values for the static members that it inherits, and only a namespace lets TypeScript import them.
        let flags = files.flags(files.module_value(module));
        if flags.contains(SymFlags::CLASS) && flags.intersects(SymFlags::MODULE) {
            return exports;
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
            let names = names.filter(|&it| is_written(it)).map(|it| atoms.bytes(it));
            let values = exports.iter().filter(|it| it.1 != ExportKind::Type);
            let values: FxHashSet<&[u8]> = values.map(|it| &it.0[..]).collect();
            let added: Vec<&[u8]> = names.filter(|it| !values.contains(it)).collect();
            let replaced: FxHashSet<&[u8]> = added.iter().copied().collect();
            exports.retain(|it| !replaced.contains(&it.0[..]));
            exports.extend((added.iter()).map(|it| (it.to_vec(), ExportKind::Property)));
        }
        exports
    }
}

/// A statement that `describe_module` or `describe_globals` writes.
struct Copied {
    file: FileId,
    statement: StmtId,
    block: usize,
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

fn names_used_in<'a>(
    hir: &'a hir::File,
    text: &'a [u8],
    range: Range<u32>,
) -> impl Iterator<Item = Atom> + 'a {
    let in_types = (hir.names.iter())
        .filter(|it| !it.is_qualified())
        // `import("a").b`
        .filter(|it| text.get((it.pos() as usize).wrapping_sub(1)) != Some(&b'.'))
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
pub fn names_declared_by(hir: &hir::File, statement: StmtId) -> Vec<(Atom, SymFlags, SymFlags)> {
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
