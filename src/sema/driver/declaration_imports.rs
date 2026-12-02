//! The declaration files that a build writes next to a bundle: in its format, and with all that they name.

mod augmentations;
mod edits;
mod exports;
mod generated;
mod globals;
mod imports;
mod link;

pub use self::generated::{JAVASCRIPT_EXTENSIONS, declared_path, without_extension};
pub use self::link::{Linker, Root};

use self::edits::{Edits, cat, quoted, start_of_directives, with_parsed};
use self::imports::{FileForm, types_directive};
use crate::host::{UncachedDisk, from_native, to_native};
use bun_core::strings;
use bun_sema::atom::Interner;
use bun_sema::check::{Checker, DeclaredImport, Importer};
use bun_sema::hir::{File, ModuleName, ResolutionMode, SpecifierKind, StmtKind};
use bun_sema::json::Json;
use bun_sema::program::{FileId, Sym};
use bun_sema::resolve::{
    Dialect, Host, Options, Resolver, inside, is_javascript, is_relative, join,
};
use bun_sema::session::Session;
use bun_sema::util::{FxHashMap, FxHashSet};

/// What a module specifier or a `/// <reference path>` of a declaration file names. All paths are native.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
pub enum Target {
    /// A file of the project, by its path. The build writes a declaration file for it.
    Source(Vec<u8>),
    /// [`GeneratedFile::id`]
    Generated(Vec<u8>),
    /// A package. `Some`: the specifier only resolves inside this project, and this name resolves anywhere.
    Package(Option<Vec<u8>>),
    /// Nothing that has types.
    Unresolved,
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum ImportedNames {
    All,
    Some(Vec<Vec<u8>>),
}

/// A module specifier or a `/// <reference path>` of a declaration file.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Import {
    /// The specifier, with its quotes.
    start: u32,
    end: u32,
    /// The statement that holds it, if the file can do without: it names nothing.
    statement: Option<(u32, u32)>,
    /// Nothing but statements like this one makes the file a module.
    makes_module: bool,
    /// `/// <reference path="..." />`, which names a declaration file and not the JavaScript beside it.
    is_reference: bool,
    names: ImportedNames,
    target: Target,
}

/// Statements that are only written if something needs the name that they export.
#[derive(Clone)]
struct OptionalExport {
    name: Vec<u8>,
    /// An entry point exports it, and so does what [`ImportedNames::All`] imports.
    is_public: bool,
    start: u32,
    end: u32,
}

/// Each project has its own globals.
#[derive(Clone, PartialEq, Eq, PartialOrd, Ord)]
struct GlobalName {
    project: Vec<u8>,
    text: Vec<u8>,
}

/// A [`Global`] that a file uses.
#[derive(Clone)]
struct NamedGlobal {
    name: GlobalName,
    /// `import ` or `import type `. `None`: it has to be global for this file.
    import: Option<&'static [u8]>,
}

/// A declaration file that doesn't have its place yet.
#[derive(Default, Clone)]
pub struct Published {
    text: Vec<u8>,
    imports: Vec<Import>,
    /// After [`Linker::link`], those that nothing needs.
    optional_exports: Vec<OptionalExport>,
    /// It gets a `/// <reference path>` to each of these.
    loads: Vec<Target>,
    /// It gets a `/// <reference types>` to each of these.
    packages: Vec<Vec<u8>>,
    globals: Vec<NamedGlobal>,
    pub warnings: Vec<Warning>,
    /// Files that don't import it see what it declares.
    pub declares_globals: bool,
    /// It can't have the format of the build.
    pub other_format: Option<ResolutionMode>,
}

impl Published {
    fn targets(&self) -> impl Iterator<Item = &Target> {
        (self.imports.iter().map(|it| &it.target)).chain(&self.loads)
    }
}

/// What a [`GeneratedFile`] is called, without the extension.
#[derive(Clone)]
pub enum Place {
    /// As if there were a source at this path.
    Like(Vec<u8>),
    Root(Vec<u8>),
}

/// A declaration file that no source of the project is emitted as.
pub struct GeneratedFile {
    pub id: Vec<u8>,
    pub place: Place,
    pub published: Published,
    /// The file that it has its globals from.
    pub source: Option<Vec<u8>>,
    /// What is written instead if a source that it loads is published anyway.
    pub forwarding: Option<Published>,
}

/// A global type or value of the project that a module can declare instead.
pub struct Global {
    name: GlobalName,
    statements: Vec<GlobalStatement>,
}

