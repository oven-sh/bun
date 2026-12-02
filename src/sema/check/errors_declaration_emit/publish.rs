//! What `--dts` asks about a declaration file to write it to another place than `tsc` would, next to a bundle.

use super::super::print::{ANY_LENGTH, IGNORE_ERRORS, to_valid_utf8};
use super::*;
use crate::resolve::{best_pattern, join, mangle_scoped, parent_directory, split_package_name};
use crate::util::FxHashSet;

mod assigned;
mod describe;
mod exports;
mod globals;

pub use exports::{ExportedName, ImportedView, ModuleExports, TypeParameters, ValueOrigin};
pub(in crate::check) use globals::Bundles;
pub use globals::{Addition, DeclaredGlobal, javascript_typed_by};

/// What a module specifier of a declaration file names.
pub enum DeclaredImport<'p> {
    /// A file that has a declaration file, or is one: of the project, or of a package that is in the bundle.
    File(FileId),
    Json(Sym),
    /// `declare module "*.txt"` or `declare module "name"`, and that name.
    Ambient(Sym, &'p [u8]),
    Package {
        /// The specifier names a file of it in a way that only this project can follow, and this one names it through
        /// `node_modules`.
        name: Option<Vec<u8>>,
        module: Option<Sym>,
    },
    /// All that it exports is `any`.
    Untyped,
}

/// Where a specifier is written.
#[derive(Clone, Copy)]
pub struct Importer<'a> {
    /// It's in this file, or in text that was printed for it since it was checked.
    pub file: FileId,
    /// The packages that are installed with the one that the build writes.
    pub dependencies: &'a FxHashSet<Vec<u8>>,
}

