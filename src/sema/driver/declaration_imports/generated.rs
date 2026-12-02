//! The declaration files for what has none, and for what has to be imported in another way than its file allows.

use super::edits::{braced, cat, end_line, export_specifier, quoted};
use super::exports::{declare_property, is_assigned};
use super::{GeneratedFile, Import, ImportedNames, Place, Published, Publisher, Target, native};
use bun_core::lexer::is_identifier;
use bun_core::strings;
use bun_sema::hir::ResolutionMode;
use bun_sema::program::{FileId, Sym};
use bun_sema::resolve::{ScriptKind, get_declaration_file_extension, split_package_name};

pub(super) enum Pending {
    Json(Vec<u8>, FileId),
    Ambient(Vec<u8>, Sym, Vec<u8>),
    Installed(Vec<u8>, FileId),
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Adapter {
    /// Its default export is all of the module.
    Whole,
    /// Its default export is the `default` of what `export =` exports.
    DefaultMember,
    /// CommonJS that exports the `default` of a CommonJS package as [`MEMBER`]. What `import a from` gets in an
    /// ECMAScript module depends on the options of whoever reads it.
    DefaultOfPackage,
    /// The same for the namespace object.
    NamespaceOfPackage,
    /// Its default export is what `import * as a from` gets.
    Namespace,
}

pub(super) const MEMBER: &[u8] = b"member";

impl Published {
    /// Adds a line that has a module specifier, which is quoted.
    pub(super) fn add_import(
        &mut self,
        [before, specifier, after]: [&[u8]; 3],
        target: Target,
        names: ImportedNames,
    ) {
        end_line(&mut self.text);
        self.text.extend_from_slice(before);
        let start = self.text.len() as u32;
        self.text.extend(cat!(specifier, after, b"\n"));
        self.imports.push(Import {
            start,
            end: start + specifier.len() as u32,
            statement: None,
            makes_module: false,
            is_reference: false,
            names,
            target,
        });
    }
}

impl Publisher<'_, '_, '_, '_> {
    fn is_new(&mut self, id: &[u8], place: impl FnOnce() -> Place) -> bool {
        let is_new = !self.places.contains_key(id);
        if is_new {
            self.places.insert(id.to_vec(), place());
        }
        is_new
    }

    pub(super) fn has_to_generate(&mut self, id: &[u8], place: impl FnOnce() -> Place) -> bool {
        self.is_new(id, place) && (self.build.claim)(id, self.checker.file_path(self.file))
    }

    /// Nobody else makes it up: not the application, and no other version of the package.
    pub(super) fn unique_name(&self, of: &[u8]) -> Vec<u8> {
        let package = self.build.package;
        let hash = bun_core::hash::xxhash64(0, &cat!(package.name, b"@", package.version, of));
        format!("{hash:016x}").into_bytes()
    }

    pub(super) fn add_generated(
        &mut self,
        id: Vec<u8>,
        place: Place,
        published: Published,
        source: Option<FileId>,
    ) -> Target {
        self.generated.push(GeneratedFile {
            id: id.clone(),
            place,
            published,
            source: source.map(|it| native(self.checker.source_path(it))),
            forwarding: None,
        });
        Target::Generated(id)
    }

    pub(super) fn target_of_file(&mut self, file: FileId) -> Target {
        let path = native(self.checker.source_path(file));
        if !self.checker.is_installed(file) {
            return Target::Source(path);
        }
        if self.checker.file_text(file).is_none() {
            self.installed_sources.push(path.clone());
            return Target::Source(path);
        }
        let id = cat!(b"*installed:", path);
        if self.has_to_generate(&id, || Place::Like(without_extension(&path))) {
            self.pending.push(Pending::Installed(id.clone(), file));
        }
        Target::Generated(id)
    }

    pub(super) fn target_of_json(&mut self, file: FileId) -> Target {
        let path = native(self.checker.file_path(file));
        let id = cat!(b"*json:", path);
        if self.has_to_generate(&id, || Place::Like(path)) {
            self.pending.push(Pending::Json(id.clone(), file));
        }
        Target::Generated(id)
    }