struct GlobalStatement {
    /// The file that has it, and where it starts. `None`: it's an import.
    source: Option<(Target, u32)>,
    published: Published,
}

#[derive(Clone, PartialEq, Eq, PartialOrd, Ord)]
pub enum Warning {
    /// A hand-written declaration file exports a value that the JavaScript beside it doesn't.
    HasNoValue { file: Vec<u8>, name: Vec<u8> },
    /// `export { a as "module.exports" }` in what is written as CommonJS.
    ModuleExportsName { file: Vec<u8> },
    /// Types are imported from a package that isn't installed with this one.
    MissingDependency { package: Vec<u8> },
}

pub struct Publication {
    pub file: Published,
    pub generated: Vec<GeneratedFile>,
    pub globals: Vec<Global>,
    /// The targets that are sources of a package which is in the bundle.
    pub installed_sources: Vec<Vec<u8>>,
}

impl Publication {
    /// Other files have left to this one what it needed the last time that it was published.
    pub fn keep_claims_of(&mut self, earlier: Publication) {
        self.generated.extend(earlier.generated);
        self.globals.extend(earlier.globals);
        self.installed_sources.extend(earlier.installed_sources);
    }

    pub fn targets(&self) -> impl Iterator<Item = &Target> {
        let generated = (self.generated.iter())
            .flat_map(|it| std::iter::once(&it.published).chain(&it.forwarding));
        let statements = || self.globals.iter().flat_map(|it| &it.statements);
        (std::iter::once(&self.file).chain(generated))
            .chain(statements().map(|it| &it.published))
            .flat_map(Published::targets)
            .chain(statements().filter_map(|it| Some(&it.source.as_ref()?.0)))
    }
}

/// How [`write`] spells one [`Import`].
pub enum Written {
    Keep,
    Specifier(Vec<u8>),
    /// Removes the `statement`. An [`Import`] without one stays as it is.
    Drop,
}

/// What the checker doesn't know about the build.
#[derive(Clone, Copy)]
pub struct Build<'a> {
    /// `None`: each file keeps its syntax and its imports.
    pub format: ResolutionMode,
    /// Whether the JavaScript gets what a specifier names from a package. `None`: it doesn't import that.
    pub is_external: &'a (dyn Fn(&[u8]) -> Option<bool> + Sync),
    /// True if a specifier names a dependency, and the file at the path has another version of it.
    pub finds_other_version: &'a (dyn Fn(&[u8], &[u8]) -> bool + Sync),
    /// True for a path in the directory that the build writes to.
    pub is_in_outdir: &'a (dyn Fn(&[u8]) -> bool + Sync),
    /// False if what is generated with this id is left to the publication of another file than the one at the path.
    pub claim: &'a (dyn Fn(&[u8], &[u8]) -> bool + Sync),
    pub node: &'a dyn Node,
    pub package: &'a Package,
}

impl Build<'_> {
    fn resolve<'p>(
        &self,
        checker: &Checker<'p, '_>,
        importer: Importer<'_>,
        specifier: &[u8],
        kind: SpecifierKind,
        mode: ResolutionMode,
    ) -> DeclaredImport<'p> {
        let around = (specifier.starts_with(b"."))
            .then(|| checker.package_typed_by(importer.file))
            .flatten();
        let package = around.as_deref().unwrap_or(specifier);
        if (self.finds_other_version)(checker.file_path(importer.file), package) {
            let importer = Importer {
                dependencies: &FxHashSet::default(),
                ..importer
            };
            return checker.resolve_declared_import(importer, specifier, kind, mode, Some(false));
        }
        let is_external = (self.is_external)(specifier);
        checker.resolve_declared_import(importer, specifier, kind, mode, is_external)
    }
}

/// The package that the build writes.
#[derive(Default)]
pub struct Package {
    name: Vec<u8>,
    version: Vec<u8>,
    dependencies: FxHashSet<Vec<u8>>,
    /// Where its dependencies are found from, as the checker spells it.
    entry_point: Vec<u8>,
    /// A file that `package.json` exports, and the `types` that it names for it.
    types: Vec<(Vec<u8>, Vec<u8>)>,
}

impl Package {
    pub fn types_of(&self, file: &[u8]) -> Option<&[u8]> {
        self.types
            .iter()
            .find(|it| it.0 == file)
            .map(|it| &it.1[..])
    }