impl Importer<'_> {
    /// True if `specifier` has the name of a dependency, or of a package that a dependency has the types of.
    fn names_a_dependency(self, specifier: &[u8]) -> bool {
        let name = split_package_name(specifier).0;
        self.dependencies.contains(name)
            || (self.dependencies).contains(&cat!(b"@types/", mangle_scoped(name)))
    }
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

    pub fn file_at(&self, path: &[u8]) -> Option<FileId> {
        self.files().by_path.get(path)
    }

    /// The text of a declaration file, which is written as it is.
    pub fn file_text(&self, file: FileId) -> Option<&'p [u8]> {
        let module = self.files().module(file);
        let is_own = module.facts.kind == FileKind::Declaration
            && !module.is_lib
            && self.source_path(file) == module.file_name();
        is_own.then(|| &self.hir(file).text[..])
    }

    /// `is_from_external_library`, which is false for a file that `files`, `include` or a `/// <reference path>` names.
    pub fn is_installed(&self, file: FileId) -> bool {
        let files = self.files();
        let module = files.module(file);
        module.is_from_external_library || files.is_in_node_modules(module.file_name())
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

    /// False if the `package.json` that the build writes leads `specifier` to one file, or to none.
    pub fn can_depend_on_conditions(&self, specifier: &[u8]) -> bool {
        let own = &self.files().options.build_files.own_package;
        own.name != split_package_name(specifier).0
            || own.export(specifier).is_some_and(|it| it.has_conditions)
    }

    pub fn can_name_file_in_dependency(&self, specifier: &[u8]) -> bool {
        let build = &self.files().options.build_files;
        let mut flexible = build.own_package.flexible_peers.iter();
        build.scripts_become_modules && flexible.all(|it| it != split_package_name(specifier).0)
    }

    /// The name of the directory in `node_modules` that has `file`.
    fn package_of(&self, file: FileId) -> Option<Vec<u8>> {
        (self.path_in_node_modules(file)).map(|it| split_package_name(&it).0.to_vec())
    }

    /// `package_of`, but `a` for `@types/a`.
    pub fn package_typed_by(&self, file: FileId) -> Option<Vec<u8>> {
        let package = self.package_of(file)?;
        Some(match package.strip_prefix(b"@types/") {
            Some(mangled) => match strings::split_once(mangled, b"__") {
                Some((scope, name)) => cat!(b"@", scope, b"/", name),
                None => mangled.to_vec(),
            },
            None => package,
        })
    }

    fn path_in_node_modules(&self, file: FileId) -> Option<Vec<u8>> {
        let path = self.file_path(file);
        let real = (path.to_vec(), false);
        let mut paths = self.paths_through_links(path, std::slice::from_ref(&real), b"");
        paths.push(real);
        paths.iter().find_map(|(path, _)| {
            let at = strings::last_index_of(path, b"/node_modules/")? + b"/node_modules/".len();
            Some(path[at..].to_vec())
        })
    }

    /// The package that has the types of `module`, if it's no dependency.
    pub fn missing_dependency(&self, importer: Importer<'_>, module: Sym) -> Option<Vec<u8>> {
        (self.package_of(module.file)).filter(|it| !importer.dependencies.contains(it))
    }

    /// `is_external`: whether the JavaScript gets `specifier` from a package, wherever `paths` has its types.
    pub fn resolve_declared_import(
        &self,
        importer: Importer<'_>,
        specifier: &[u8],
        kind: SpecifierKind,
        specified_mode: ResolutionMode,
        is_external: Option<bool>,
    ) -> DeclaredImport<'p> {
        let (files, file) = (self.files(), importer.file);
        let mode = match kind {
            SpecifierKind::Require => files.mode_of_require(file),
            _ => files.mode_of_import(file, specified_mode),
        };
        let atom = files.atoms.lookup(specifier).unwrap_or(Atom::NONE);
        let is_local = is_relative(specifier) || specifier.starts_with(b"#");
        let is_bundled = is_local || is_external == Some(false);
        let is_dependency = !is_local && importer.names_a_dependency(specifier);
        let is_external = !is_local && (is_external == Some(true) || !is_bundled && is_dependency);
        let as_written = |module: Option<Sym>| DeclaredImport::Package { name: None, module };
        let as_ambient = |module: Sym| {
            let (_, _, name) = self.ambient_blocks(module).next()?;
            let is_installed = |it: (FileId, ModuleId, &[u8])| self.is_installed(it.0);
            // `node:fs`, and `virtual:routes` of a framework, which the application has too.
            let stays = match strings::contains_char(name, b'*') {
                true => !is_bundled && self.ambient_blocks(module).all(is_installed),
                false => self.ambient_blocks(module).any(is_installed),
            };
            Some(match kind {
                _ if stays => as_written(Some(module)),
                // No file is loaded for it, so it declares no globals.
                SpecifierKind::SideEffect => DeclaredImport::Untyped,
                _ if files.is_shorthand_ambient_module_symbol(module) => DeclaredImport::Untyped,
                _ => DeclaredImport::Ambient(module, name),
            })
        };
        let without_file = || match is_bundled && !is_dependency {
            true => DeclaredImport::Untyped,
            false if is_bundled && kind == SpecifierKind::SideEffect => DeclaredImport::Untyped,
            false => as_written(None),
        };
        if let Some(ambient) = files.try_find_ambient_module(atom) {
            // `import("*.txt")` names the pattern itself.
            return as_ambient(ambient).unwrap_or_else(without_file);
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
            return module.and_then(as_ambient).unwrap_or_else(without_file);
        };
        // Whoever reads an import of it needs `resolveJsonModule`, and an attribute that depends on `module`.
        match files.module(target).facts.kind {
            FileKind::Json if kind == SpecifierKind::SideEffect => return DeclaredImport::Untyped,
            FileKind::Json => return DeclaredImport::Json(self.module_of_json(target)),
            _ => {}
        }
        let module = self.module_of_file(target);
        if is_external && (self.is_installed(target) || self.can_depend_on_conditions(specifier)) {
            return as_written(module);
        }
        if !self.is_installed(target) {
            return DeclaredImport::File(target);
        }
        if is_dependency && files.options.paths.is_empty() {
            return as_written(module);
        }
        let name = self.name_through_node_modules(target, file, mode);
        let is_renamed =
            |name: &[u8]| split_package_name(name).0 != split_package_name(specifier).0;
        let is_left_out = !is_dependency
            && (is_bundled || self.is_installed(file))
            && !(name.as_ref()).is_some_and(|it| importer.names_a_dependency(it));
        match name {
            _ if is_left_out => DeclaredImport::File(target),
            Some(name) if is_renamed(&name) => DeclaredImport::Package {
                name: Some(name),
                module,
            },
            _ => as_written(module),
        }
    }

    fn name_through_node_modules(
        &self,
        target: FileId,
        importer: FileId,
        mode: ResolutionMode,
    ) -> Option<Vec<u8>> {
        let path = self.file_path(target);
        let real = (path.to_vec(), false);
        let mut paths = self.paths_through_links(path, std::slice::from_ref(&real), b"");
        paths.push(real);
        (paths.iter())
            .map(|it| self.try_get_module_name_as_node_module((&it.0, false), importer, mode, true))
            .find(|name| !name.is_empty() && !strings::contains(name, b"/node_modules/"))
    }

    /// What `/// <reference types>` can call `file`, if it's in a dependency.
    pub fn types_reference_to(&self, importer: Importer<'_>, file: FileId) -> Option<Vec<u8>> {
        let package = self.package_of(file)?;
        if !importer.dependencies.contains(&package) {
            return None;
        }
        let name = self.name_through_node_modules(file, importer.file, ResolutionMode::None)?;
        let (package, subpath) = split_package_name(&name);
        if subpath.is_empty() || self.package_json_field(file, b"exports").is_some() {
            return Some(name);
        }
        // An ECMAScript module has to name the file.
        let path = self.path_in_node_modules(file)?;
        Some(cat!(package, b"/", split_package_name(&path).1))
    }

    /// The same for the package that declares the ambient `module`.
    pub fn types_reference_for(&self, importer: Importer<'_>, module: Sym) -> Option<Vec<u8>> {
        let mut declaring = self.ambient_blocks(module).map(|it| it.0);
        let file = declaring.find(|&it| self.is_installed(it))?;
        self.types_reference_to(importer, self.file_that_loads(file))
    }

    /// The file that a `/// <reference>` names in `file`, or in the declaration file emitted for it. `None` for the
    /// `types` of a package.
    pub fn resolve_declared_reference(
        &self,
        file: FileId,
        kind: ReferenceKind,
        reference: &[u8],
    ) -> Option<FileId> {
        let files = self.files();
        match kind {
            ReferenceKind::Path if files.module(file).facts.kind == FileKind::Declaration => {
                files.source_file_from_reference(file, reference)
            }
            ReferenceKind::Path => (self.hir(file).references.iter())
                .filter(|it| it.0 == ReferenceKind::Path)
                .filter_map(|it| files.source_file_from_reference(file, self.atoms().bytes(it.1)))
                .find(|&target| self.emitted_reference_path(file, target) == reference),
            ReferenceKind::Types => {
                let roots = match is_relative(reference) {
                    true => &[parent_directory(self.file_path(file)).to_vec()][..],
                    false => files.options.type_roots.as_deref().unwrap_or_default(),
                };
                let named: Vec<Vec<u8>> = roots.iter().map(|it| join(it, reference)).collect();
                let is_named = |path: &[u8]| {
                    (named.iter().filter_map(|it| path.strip_prefix(&it[..])))
                        .any(|rest| matches!(rest, [] | [b'.' | b'/', ..]))
                };
                (files.module(file).edges.iter().copied()).find(|&it| {
                    is_named(self.file_path(it))
                        && (is_relative(reference) || !self.is_installed(it))
                })
            }
            ReferenceKind::Lib => None,
        }
    }
}