    pub(super) fn target_of_ambient(&mut self, module: Sym, name: &[u8], as_in: &[u8]) -> Target {
        let unique = match self.checker.is_augmented_match(module) {
            true => as_in,
            false => name,
        };
        let declaring = self.checker.files_that_declare(module).into_iter();
        let declaring: Vec<&[u8]> = declaring.map(|it| self.checker.file_path(it)).collect();
        let id = cat!(b"*ambient:", unique, b":", declaring.concat());
        if self.has_to_generate(&id, || Place::Root(file_name_like(name))) {
            (self.pending).push(Pending::Ambient(id.clone(), module, name.to_vec()));
        }
        Target::Generated(id)
    }

    pub(super) fn target_of_untyped(&mut self) -> Target {
        let (id, place) = (b"*any".to_vec(), Place::Root(b"_any".to_vec()));
        if !self.is_new(&id, || place.clone()) {
            return Target::Generated(id);
        }
        let published = Published {
            text: b"declare const value: any;
type value<A = any, B = any, C = any, D = any> = any;
export default value;
"
            .to_vec(),
            ..Default::default()
        };
        self.add_generated(id, place, published, None)
    }

    pub(super) fn generate_pending(&mut self, pending: Pending) {
        let (id, published, source, forwarding) = match pending {
            Pending::Json(id, file) => (id, self.describe_json(file), None, None),
            Pending::Installed(id, file) => {
                let text = self.checker.file_text(file).unwrap_or_default().to_vec();
                (id, self.publish_file(file, text, false), Some(file), None)
            }
            Pending::Ambient(id, module, name) => {
                let published = self.describe_ambient_module(&id, &name, module);
                (id, published, None, self.forward_by_name(module, &name))
            }
        };
        if let Some(place) = self.places.get(&id).cloned() {
            self.add_generated(id, place, published, source);
            if let Some(added) = self.generated.last_mut() {
                added.forwarding = forwarding;
            }
        }
    }

    pub(super) fn describe_json(&mut self, file: FileId) -> Published {
        let module = self.checker.module_of_json(file);
        let text = self.checker.describe_json(module);
        self.publish_module(module, vec![(file, text)], false)
    }

    fn describe_ambient_module(&mut self, id: &[u8], name: &[u8], module: Sym) -> Published {
        if let Some(parts) = self.checker.describe_ambient_module(module) {
            return self.publish_module(module, parts, false);
        }
        let name = quoted(&cat!(b"ambient:", self.unique_name(name)));
        let mut published = self.forward_to(module, &name);
        let blocks = self.checker.rename_ambient_module(module, &name);
        for (index, (file, text)) in blocks.into_iter().enumerate() {
            let block = self.unnest_imports(file, &text);
            let block = self.finish_script(file, block);
            let place = suffixed(self.places.get(id), b".ambient");
            let id = cat!(id, b"*block:", index.to_string().as_bytes());
            (published.loads).push(self.add_generated(id, place, block, Some(file)));
        }
        published
    }

    fn forward_by_name(&mut self, module: Sym, name: &[u8]) -> Option<Published> {
        // Such a name is taken for a file of the package.
        if matches!(name, [b'#' | b'.' | b'/', ..])
            || split_package_name(name).0 == self.build.package.name
            || self.checker.is_augmented_match(module)
        {
            return None;
        }
        let mut forwarding = self.forward_to(module, &quoted(name));
        forwarding.loads = self.sources_that_declare(module);
        Some(forwarding)
    }

    pub(super) fn sources_that_declare(&mut self, module: Sym) -> Vec<Target> {
        let mut declaring = self.checker.files_that_declare(module);
        declaring.retain(|&it| !self.checker.is_installed(it));
        (declaring.into_iter().map(|it| self.target_of_file(it))).collect()
    }