    /// `inherited`: the `types` of the conditions around `exports`.
    fn add_types(&mut self, directory: &[u8], exports: &Json, inherited: Option<&[u8]>) {
        match exports {
            Json::String(file) => {
                let path = |it: &[u8]| native(&join(directory, it));
                (self.types).extend(inherited.map(|types| (path(file), path(types))));
            }
            Json::Array(items) => {
                (items.iter()).for_each(|it| self.add_types(directory, it, inherited));
            }
            Json::Object(members) => {
                let types = exports.get(b"types");
                for (name, value) in members.iter().filter(|it| it.0 != b"types") {
                    // `"types": { "import": "./a.d.mts", "default": "./a.d.ts" }`
                    let nested = |name: &[u8]| types.and_then(|it| it.get(name));
                    let own = nested(name).or_else(|| nested(b"default")).or(types);
                    let is_other_subpath = name.starts_with(b".") && name != b".";
                    let inherited = inherited.filter(|_| !is_other_subpath);
                    self.add_types(directory, value, own.and_then(Json::as_str).or(inherited));
                }
            }
            _ => {}
        }
    }

    /// The `package.json` of a folder with sources can have nothing but a `type`, so that of `cwd` counts too.
    pub fn read(cwd: &[u8], entry_points: &mut dyn Iterator<Item = &[u8]>) -> Package {
        let cwd = from_native(cwd);
        let (session, disk) = (Session::new(), UncachedDisk::new(&cwd));
        let mut paths: Vec<Vec<u8>> = entry_points.map(from_native).collect();
        let mut package = Package {
            entry_point: paths.first().cloned().unwrap_or_default(),
            ..Default::default()
        };
        paths.push(inside(&cwd, b"package.json"));
        let mut seen: FxHashSet<&[u8]> = FxHashSet::default();
        for path in &paths {
            let around = bun_sema::program::package_around(&disk, path);
            let Some((directory, name)) = around.filter(|it| seen.insert(it.0)) else {
                continue;
            };
            let text = disk.read(&inside(directory, b"package.json"));
            let json = text.and_then(|it| disk.parse_package_json(session.arena(), &it));
            let field = |name: &[u8]| json.as_ref().and_then(|it| it.get(name));
            if package.name.is_empty() {
                let version = field(b"version").and_then(Json::as_str);
                (package.name, package.version) = (name, version.unwrap_or_default().to_vec());
            }
            let fields = [
                &b"dependencies"[..],
                b"peerDependencies",
                b"optionalDependencies",
            ];
            let names = (fields.into_iter().filter_map(field))
                .filter_map(Json::as_object)
                .flatten();
            package.dependencies.extend(names.map(|it| it.0.clone()));
            let types = (field(b"types").or_else(|| field(b"typings"))).and_then(Json::as_str);
            let exported = [&b"exports"[..], b"module", b"main"];
            for exports in exported.into_iter().filter_map(field) {
                package.add_types(directory, exports, types);
            }
        }
        package
    }
}

/// `path` as the bundler spells it.
pub fn native(path: &[u8]) -> Vec<u8> {
    let mut path = to_native(path).to_vec();
    bun_paths::to_native_in_place::<u8>(&mut path);
    path
}

/// Resolves a package like a project with `"module": "nodenext"` that has installed it.
pub trait Node: Sync {
    fn types_of(&self, specifier: &[u8], from: &[u8], mode: ResolutionMode) -> Option<&[u8]>;
    fn is_ecmascript_module(&self, path: &[u8]) -> bool;
}

impl Node for Resolver<'_> {
    fn types_of(&self, specifier: &[u8], from: &[u8], mode: ResolutionMode) -> Option<&[u8]> {
        let found = self.resolve_module_name(specifier, from, mode)?;
        Some(found.file_name).filter(|it| !is_javascript(it))
    }

    fn is_ecmascript_module(&self, path: &[u8]) -> bool {
        Resolver::is_ecmascript_module(self, path)
    }
}

pub fn with_node<R>(cwd: &[u8], then: impl FnOnce(&dyn Node) -> R) -> R {
    let cwd = &from_native(cwd);
    let (session, disk) = (Session::new(), UncachedDisk::new(cwd));
    let options = Json::Object(vec![
        (b"module".to_vec(), Json::String(b"nodenext".to_vec())),
        (b"resolveJsonModule".to_vec(), Json::Bool(true)),
    ]);
    let options = Options::from_compiler_options(cwd, &options);
    then(&Resolver::new(&session, &disk, &options))
}

