//! What `--dts` asks about a declaration file to write it to another place than `tsc` would, next to a bundle.

use super::super::print::{IGNORE_ERRORS, quoted, to_valid_utf8};
use super::*;
use crate::resolve::split_package_name;
use crate::verify::is_identifier_text;

/// What a module specifier of a declaration file names.
pub enum DeclaredImport {
    /// A file of the project.
    File(FileId),
    /// A module without a file of types: it matches a pattern like `declare module "*.txt"`.
    Pattern(Sym),
    /// A file of an installed package. `Some`: the specifier names it in a way that only this project can follow, and
    /// this one names it through `node_modules`.
    Package(Option<Vec<u8>>),
    /// `declare module "name"`, by the module's symbol.
    Ambient(Sym),
    Unresolved,
}

impl<'p, 's> Checker<'p, 's> {
    /// `FileName()`, which is how the paths of a declaration file's targets are spelled.
    pub fn file_path(&self, file: FileId) -> &'p [u8] {
        self.files().module(file).file_name()
    }

    /// The text of a declaration file of the project, which is written as it is.
    pub fn file_text(&self, file: FileId) -> Option<&'p [u8]> {
        let files = self.files();
        let module = files.module(file);
        let is_own = module.facts.kind == FileKind::Declaration
            && !module.is_lib
            && !module.is_from_external_library;
        is_own.then(|| &self.hir(file).text[..])
    }

    pub fn module_symbol(&self, file: FileId) -> Sym {
        self.files().file_symbol(file)
    }

    /// True if a declaration file is emitted for `file`, or if it is one.
    pub fn has_declaration_file(&self, file: FileId) -> bool {
        let files = self.files();
        let module = files.module(file);
        module.facts.kind == FileKind::Declaration
            || source_file_may_be_emitted(files.options, module, files.is_case_sensitive)
    }

    /// `specifier` is in `file`, or in text that was printed for `file` since it was checked.
    pub fn resolve_declared_import(
        &self,
        file: FileId,
        specifier: &[u8],
        kind: SpecifierKind,
        specified_mode: ResolutionMode,
    ) -> DeclaredImport {
        let files = self.files();
        let mode = match kind {
            SpecifierKind::Require => files.mode_of_require(file),
            _ => files.mode_of_import(file, specified_mode),
        };
        let atom = files.atoms.lookup(specifier).unwrap_or(Atom::NONE);
        if let Some(ambient) = files.try_find_ambient_module(atom) {
            return DeclaredImport::Ambient(ambient);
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
            return match files.module_of_specifier_as(file, atom, mode) {
                Some(pattern) => DeclaredImport::Pattern(pattern),
                None => DeclaredImport::Unresolved,
            };
        };
        if !files.module(target).is_from_external_library {
            return DeclaredImport::File(target);
        }
        let is_local = is_relative(specifier) || specifier.starts_with(b"#");
        if !is_local && files.options.paths.is_empty() {
            return DeclaredImport::Package(None);
        }
        let path = files.module(target).file_name();
        let real = (path.to_vec(), false);
        let importing = files.module(file).file_name();
        let mut paths = self.paths_through_links(path, std::slice::from_ref(&real), importing);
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

    /// The file that `/// <reference path="reference" />` names in `file`, or in the declaration file emitted for it.
    pub fn resolve_declared_reference(&self, file: FileId, reference: &[u8]) -> Option<FileId> {
        let files = self.files();
        if files.module(file).facts.kind == FileKind::Declaration {
            return files.source_file_from_reference(file, reference);
        }
        (self.hir(file).references.iter())
            .filter(|it| it.0 == ReferenceKind::Path)
            .filter_map(|it| files.source_file_from_reference(file, self.atoms().bytes(it.1)))
            .find(|&target| self.emitted_reference_path(file, target) == reference)
    }

    /// The text of a declaration file for a module that has none: a JSON file, or a `DeclaredImport::Pattern`. The
    /// specifiers in it are those of `module.file`.
    pub fn describe_module(&mut self, module: Sym) -> Vec<u8> {
        let files = self.files();
        let print = |c: &mut Self, ty: TypeId| {
            let at = Enclosing::at_scope(module.file, ScopeId(0));
            let flags = DECLARATION_EMIT_NODE_BUILDER_FLAGS | IGNORE_ERRORS;
            c.declaration_indent = Some(0);
            let text = c.type_to_type_node(ty, Some(at), flags, None);
            c.declaration_indent = None;
            to_valid_utf8(text)
        };
        // A JSON file's exports are the properties of its value, which `require()` returns.
        if files.module(module.file).facts.kind == FileKind::Json
            || files.export(module, known::export_equals).is_some()
            || files.is_shorthand_ambient_module_symbol(module)
        {
            let value = self.resolve_external_module_symbol(module);
            let ty = self.type_of_alias_target(value);
            let ty = print(self, ty);
            return cat!(b"declare const value: ", ty, b";\nexport = value;\n");
        }
        let mut text = Vec::new();
        let mut exported = Vec::new();
        for &(name, symbol) in files.exports_of_module(module) {
            if self.get_symbol_flags_ex(symbol).intersects(SymFlags::VALUE) {
                let local = format!("_{}", exported.len()).into_bytes();
                let ty = self.type_of_symbol(symbol);
                let ty = print(self, ty);
                text.extend(cat!(b"declare const ", local, b": ", ty, b";\n"));
                let name = self.atoms().bytes(name);
                let name = match is_identifier_text(name) {
                    true => name.to_vec(),
                    false => quoted(name, b'"', false),
                };
                exported.push(cat!(local, b" as ", name));
            }
        }
        cat!(text, b"export { ", exported.join(&b", "[..]), b" };\n")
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
            if is_written(name) && self.get_symbol_flags_ex(symbol).intersects(SymFlags::VALUE) {
                values.push(atoms.bytes(name).to_vec());
            }
        }
        if files.export(module, known::export_equals).is_none() {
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