    /// A file that exports what the ambient module `name` does.
    fn forward_to(&mut self, module: Sym, name: &[u8]) -> Published {
        let target = Target::Package(None);
        let mut published = Published {
            ..Default::default()
        };
        if !self.checker.has_export_assignment(module) {
            let star = [&b"export * from "[..], name, b";"];
            published.add_import(star, target.clone(), ImportedNames::All);
            let names = self.checker.exported_names(module);
            if names.iter().any(|it| it.name == b"default") {
                let default = [&b"export { default } from "[..], name, b";"];
                published.add_import(default, target, ImportedNames::All);
            }
        } else if self.is_commonjs() {
            let whole = [
                &b"import whole = require("[..],
                name,
                b");\nexport = whole;",
            ];
            published.add_import(whole, target, ImportedNames::All);
        } else {
            self.export_whole(&mut published, module, name, &target);
        }
        published
    }

    /// `target` is what `specifier`, which is quoted, names.
    pub(super) fn adapter(
        &mut self,
        adapter: Adapter,
        module: Sym,
        specifier: &[u8],
        target: &Target,
    ) -> Target {
        let (key, place): (&[u8], Place) = match target {
            Target::Source(path) => (path, Place::Like(without_extension(path))),
            Target::Generated(id) => (id, suffixed(self.places.get(id), b"")),
            Target::Package(Some(name)) => (name, Place::Root(file_name_like(&cat!(b"_", name)))),
            Target::Package(None) | Target::Unresolved => {
                let name = &specifier[1..specifier.len() - 1];
                (name, Place::Root(file_name_like(&cat!(b"_", name))))
            }
        };
        let suffix: &[u8] = match adapter {
            Adapter::Whole => b".whole",
            Adapter::DefaultMember | Adapter::DefaultOfPackage => b".default",
            Adapter::Namespace => b".namespace",
            Adapter::NamespaceOfPackage => b".required",
        };
        let (id, place) = (
            cat!(b"*", suffix, b":", key),
            suffixed(Some(&place), suffix),
        );
        if !self.is_new(&id, || place.clone()) {
            return Target::Generated(id);
        }
        let mut published = Published {
            other_format: matches!(
                adapter,
                Adapter::DefaultOfPackage | Adapter::NamespaceOfPackage
            )
            .then_some(ResolutionMode::Require),
            ..Default::default()
        };
        let mut add = |before: &[u8], after: &[u8]| {
            let line = [before, specifier, after];
            published.add_import(line, target.clone(), ImportedNames::All);
        };
        match adapter {
            Adapter::DefaultOfPackage => {
                add(&cat!(b"export { default as ", MEMBER, b" } from "), b";");
            }
            Adapter::NamespaceOfPackage => add(&cat!(b"export * as ", MEMBER, b" from "), b";"),
            Adapter::Namespace => {
                add(
                    b"import * as namespace from ",
                    b";\nexport default namespace;",
                );
            }
            Adapter::Whole if !is_assigned(self.checker, module, &self.build) => {
                match (target, self.build.format) {
                    (Target::Package(_), _) | (_, ResolutionMode::Require) => {
                        add(b"import whole = require(", b");\nexport default whole;");
                    }
                    _ => add(b"import * as whole from ", b";\nexport default whole;"),
                }
                add(b"export * from ", b";");
            }
            Adapter::Whole => self.export_whole(&mut published, module, specifier, target),
            Adapter::DefaultMember if self.checker.adds_exports_to_assigned_value(module) => {
                match self.checker.has_es_module_marker(module) {
                    true => add(b"export { default } from ", b";"),
                    false => add(b"export {} from ", b";"),
                }
                self.export_members(&mut published, module, specifier, target);
            }
            Adapter::DefaultMember => {
                let names = self.checker.exported_names(module);
                let default = names.iter().find(|it| it.name == b"default");
                let member = match default.is_some_and(|it| it.as_type.is_some()) {
                    true => b"export default whole.default;".to_vec(),
                    false => cat!(
                        declare_property(b"value", b"whole", b"default"),
                        b"export default value;"
                    ),
                };
                if self.build_for(module).format == ResolutionMode::Require {
                    add(b"import whole = require(", &cat!(b");\n", member));
                    self.export_members(&mut published, module, specifier, target);
                } else {
                    add(b"import whole from ", &cat!(b";\n", member));
                    add(b"export * from ", b";");
                }
            }
        }
        self.add_generated(id, place, published, None)
    }