/// `text` is the declaration file emitted for `file`, or that file's own text if it is one.
pub fn publish(
    checker: &mut Checker<'_, '_>,
    file: FileId,
    text: Vec<u8>,
    is_entry_point: bool,
    build: &Build<'_>,
) -> Publication {
    let mut publisher = Publisher::new(checker, file, build);
    let published = publisher.publish_file(file, text, is_entry_point);
    publisher.finish(published)
}

/// True if the JavaScript gets what `export * from` names from a package.
pub fn stays_an_import(
    checker: &Checker<'_, '_>,
    file: FileId,
    specifier: &[u8],
    build: &Build<'_>,
) -> bool {
    let importer = Importer {
        file,
        dependencies: &build.package.dependencies,
    };
    let (kind, mode) = (SpecifierKind::Import, ResolutionMode::None);
    let declared = build.resolve(checker, importer, specifier, kind, mode);
    matches!(declared, DeclaredImport::Package { .. })
}

struct Publisher<'c, 'p, 's, 'b> {
    checker: &'c mut Checker<'p, 's>,
    build: Build<'b>,
    file: FileId,
    /// Of all that is generated, by id.
    places: FxHashMap<Vec<u8>, Place>,
    pending: Vec<generated::Pending>,
    generated: Vec<GeneratedFile>,
    globals: Vec<Global>,
    installed_sources: Vec<Vec<u8>>,
    /// For the file whose imports are rewritten next.
    warnings: Vec<Warning>,
    packages: Vec<Vec<u8>>,
}

impl<'c, 'p, 's, 'b> Publisher<'c, 'p, 's, 'b> {
    fn new(checker: &'c mut Checker<'p, 's>, file: FileId, build: &Build<'b>) -> Self {
        Publisher {
            checker,
            build: *build,
            file,
            places: FxHashMap::default(),
            pending: Vec::new(),
            generated: Vec::new(),
            globals: Vec::new(),
            installed_sources: Vec::new(),
            warnings: Vec::new(),
            packages: Vec::new(),
        }
    }

    fn finish(mut self, file: Published) -> Publication {
        while let Some(pending) = self.pending.pop() {
            self.generate_pending(pending);
        }
        Publication {
            file,
            generated: self.generated,
            globals: self.globals,
            installed_sources: self.installed_sources,
        }
    }

    fn importer(&self, file: FileId) -> Importer<'b> {
        Importer {
            file,
            dependencies: &self.build.package.dependencies,
        }
    }

    fn is_commonjs(&self) -> bool {
        self.build.format == ResolutionMode::Require
    }

    /// With the format whose syntax says what the JavaScript of `module` exports.
    fn build_for(&mut self, module: Sym) -> Build<'b> {
        match self.checker.assigns_a_default_export(module) {
            true => Build {
                format: ResolutionMode::Import,
                ..self.build
            },
            false => self.build,
        }
    }

    fn publish_file(&mut self, file: FileId, text: Vec<u8>, is_entry_point: bool) -> Published {
        if self.build.format == ResolutionMode::None {
            return self.publish_as_written(file, &text);
        }
        let Some(module) = self.checker.module_of_file(file) else {
            return self.publish_script(file, &text, is_entry_point);
        };
        self.publish_module(module, vec![(file, text)], is_entry_point)
    }

    /// The specifiers of a part are those of its file.
    fn publish_module(
        &mut self,
        module: Sym,
        mut parts: Vec<(FileId, Vec<u8>)>,
        is_entry_point: bool,
    ) -> Published {
        let (mut optional, mut moved) = (Vec::new(), Vec::new());
        let build = self.build_for(module);
        if let [(file, text)] = &mut parts[..] {
            let text_before = self.move_augmentations(*file, text, &mut moved);
            let importer = self.importer(*file);
            let exported = exports::rewrite_exports(
                self.checker,
                importer,
                module,
                text_before,
                is_entry_point,
                &build,
            );
            (*text, optional) = (exported.text, exported.optional);
            self.warnings.extend(exported.warnings);
        }
        let mut published = self.rewrite_imports(parts, optional, FileForm::Module);
        published.loads.extend(moved);
        for file in self.checker.files_that_augment(module) {
            if self.applies_to(file, module.file) {
                published.loads.push(self.target_of_file(file));
            }
        }
        // The import that loads the code can be one that no type needs.
        for (file, augmented) in self.checker.augmentations_for_entry_point(module) {
            if self.checker.is_loaded_with(file, module.file) == Some(true)
                && !self.applies_to(file, augmented)
            {
                published.loads.push(self.target_of_file(file));
            }
        }
        published
    }
}

fn module_of(checker: &Checker<'_, '_>, declared: &DeclaredImport<'_>) -> Option<Sym> {
    match *declared {
        DeclaredImport::File(file) => checker.module_of_file(file),
        DeclaredImport::Json(module) | DeclaredImport::Ambient(module, _) => Some(module),
        DeclaredImport::Package { module, .. } => module,
        DeclaredImport::Untyped => None,
    }
}

/// A declaration file that exports what the one beside it does, which has `text` and declares `name`.
/// `None`: that isn't a module.
pub fn forwarding_to(name: &[u8], text: &[u8]) -> Option<Vec<u8>> {
    let specifier = quoted(&cat!(b"./", name));
    with_parsed(text, |parsed| {
        let kinds = || parsed.top_level().map(|it| parsed.hir[it].kind);
        if kinds().any(|it| matches!(it, StmtKind::ExportAssign(_))) {
            return Some(cat!(
                b"import whole = require(",
                specifier,
                b");\nexport = whole;\n"
            ));
        }
        let mut forwarding = cat!(b"export * from ", specifier, b";\n");
        if kinds().any(|it| matches!(it, StmtKind::ExportDefault(_)))
            || exports::exported_names(parsed).contains(&&b"default"[..])
        {
            forwarding.extend(cat!(b"export { default } from ", specifier, b";\n"));
        }
        parsed.hir.has_module_syntax.then_some(forwarding)
    })
}

/// True if files that don't import the `.aot.ts` file at `path` see what it declares.
pub fn declares_globals(path: &[u8], text: &[u8]) -> bool {
    let session = Session::new();
    let atoms = Interner::new_in(&session);
    let (dialect, arena) = (Dialect::default(), session.arena());
    let parsed =
        bun_sema_parser::summarize_as(dialect, arena, path, None, text, &atoms, false, true);
    // `declare module "./a.txt"` adds to `*.txt` for each file with that specifier.
    has_globals(&parsed, &|it| atoms.bytes(it))
        || (parsed.modules.iter()).any(|it| matches!(it.name, ModuleName::String(_)))
}

fn has_globals<'a>(parsed: &File<'_>, name_of: &dyn Fn(bun_sema::atom::Atom) -> &'a [u8]) -> bool {
    let is_seen_everywhere = |name: ModuleName| match name {
        ModuleName::Ident(_) => false,
        ModuleName::String(name) => !is_relative(name_of(name)),
        ModuleName::Global => true,
    };
    !parsed.has_module_syntax
        || parsed.modules.iter().any(|it| is_seen_everywhere(it.name))
        || (parsed.ids(parsed.body))
            .any(|it| matches!(parsed[it].kind, StmtKind::ExportAsNamespace(_)))
}

/// The text of a file that is linked, with each target spelled as `spell` says. It's told whether for a
/// `/// <reference path>`.
pub fn write(file: &Published, spell: &dyn Fn(&Target, bool) -> Written) -> Vec<u8> {
    let text = &file.text[..];
    let mut edits = Edits::default();
    let start = start_of_directives(text) as u32;
    for name in &file.packages {
        edits.insert(start, cat!(types_directive(name), b"\n"));
    }
    for target in &file.loads {
        if let Written::Specifier(path) = spell(target, true) {
            let path = quoted_with(&path, b'"', true);
            edits.insert(start, cat!(b"/// <reference path=", path, b" />\n"));
        }
    }
    for export in &file.optional_exports {
        edits.replace((export.start, export.end), b"");
    }
    let mut has_empty_export = false;
    for import in &file.imports {
        match (spell(&import.target, import.is_reference), import.statement) {
            (Written::Keep, _) | (Written::Drop, None) => {}
            (Written::Specifier(specifier), _) => {
                let quote = text.get(import.start as usize).copied().unwrap_or(b'"');
                let specifier = quoted_with(&specifier, quote, import.is_reference);
                edits.replace((import.start, import.end), specifier);
            }
            (Written::Drop, Some(statement)) => {
                match import.makes_module && !std::mem::replace(&mut has_empty_export, true) {
                    true => edits.replace(statement, b"export {};"),
                    false => edits.remove(text, statement),
                }
            }
        }
    }
    edits.apply(text).0
}