    fn export_whole(&mut self, to: &mut Published, module: Sym, name: &[u8], target: &Target) {
        let whole = [
            &b"import whole = require("[..],
            name,
            b");\nexport default whole;",
        ];
        to.add_import(whole, target.clone(), ImportedNames::All);
        self.export_members(to, module, name, target);
    }

    /// `export *` of a module with `export =` is an error (TS2498).
    fn export_members(&mut self, to: &mut Published, module: Sym, name: &[u8], target: &Target) {
        let are_importable = self.checker.has_importable_members(module);
        let mut forwarded = Vec::new();
        for member in self.checker.names_exported_to(self.file, module) {
            if member.name == b"default" || member.is_out_of_reach || !is_identifier(&member.name) {
                continue;
            }
            if are_importable || member.as_type.is_some() || !member.is_value {
                forwarded.push(member.name);
                continue;
            }
            let local = cat!(b"_", member.name);
            let specifier = export_specifier(&local, &member.name);
            (to.text).extend(declare_property(&local, b"whole", &member.name));
            to.text.extend(cat!(b"export { ", specifier, b" };\n"));
        }
        if !forwarded.is_empty() {
            let before = cat!(b"export ", braced(&forwarded), b" from ");
            to.add_import([&before, name, b";"], target.clone(), ImportedNames::All);
        }
    }
}

pub(super) fn suffixed(place: Option<&Place>, suffix: &[u8]) -> Place {
    match place {
        Some(Place::Like(path)) => Place::Like(cat!(path, suffix)),
        Some(Place::Root(name)) => Place::Root(cat!(name, suffix)),
        None => Place::Root(cat!(b"_", suffix)),
    }
}

/// `a.ts` and `a.d.ts` are `a`, and `a.d.css.ts` is `a.css`.
pub fn without_extension(path: &[u8]) -> Vec<u8> {
    let declaration = get_declaration_file_extension(path);
    let (stem, kept): (&[u8], &[u8]) = match declaration {
        b"" if ScriptKind::from_file_name(path).is_none() => (path, b""),
        b"" => (&path[..path.len() - bun_paths::extension(path).len()], b""),
        b".d.ts" | b".d.mts" | b".d.cts" => (&path[..path.len() - declaration.len()], b""),
        _ => (
            &path[..path.len() - declaration.len()],
            &declaration[b".d".len()..declaration.len() - b".ts".len()],
        ),
    };
    cat!(stem, kept)
}

pub const JAVASCRIPT_EXTENSIONS: [(&[u8], &[u8]); 3] = [
    (b".d.ts", b".js"),
    (b".d.mts", b".mjs"),
    (b".d.cts", b".cjs"),
];

/// The file that the declaration file at `path` declares, which is what an import names.
pub fn declared_path(path: Vec<u8>) -> Vec<u8> {
    let javascript = (JAVASCRIPT_EXTENSIONS.iter())
        .find_map(|(from, to)| Some([path.strip_suffix(*from)?, to].concat()));
    // `a.d.css.ts` declares `a.css`.
    let other = || {
        let name = path.strip_suffix(b".ts")?;
        let (stem, extension) = name.split_at(strings::last_index_of_char(name, b'.')?);
        Some([stem.strip_suffix(b".d")?, extension].concat())
    };
    javascript.or_else(other).unwrap_or(path)
}

/// `*.txt` is `_.txt`. The package is installed on Windows too, and `!a` in its `files` leaves `a` out.
pub(super) fn file_name_like(name: &[u8]) -> Vec<u8> {
    let is_allowed = |byte: u8| byte > 31 && !strings::contains_char(b"<>:\"/\\|?*!", byte);
    (name.iter())
        .map(|&byte| if is_allowed(byte) { byte } else { b'_' })
        .collect()
}