fn quoted_with(specifier: &[u8], quote: u8, is_reference: bool) -> Vec<u8> {
    // A reference has no escapes.
    let quote = match is_reference && strings::contains_char(specifier, quote) {
        true if quote == b'"' => b'\'',
        true => b'"',
        false => quote,
    };
    let mut out = vec![quote];
    for &byte in specifier {
        if !is_reference && (byte == quote || byte == b'\\') {
            out.push(b'\\');
        }
        out.push(byte);
    }
    out.push(quote);
    out
}

#[cfg(test)]
mod tests {
    use super::edits::end_of_string_literal;
    use super::generated::file_name_like;
    use super::*;
    use bstr::BStr;

    fn import(start: u32, end: u32, statement: Option<(u32, u32)>) -> Import {
        Import {
            start,
            end,
            statement,
            makes_module: false,
            is_reference: false,
            names: ImportedNames::All,
            target: Target::Source(format!("./{start}.js").into()),
        }
    }

    fn written(text: &str, imports: &[Import], spell: impl Fn(&Target) -> Written) -> String {
        let file = Published {
            text: text.into(),
            imports: imports.into(),
            ..Default::default()
        };
        BStr::new(&write(&file, &|target, _| spell(target))).to_string()
    }

    #[test]
    fn a_specifier_keeps_its_quotes() {
        let text = "export * from \"./a\";\nimport './b';\n";
        let imports = [import(14, 19, None), import(28, 33, None)];
        let spell = |it: &Target| Written::Specifier(it.source().unwrap_or_default().to_vec());
        assert_eq!(
            written(text, &imports, spell),
            "export * from \"./14.js\";\nimport './28.js';\n"
        );
    }

    #[test]
    fn a_quote_in_a_path_does_not_end_the_specifier() {
        let spell = |_: &Target| Written::Specifier(b"./it's".into());
        assert_eq!(written("'a'", &[import(0, 3, None)], spell), r"'./it\'s'");
        let reference = Import {
            is_reference: true,
            ..import(0, 3, None)
        };
        assert_eq!(written("'a'", &[reference], spell), "\"./it's\"");
        assert_eq!(end_of_string_literal(br"'it\'s';", 0), Some(7));
    }

    #[test]
    fn a_dropped_statement_takes_its_line_with_it() {
        for ending in ["\n", "\r\n"] {
            let text = format!("import \"./a\";{ending}export declare const b = 1;{ending}");
            let imports = [import(7, 12, Some((0, 13)))];
            assert_eq!(
                written(&text, &imports, |_| Written::Drop),
                format!("export declare const b = 1;{ending}")
            );
            assert_eq!(written(&text, &imports, |_| Written::Keep), text);
        }
    }

    #[test]
    fn a_file_stays_a_module() {
        let text = "import \"./a\";\nimport \"./b\";\ndeclare global {}\n";
        let imports =
            [(7, 12, (0, 13)), (21, 26, (14, 27))].map(|(start, end, statement)| Import {
                makes_module: true,
                ..import(start, end, Some(statement))
            });
        assert_eq!(
            written(text, &imports, |_| Written::Drop),
            "export {};\ndeclare global {}\n"
        );
    }

    #[test]
    fn a_pattern_has_a_name_that_every_system_takes() {
        for (pattern, expected) in [
            ("*.txt", "_.txt"),
            ("*?raw", "__raw"),
            ("virtual:*", "virtual__"),
            ("*/bun.lock", "__bun.lock"),
            ("!raw!*", "_raw__"),
        ] {
            let name = file_name_like(pattern.as_bytes());
            assert_eq!(BStr::new(&name), expected);
        }
    }

    #[test]
    fn a_name_loses_what_says_that_it_has_types() {
        for (path, expected) in [
            ("/a.ts", "/a"),
            ("/a.d.cts", "/a"),
            ("/a.d.css.ts", "/a.css"),
            ("/a.json", "/a.json"),
        ] {
            assert_eq!(BStr::new(&without_extension(path.as_bytes())), expected);
        }
    }

    #[test]
    fn a_range_outside_the_text_is_left_alone() {
        let text = "export {};\n";
        let imports = [import(40, 44, Some((40, 44)))];
        assert_eq!(written(text, &imports, |_| Written::Drop), text);
        assert_eq!(
            written(text, &imports, |_| Written::Specifier(b"./a.js".into())),
            text
        );
    }
}
