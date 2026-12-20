//! What the specifiers of an emitted declaration file name, and how a build that writes the file elsewhere spells them.

use std::mem::discriminant;
use std::ops::Range;

use bun_ast::{Loader, Loc, Location, Source};
use bun_core::fmt::hex_lower;
use bun_core::strings;
use bun_sema::atom::{Atom, Interner, known};
use bun_sema::check::spans::skip_trivia;
use bun_sema::check::{
    Checker, DeclaredImport, Dependency, Linkage, NamedGlobal, Untyped, names_declared_by,
};
use bun_sema::hir::{
    ExprId, ExprKind, File, Flags, ImportEqualsTarget, ModuleName, ResolutionMode, SpecifierKind,
    SpecifierUse, Stmt, StmtId, StmtKind, TypeNodeKind, is_entity_name_expression,
};
use bun_sema::module_format::ModuleFormat;
use bun_sema::program::{FileId, Sym};
use bun_sema::resolve::{
    SummaryOptions, is_relative, join, parent_directory, remove_file_extension, split_package_name,
};
use bun_sema::session::Session;
use bun_sema::util::FxHashMap;
use bun_sort::SortByNumber;

use crate::host::to_native;

/// What a module specifier or a `/// <reference path>` of a declaration file names.
pub enum Target {
    /// A file, by its path. The build writes a declaration file for it.
    Source(Vec<u8>),
    /// The build writes a declaration file for it ([`describe`]) as if there were a file at this path.
    Described(Vec<u8>, Described),
    /// A package. `Some` name: the specifier only resolves inside this project, and this name resolves anywhere.
    Package(Option<Vec<u8>>, Option<Unlisted>),
    /// Nothing that has types: why, and where the source has the specifier.
    Unresolved(Untyped, Option<Location>),
    /// The same, but the declaration file allows for it.
    Optional,
}

/// [`Dependency::Unlisted`]
pub struct Unlisted {
    pub has_types_package: bool,
    pub is_inferred: bool,
    /// Where the source has the specifier, or only its file.
    pub location: Option<Location>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Described {
    Json(Sym),
    /// `declare module "*.txt"` or `declare module "name"`
    Ambient(Sym),
    /// The globals of a script, as the exports of a module.
    Globals(FileId),
    /// A declaration file of a package that isn't installed with this one.
    Copy(FileId),
}

/// A module specifier or a `/// <reference path>` of a declaration file.
pub struct Import {
    /// The specifier, with its quotes.
    pub start: u32,
    pub end: u32,
    /// The end of the `with { .. }` after it. `end` if there is none, or only a `resolution-mode`, which stays.
    pub end_of_attributes: u32,
    pub kind: ImportKind,
    /// The statement that holds it, if the file can do without.
    holder: Option<(Range<u32>, Replacement)>,
    /// The `*` of an `export * from` that's an error, which JavaScript can have. It's written as `{}`.
    invalid_star: Option<u32>,
    pub default: ImportedDefault,
    pub lost: Lost,
    pub target: Target,
}

/// What those who install the package lose if an [`Import`] leads nowhere.
pub enum Lost {
    Types,
    /// What the class or the interface of this name inherits.
    Inherited(Vec<u8>),
    /// The names of an `export *`.
    Exports,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ImportKind {
    /// `import a from "a"` or `export { a } from "a"`, at the top of the file.
    Value,
    /// `import type`, `import("a").A`, `import a = require("a")`, `declare module "a"` and the statements in its block.
    Other,
    /// `/// <reference path="..." />`, which names a declaration file and not the JavaScript beside it.
    Reference,
}

/// What [`Written::Drop`] leaves.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Replacement {
    /// The statement names nothing.
    Nothing,
    /// The same, but nothing but statements like this one makes the file a module.
    EmptyExport,
}

/// What an [`Import`] gets for the name `default`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ImportedDefault {
    None,
    Export,
    /// An ECMAScript module doesn't give that.
    WholeModule,
}

#[derive(Default)]
pub struct Declarations {
    pub text: Vec<u8>,
    pub imports: Vec<Import>,
    /// `export =`, which is an error in an ECMAScript declaration file (TS1203). A script has it in a block.
    pub has_export_assignment: bool,
    pub is_module: bool,
    /// Files that don't import it see what it declares.
    pub declares_globals: bool,
}

/// How [`write_imports`] spells one [`Import`].
pub enum Written {
    Keep,
    /// Another name for the same file of a package.
    Package(Vec<u8>),
    /// Leads to a declaration file that the build writes.
    File(Vec<u8>),
    /// `./a.json`, which leads to `a.d.json.ts`. TypeScript takes that for JSON.
    JsonFile(Vec<u8>),
    /// Removes what holds it. An [`Import`] that the file needs stays as it is.
    Drop,
}

impl Written {
    /// Whether the `with { .. }` after the specifier stays. `format`: of the importer.
    fn keeps_attributes(&self, kind: ImportKind, format: ModuleFormat) -> bool {
        match (self, kind, format) {
            // TS2856
            (_, ImportKind::Value, ModuleFormat::CommonJs) => false,
            (Written::Keep | Written::Drop | Written::Package(_), ..) => true,
            // TS1543
            (Written::JsonFile(_), ImportKind::Value, ModuleFormat::Esm) => true,
            // The user's `declare module "*" with { type: "text" }` would win over the file.
            _ => false,
        }
    }
}

/// `None`: the JavaScript doesn't import what the specifier names.
pub type LinkageOf<'a> = &'a (dyn Fn(&[u8]) -> Option<Linkage> + Sync);

/// `text` is the declaration file emitted for `file`, or that file's own text if it is one.
pub fn resolve_imports(
    checker: &mut Checker<'_, '_>,
    file: FileId,
    text: &[u8],
    linkage_of: LinkageOf<'_>,
) -> Declarations {
    let imports = resolve_imports_in(None, checker, (file, file), text, linkage_of);
    with_globals(checker, (&[file], Some(file)), text, imports)
}

/// The declaration file for a [`Target::Described`] that `owner` leads to. `None`: no file can say the same.
pub fn describe(
    checker: &mut Checker<'_, '_>,
    owner: FileId,
    (source, described): (&[u8], Described),
    linkage_of: LinkageOf<'_>,
) -> Option<Declarations> {
    let parts = match described {
        Described::Json(module) | Described::Ambient(module) => checker.describe_module(module)?,
        Described::Globals(file) => checker.describe_globals(file),
        Described::Copy(file) => {
            let text = checker.file_text(file)?;
            let imports = resolve_imports_in(None, checker, (file, owner), text, linkage_of);
            return Some(with_globals(checker, (&[file], Some(file)), text, imports));
        }
    };
    let from: Vec<FileId> = parts.iter().map(|it| it.0).collect();
    let (mut text, mut imports) = (Vec::new(), Vec::new());
    for (file, part) in parts {
        let of_part = resolve_imports_in(Some(source), checker, (file, owner), &part, linkage_of);
        imports.extend(of_part.into_iter().map(|it| it.moved_by(text.len() as u32)));
        text.extend(part);
    }
    Some(with_globals(checker, (&from, None), &text, imports))
}

impl Import {
    fn added(start: usize, kind: ImportKind, target: Target) -> Import {
        Import {
            start: start as u32,
            end: start as u32 + 2,
            end_of_attributes: start as u32 + 2,
            kind,
            holder: None,
            invalid_star: None,
            default: ImportedDefault::None,
            lost: Lost::Types,
            target,
        }
    }

    pub fn source(&self) -> Option<&[u8]> {
        match &self.target {
            Target::Source(source) | Target::Described(source, _) => Some(source),
            Target::Package(..) | Target::Unresolved(..) | Target::Optional => None,
        }
    }

    /// `Some` if it stays, and names a package that those who install this one don't get: the name, if it isn't
    /// the specifier.
    pub fn unlisted(&self) -> Option<(Option<&[u8]>, &Unlisted)> {
        match (&self.target, &self.holder) {
            (Target::Package(name, Some(unlisted)), None) => Some((name.as_deref(), unlisted)),
            _ => None,
        }
    }

    /// `Some` if it stays, and leads nowhere for those who install the package.
    pub fn untyped(&self) -> Option<(&Untyped, &Option<Location>)> {
        match (&self.target, &self.holder) {
            (Target::Unresolved(why, location), None) => Some((why, location)),
            _ => None,
        }
    }

    fn moved_by(self, offset: u32) -> Import {
        Import {
            start: self.start + offset,
            end: self.end + offset,
            end_of_attributes: self.end_of_attributes + offset,
            holder: (self.holder).map(|(it, with)| (it.start + offset..it.end + offset, with)),
            invalid_star: self.invalid_star.map(|it| it + offset),
            ..self
        }
    }
}

impl Declarations {
    pub fn add(&mut self, line: &[u8]) {
        if self.text.last().is_some_and(|&it| it != b'\n') {
            self.text.push(b'\n');
        }
        self.text.extend_from_slice(line);
    }

    /// `before`, a specifier that leads to `source`, and `after`.
    pub fn add_import(&mut self, before: &[u8], source: &[u8], after: &[u8]) -> &mut Import {
        self.add(before);
        let target = Target::Source(source.to_vec());
        let added = Import::added(self.text.len(), ImportKind::Other, target);
        self.text.extend([b"\"\"", after].concat());
        self.imports.push_mut(added)
    }

    fn add_reference(&mut self, target: Target) {
        let (before, after) = (b"/// <reference path=", b"\"\" />\n");
        let hashbang = Some(&self.text).filter(|it| it.starts_with(b"#!"));
        let at = hashbang.and_then(|it| strings::index_of_char_usize(it, b'\n'));
        let at = at.map_or(0, |it| it + 1);
        self.text.splice(at..at, [&before[..], after].concat());
        let moved = std::mem::take(&mut self.imports).into_iter();
        let added = Import::added(at + before.len(), ImportKind::Reference, target);
        let moved = moved.map(|it| it.moved_by((before.len() + after.len()) as u32));
        self.imports = std::iter::once(added).chain(moved).collect();
    }
}

fn as_module() -> SummaryOptions {
    SummaryOptions {
        every_file_is_a_module: true,
        ..SummaryOptions::default()
    }
}

fn parse<'s>(session: &'s Session, atoms: &Interner<'s>, text: &[u8]) -> File<'s> {
    bun_sema_parser::summarize_as(as_module(), session.arena(), b"a.d.ts", text, atoms)
}

/// `from`: the files that `text` was written for, and the one that it stands for.
fn with_globals(
    checker: &Checker<'_, '_>,
    from: (&[FileId], Option<FileId>),
    text: &[u8],
    imports: Vec<Import>,
) -> Declarations {
    let session = Session::new();
    let atoms = Interner::new_in(&session);
    let parsed = parse(&session, &atoms, text);
    let blocks = parsed.modules.iter();
    let mut declarations = Declarations {
        text: text.to_vec(),
        imports,
        has_export_assignment: (parsed.ids(parsed.body))
            .chain(
                (blocks.filter(|_| !parsed.has_module_syntax)).flat_map(|it| parsed.ids(it.body)),
            )
            .any(|it| matches!(parsed[it].kind, StmtKind::ExportAssign(_))),
        is_module: parsed.has_module_syntax,
        declares_globals: has_globals(&parsed, &atoms),
    };
    for global in checker.globals_named_by((&parsed, text), &atoms, from) {
        let (NamedGlobal::Import(file, _) | NamedGlobal::Reference(file)) = global;
        let path = checker.source_path(file);
        if (declarations.imports.iter()).any(|it| it.source() == Some(path)) {
            continue;
        }
        let NamedGlobal::Import(_, name) = global else {
            declarations.add_reference(Target::Source(path.to_vec()));
            continue;
        };
        // `env.globals.d.ts` for `env.d.ts`
        let (stem, extension) = path.split_at(remove_file_extension(path).len());
        let source = [stem, b".globals*", extension].concat();
        let before = [b"import { ", name, b" } from "].concat();
        declarations.add_import(&before, b"", b";\n").target =
            Target::Described(source, Described::Globals(file));
    }
    declarations
}

/// The specifiers of `text` are those of `file`. `described`: `text` is a part of the description of this source.
fn resolve_imports_in(
    described: Option<&[u8]>,
    checker: &mut Checker<'_, '_>,
    (file, owner): (FileId, FileId),
    text: &[u8],
    linkage_of: LinkageOf<'_>,
) -> Vec<Import> {
    let session = Session::new();
    let atoms = Interner::new_in(&session);
    let parsed = parse(&session, &atoms, text);
    let top_level = || parsed.ids(parsed.body);
    let has_other_module_syntax =
        described.is_some() || top_level().any(|it| binds_or_exports(&parsed, it));
    // A declaration file exports all that it declares, unless it has something like `export {}`.
    let exports_implicitly =
        !has_other_module_syntax && top_level().any(|it| declares_a_name(&parsed, it));
    let is_unchecked = described.is_none() && parsed.check_directive == Some(false);

    let rewritten = checker.rewritten_specifiers(file);
    let mut list: Vec<Import> = Vec::new();
    let mut locations = FxHashMap::default();
    let statements: Vec<StmtId> = top_level().collect();
    let heirs = find_heirs(&parsed);
    let source = checker.p.files.hir(file);
    let in_blocks = source.modules.iter().flat_map(|it| source.ids(it.body));
    let mut of_source: Vec<StmtId> = source.ids(source.body).chain(in_blocks).collect();
    of_source.sort_by_number(|&it| source[it].start);
    let mut add = |start: u32, specifier: &[u8], kind: SpecifierKind, mode: ResolutionMode| {
        let Some(end) = end_of_string_literal(text, start as usize) else {
            return;
        };
        // The emit can have rewritten it. `file` and the bundler know it as it was.
        let first = rewritten.partition_point(|it| &it.0[..] < specifier);
        let before_rewrite = rewritten.get(first).filter(|it| it.0 == specifier);
        let specifier = before_rewrite.map_or(specifier, |it| &it.1[..]);
        let range = |it: StmtId| (parsed[it].start, parsed[it].loc.end);
        let holds = |it: StmtId| (range(it).0..range(it).1).contains(&start);
        let started = statements.partition_point(|&it| parsed[it].start <= start);
        let at_top = statements[..started]
            .last()
            .copied()
            .filter(|&it| holds(it));
        let statement = (parsed.imports.iter().map(|it| it.stmt))
            .find(|&it| kind == SpecifierKind::SideEffect && holds(it));
        let makes_module = !has_other_module_syntax && statement.is_some() && statement == at_top;
        let linkage = linkage_of(specifier).or_else(|| {
            checker
                .names_a_dependency(owner, specifier)
                .then_some(Linkage::External)
        });
        let is_in_block = kind != SpecifierKind::ImportType && is_in_block(&parsed, start);
        let (mut attributes, end_of_attributes) = attributes_after(end, (&parsed, text), &atoms);
        let of_values = at_top.filter(|&it| imports_values(&parsed, it));
        let loading = of_values.filter(|_| end_of_attributes > end);
        if is_in_block {
            attributes.clear();
        }
        let mut resolve = |attributes: &[(&[u8], &[u8])]| {
            let named = (specifier, attributes);
            match checker.resolve_declared_import((file, owner), named, kind, mode, linkage) {
                DeclaredImport::Ambient(module, _)
                    if !attributes.is_empty() && checker.describe_module(module).is_none() =>
                {
                    DeclaredImport::Unresolved
                }
                declared => declared,
            }
        };
        let declared = match loading.map(|it| parsed[it].kind) {
            None | Some(StmtKind::Import(_)) => resolve(&attributes),
            Some(statement) => {
                // A loader's pattern is usually an `export =`, which `export *` can't name. An external file may lose the attribute.
                let can_use_pattern = matches!(statement, StmtKind::ExportNamed(_))
                    && linkage != Some(Linkage::External);
                resolve_re_export((specifier, &attributes), can_use_pattern, &mut resolve)
            }
        };
        // `/** @ts-ignore */ import("../node_modules/a").A` looks for types that the user may have installed.
        let is_optional = matches!(declared, DeclaredImport::Unresolved)
            && statement.is_none()
            && (kind.is_source_phase()
                || may_be_missing(&parsed, start, at_top)
                || !loads_data(&attributes)
                    && (is_unchecked || is_under_directive(start, (&parsed, text))));
        let default = match imports_default(&parsed, holds) {
            false => ImportedDefault::None,
            true if checker.is_its_own_default(file, &declared) => ImportedDefault::WholeModule,
            true => ImportedDefault::Export,
        };
        // A statement in `declare module "a" { .. }` can't have a relative specifier (TS2439).
        let keeps_its_name = is_in_block
            && !matches!(
                declared,
                DeclaredImport::Unresolved | DeclaredImport::Package(..)
            );
        let imports_at_top = at_top.filter(|_| kind == SpecifierKind::Import);
        let invalid_star = imports_at_top.and_then(|it| match parsed[it].kind {
            StmtKind::ExportStar {
                alias, star_pos, ..
            } if alias.is_none() && checker.has_export_assignment(&declared) => Some(star_pos),
            _ => None,
        });
        let import_kind = match of_values {
            Some(_) if kind != SpecifierKind::ImportType => ImportKind::Value,
            _ => ImportKind::Other,
        };
        let has_to_stay = makes_module && exports_implicitly;
        let holder = statement.map(range).filter(|_| !has_to_stay);
        let holder = holder.map(|(start, end)| match makes_module {
            true => (start..end, Replacement::EmptyExport),
            false => (start..end, Replacement::Nothing),
        });
        let binding = at_top.filter(|_| kind != SpecifierKind::ImportType);
        let lost = match binding.and_then(|it| heirs.get(&it)) {
            Some(&heir) => Lost::Inherited(atoms.bytes(heir).to_vec()),
            None if binding.is_some_and(|it| exports_all(parsed[it].kind)) => Lost::Exports,
            None => Lost::Types,
        };
        let mut located = |lost: &Lost| {
            let location = locations.entry((specifier.to_vec(), discriminant(lost)));
            let location = location.or_insert_with(|| {
                let names = binding.map(|it| names_declared_by(&parsed, it));
                let name = names.and_then(|it| Some(atoms.bytes(it.first()?.0)));
                locate(checker, (file, &of_source), specifier, (lost, name))
            });
            location.clone()
        };
        let target = match target_of(checker, (file, specifier, &attributes), declared) {
            _ if keeps_its_name => Target::Package(None, None),
            _ if is_optional => Target::Optional,
            Target::Unresolved(..) if has_to_stay => Target::Source(
                described
                    .unwrap_or_else(|| checker.file_path(file))
                    .to_vec(),
            ),
            Target::Unresolved(why, _) if holder.is_none() => {
                Target::Unresolved(why, located(&lost))
            }
            Target::Package(name, Some(unlisted)) => {
                // The user can accept it like an error of the file. No comment can be above a type that is inferred,
                // so one above an import of the package in the source is for that too.
                let package = split_package_name(name.as_deref().unwrap_or(specifier)).0;
                let is_accepted_above = |it: &SpecifierUse| {
                    split_package_name(checker.p.files.atoms.bytes(it.spec)).0 == package
                        && is_statement_under_directive(it.pos, source, &of_source)
                };
                let is_accepted = holder.is_some()
                    || is_in_block
                    || is_unchecked
                    || is_under_directive(start, (&parsed, text))
                    || may_be_missing(&parsed, start, at_top)
                    || unlisted.is_inferred && source.specifier_uses.iter().any(is_accepted_above);
                let unlisted = (!is_accepted).then(|| Unlisted {
                    location: located(&lost),
                    ..unlisted
                });
                Target::Package(name, unlisted)
            }
            target => target,
        };
        list.push(Import {
            start,
            end: end as u32,
            end_of_attributes: end_of_attributes as u32,
            kind: import_kind,
            holder,
            invalid_star,
            default,
            lost,
            target,
        });
    };
    for use_of in parsed.specifier_uses.iter() {
        add(
            use_of.pos,
            atoms.bytes(use_of.spec),
            use_of.kind,
            use_of.mode,
        );
    }
    // In a module, `declare module "./a" { .. }` augments what `./a` names. In a script it declares the name.
    for module in parsed.modules.iter().filter(|_| parsed.has_module_syntax) {
        if let ModuleName::String(name) = module.name {
            let (kind, mode) = (SpecifierKind::Import, ResolutionMode::None);
            add(module.name_pos, atoms.bytes(name), kind, mode);
        }
    }
    for &(kind, value, pos, _) in parsed.references.iter() {
        let value = atoms.bytes(value);
        let Some(target) = checker.resolve_declared_reference(file, kind, value) else {
            continue;
        };
        let target = target_of(checker, (file, value, &[]), DeclaredImport::File(target));
        list.push(Import {
            end: pos + value.len() as u32 + 1,
            ..Import::added(
                pos.saturating_sub(1) as usize,
                ImportKind::Reference,
                target,
            )
        });
    }
    list.sort_by_number(|import| import.start);
    list
}

/// The file keeps its types unless a `type` attribute makes another kind of value of it.
#[optimize(size)]
fn resolve_re_export<'p>(
    (specifier, attributes): (&[u8], &[(&[u8], &[u8])]),
    can_use_pattern: bool,
    resolve: &mut dyn FnMut(&[(&[u8], &[u8])]) -> DeclaredImport<'p>,
) -> DeclaredImport<'p> {
    let of_file = resolve(&[]);
    let own = match (Loader::of_specifier(specifier), &of_file) {
        (_, DeclaredImport::Json(_)) => Loader::Json,
        (None, DeclaredImport::File(_) | DeclaredImport::Package(..)) => Loader::Js,
        (own, _) => own.unwrap_or(Loader::File),
    };
    let loader = loader_named_by(attributes)
        .filter(|it| !it.is_ignored_by_re_export_of(specifier))
        .unwrap_or(own);
    let both = |is: fn(Loader) -> bool| is(own) && is(loader);
    if (loader == own && !matches!(of_file, DeclaredImport::Unresolved))
        || both(Loader::is_data)
        || both(Loader::is_javascript_like)
    {
        return of_file;
    }
    // The pattern for data has no named exports.
    if can_use_pattern
        && !loader.is_data()
        && let pattern @ DeclaredImport::Ambient(module, _) = resolve(attributes)
        && !matches!(of_file, DeclaredImport::Ambient(same, _) if same == module)
    {
        return pattern;
    }
    // Only the project can have declared what an unknown extension holds.
    let is_declared = own == Loader::File && loader != Loader::Binary;
    match is_declared || both(|it| matches!(it, Loader::File | Loader::Text | Loader::Md)) {
        true => of_file,
        false => DeclaredImport::Unresolved,
    }
}

fn loader_named_by(attributes: &[(&[u8], &[u8])]) -> Option<Loader> {
    Loader::from_type_attribute(attributes.iter().find(|it| it.0 == b"type")?.1)
}

fn loads_data(attributes: &[(&[u8], &[u8])]) -> bool {
    loader_named_by(attributes).is_some_and(|it| !it.is_javascript_like())
}

/// True if a `@ts-ignore` or `@ts-expect-error` is on the line above `pos`, or on its own, where the emit can move it.
fn is_under_directive(pos: u32, (parsed, text): (&File<'_>, &[u8])) -> bool {
    let last = parsed.comment_directives.iter().rfind(|it| it.end <= pos);
    let between = last.and_then(|it| text.get(it.end as usize..=pos as usize));
    between.is_some_and(|it| {
        let lines = strings::split(it, b"\n").skip(1).map(<[u8]>::trim_ascii);
        let mut code = lines.filter(|it| !it.is_empty() && !it.starts_with(b"//"));
        code.nth(1).is_none()
    })
}

/// True if the statement of `source` that has `pos` is under a directive in a comment that the declaration file keeps
/// above what it declares: `/** */` or `/*! */`. `statements`: those of `source`, in order.
fn is_statement_under_directive(pos: u32, source: &File<'_>, statements: &[StmtId]) -> bool {
    let started = &statements[..statements.partition_point(|&it| source[it].start <= pos)];
    let holder = started.last().filter(|&&it| pos < source[it].loc.end);
    let start = holder.map_or(pos, |&it| source[it].start);
    let directive = source.comment_directives.iter().rfind(|it| it.end <= start);
    let is_kept = directive.is_some_and(|it| {
        let (line, before) = (
            &source.text[it.start as usize..],
            &source.text[..it.end as usize],
        );
        let comment = strings::last_index_of(before, b"/*").map(|opening| &before[opening..]);
        let is_jsdoc = matches!(comment, Some([_, _, b'*', next, _, ..]) if *next != b'/');
        let is_pinned = matches!(comment, Some([_, _, b'!', _, _, _, ..]));
        !line.trim_ascii_start().starts_with(b"//") && (is_jsdoc || is_pinned)
    });
    is_kept && is_under_directive(start, (source, &source.text))
}

/// The attributes after `end`, except for `resolution-mode`, and [`Import::end_of_attributes`].
fn attributes_after<'a>(
    end: usize,
    (parsed, text): (&File<'_>, &[u8]),
    atoms: &'a Interner<'_>,
) -> (Vec<(&'a [u8], &'a [u8])>, usize) {
    let after = |at: usize, byte: u8| {
        let at = skip_trivia(text, at);
        (text.get(at) == Some(&byte)).then_some(at + 1)
    };
    // `import("a", { with: { .. } })`
    let in_braces = after(end, b',').and_then(|it| after(it, b'{'));
    let keyword = skip_trivia(text, in_braces.unwrap_or(end)) as u32;
    let found = parsed.import_attributes.iter().find(|it| it.0 == keyword);
    let Some((object, ExprKind::Object(all))) = found.map(|it| (it.1, parsed[it.1].kind)) else {
        return (Vec::new(), end);
    };
    let names = all.iter().filter_map(|it| parsed[it].key.name());
    let values = names.filter_map(|it| Some((it, parsed.import_attribute(object, it)?)));
    let values = values.map(|(name, value)| (atoms.bytes(name), atoms.bytes(value)));
    let values: Vec<_> = values.filter(|it| it.0 != b"resolution-mode").collect();
    let last = parsed[object].end as usize;
    let last = match in_braces {
        _ if values.is_empty() && !all.is_empty() => None,
        Some(_) => after(after(last, b',').unwrap_or(last), b'}'),
        None => Some(last),
    };
    (values, last.unwrap_or(end))
}

/// By import statement: the first class or interface at the top of the file that extends one of its names.
fn find_heirs(parsed: &File<'_>) -> FxHashMap<StmtId, Atom> {
    let imported = find_imported_names(parsed);
    let mut heirs = FxHashMap::default();
    for statement in parsed.ids(parsed.body).rev() {
        let (name, bases): (Atom, Vec<Atom>) = match parsed[statement].kind {
            StmtKind::Class(it) if parsed[it].extends.is_some() => {
                let base = names_of_entity(parsed, parsed[it].extends).and_then(|mut it| it.pop());
                (parsed[it].name, base.into_iter().collect())
            }
            StmtKind::Interface(it) => {
                let bases = parsed.ids(parsed[it].extends);
                let bases = bases.filter_map(|base| match parsed[base].kind {
                    TypeNodeKind::Ref { name, .. } => parsed.texts(name).next(),
                    _ => None,
                });
                (parsed[it].name, bases.collect())
            }
            _ => continue,
        };
        let name = if name.is_some() { name } else { known::default };
        heirs.extend(
            bases
                .iter()
                .filter_map(|it| Some((*imported.get(it)?, name))),
        );
    }
    heirs
}

fn imports_values(parsed: &File<'_>, statement: StmtId) -> bool {
    match parsed[statement].kind {
        StmtKind::Import(it) => !parsed[it].type_only,
        StmtKind::ExportNamed(it) => !parsed[it].type_only,
        StmtKind::ExportStar { type_only, .. } => !type_only,
        _ => false,
    }
}

/// True for `declare module "a" { .. }` and `export {} from "a"`, which aren't errors in a declaration file without `a`.
fn may_be_missing(parsed: &File<'_>, start: u32, statement: Option<StmtId>) -> bool {
    parsed.modules.iter().any(|it| it.name_pos == start)
        || matches!(statement.map(|it| parsed[it].kind), Some(StmtKind::ExportNamed(it)) if parsed[it].items.is_empty())
}

/// True if files that don't import the TypeScript file at `path` see what it declares.
pub fn declares_globals(path: &[u8], text: &[u8]) -> bool {
    let session = Session::new();
    let atoms = Interner::new_in(&session);
    let parsed = bun_sema_parser::summarize_as(as_module(), session.arena(), path, text, &atoms);
    has_globals(&parsed, &atoms)
}

fn has_globals(parsed: &File<'_>, atoms: &Interner<'_>) -> bool {
    let is_seen_everywhere = |name: ModuleName| match name {
        ModuleName::Ident(_) => false,
        ModuleName::String(name) => !is_relative(atoms.bytes(name)),
        ModuleName::Global => true,
    };
    !parsed.has_module_syntax
        || parsed.modules.iter().any(|it| is_seen_everywhere(it.name))
        || (parsed.ids(parsed.body))
            .any(|it| matches!(parsed[it].kind, StmtKind::ExportAsNamespace(_)))
}

fn target_of(
    checker: &Checker<'_, '_>,
    (file, specifier, attributes): (FileId, &[u8], &[(&[u8], &[u8])]),
    declared: DeclaredImport<'_>,
) -> Target {
    match declared {
        DeclaredImport::File(file) => {
            let source = checker.source_path(file).to_vec();
            match checker.is_installed(file) && checker.file_text(file).is_some() {
                true => Target::Described(source, Described::Copy(file)),
                false => Target::Source(source),
            }
        }
        DeclaredImport::Json(module) => {
            let source = [checker.file_path(module.file), b".ts"].concat();
            Target::Described(source, Described::Json(module))
        }
        DeclaredImport::Ambient(module, pattern) => {
            // `a:*` and `a/*` get the same name, and a source can have it too.
            let unique = match checker.is_augmented_match(module) {
                true => specifier,
                false => pattern,
            };
            let unique = [unique, checker.attributes_of_pattern(module)].concat();
            let directory = format!("*{}/", hex_lower(&unique));
            let name = [directory.as_bytes(), &file_name_of_pattern(pattern), b".ts"].concat();
            let source = join(parent_directory(checker.file_path(module.file)), &name);
            Target::Described(source, Described::Ambient(module))
        }
        DeclaredImport::Package(name, Dependency::Assumed) => Target::Package(name, None),
        DeclaredImport::Package(
            name,
            Dependency::Unlisted {
                has_types_package,
                is_inferred,
            },
        ) => {
            let unlisted = Unlisted {
                has_types_package,
                is_inferred,
                location: None,
            };
            Target::Package(name, Some(unlisted))
        }
        DeclaredImport::Unresolved => match loads_data(attributes) {
            true => Target::Unresolved(Untyped::Loaded, None),
            false => Target::Unresolved(checker.why_untyped(file, specifier), None),
        },
    }
}

/// `statements`: those of `file`, in order. `name`: one that the statement with `specifier` declares.
fn locate(
    checker: &Checker<'_, '_>,
    (file, statements): (FileId, &[StmtId]),
    specifier: &[u8],
    (lost, name): (&Lost, Option<&[u8]>),
) -> Option<Location> {
    let (text, starts) = checker.find_specifier(file, specifier);
    let (source, atoms) = (checker.p.files.hir(file), &checker.p.files.atoms);
    let is_meant = |&&start: &&u32| {
        let started = &statements[..statements.partition_point(|&it| source[it].start <= start)];
        let holder = started.last().filter(|&&it| start < source[it].loc.end);
        let names = holder.map_or(Vec::new(), |&it| names_declared_by(source, it));
        holder.is_some_and(|&it| exports_all(source[it].kind)) == matches!(lost, Lost::Exports)
            && name.is_none_or(|name| names.iter().any(|it| atoms.bytes(it.0) == name))
    };
    let start = starts.iter().find(is_meant);
    let range = start.or_else(|| starts.first()).and_then(|&start| {
        let len = end_of_string_literal(text, start as usize)? as i32 - start as i32;
        let loc = Loc {
            start: start as i32,
        };
        Some(bun_ast::Range { loc, len })
    });
    let source = Source::init_path_string(to_native(checker.file_path(file)), text);
    Location::init_or_null(Some(&source), range.unwrap_or(bun_ast::Range::NONE))
}

/// `*.txt` is `_.txt`. The package is installed on Windows too, and `!a` in its `files` leaves `a` out.
fn file_name_of_pattern(pattern: &[u8]) -> Vec<u8> {
    let is_allowed = |byte: u8| byte > 31 && !strings::contains_char(b"<>:\"/\\|?*!", byte);
    (pattern.iter())
        .map(|&byte| if is_allowed(byte) { byte } else { b'_' })
        .collect()
}

/// True if `pos` is after the name of a `declare module`, and before its end.
fn is_in_block(parsed: &File<'_>, pos: u32) -> bool {
    (parsed.modules.iter()).any(|it| it.name_pos < pos && pos < parsed[it.stmt].loc.end)
}

/// `isAnExternalModuleIndicatorNode`, except for `import "m";`.
fn binds_or_exports(parsed: &File<'_>, statement: StmtId) -> bool {
    let modifiers = parsed.modifiers_to_flags(parsed.stmt_modifiers(statement));
    match parsed[statement].kind {
        StmtKind::Import(it) => {
            let import = &parsed[it];
            import.default.is_some() || import.namespace.is_some() || import.has_named_imports
        }
        StmtKind::ImportEquals(it)
            if matches!(parsed[it].target, ImportEqualsTarget::Require(_)) =>
        {
            true
        }
        StmtKind::ExportNamed(_)
        | StmtKind::ExportStar { .. }
        | StmtKind::ExportDefault(_)
        | StmtKind::ExportAssign(_) => true,
        _ => modifiers.contains(Flags::EXPORT),
    }
}

fn declares_a_name(parsed: &File<'_>, statement: StmtId) -> bool {
    match parsed[statement].kind {
        StmtKind::Module(it) => matches!(parsed[it].name, ModuleName::Ident(_)),
        kind => matches!(
            kind,
            StmtKind::Var(_)
                | StmtKind::Fn(_)
                | StmtKind::Class(_)
                | StmtKind::Interface(_)
                | StmtKind::TypeAlias(_)
                | StmtKind::Enum(_)
        ),
    }
}

/// True if the import or the export that `is_meant` names the default of a module.
fn imports_default(parsed: &File<'_>, is_meant: impl Fn(StmtId) -> bool) -> bool {
    let mut imports = parsed.imports.iter().filter(|it| is_meant(it.stmt));
    let mut exports = parsed.exports.iter().filter(|it| is_meant(it.stmt));
    imports.any(|import| {
        import.default.is_some()
            || (import.named.iter()).any(|it| parsed[it].imported == known::default)
    }) || exports.any(|export| (export.items.iter()).any(|it| parsed[it].local == known::default))
}

/// `text` with each import spelled as `write` says. The ranges of `imports` don't overlap and go from left to right.
pub fn write_imports(
    text: &[u8],
    imports: &[Import],
    module_format: ModuleFormat,
    write: &dyn Fn(&Import) -> Written,
) -> Vec<u8> {
    let mut out: Vec<u8> = Vec::with_capacity(text.len());
    let mut copied = 0;
    let mut has_empty_export = false;
    for import in imports {
        let (start, end) = (import.start as usize, import.end as usize);
        if start < copied || start >= end || end > text.len() {
            continue;
        }
        let written = write(import);
        let rest = match written.keeps_attributes(import.kind, module_format) {
            true => end,
            false => end.max(import.end_of_attributes as usize),
        };
        match (written, &import.holder) {
            (Written::Keep, _) | (Written::Drop, None) => {
                out.extend_from_slice(&text[copied..end]);
                copied = rest;
            }
            (Written::Package(it) | Written::File(it) | Written::JsonFile(it), _) => {
                if let Some(star) = import.invalid_star.map(|it| it as usize) {
                    out.extend([&text[copied..star], b"{}"].concat());
                    copied = star + 1;
                }
                out.extend_from_slice(&text[copied..start]);
                write_quoted(&it, text[start], import.kind, &mut out);
                copied = rest;
            }
            (Written::Drop, Some((holder, replacement))) => {
                let (start, end) = (holder.start as usize, holder.end as usize);
                if start < copied || end > text.len() {
                    continue;
                }
                out.extend_from_slice(&text[copied..start]);
                copied = end;
                match replacement {
                    Replacement::EmptyExport if !std::mem::replace(&mut has_empty_export, true) => {
                        out.extend_from_slice(b"export {};");
                    }
                    Replacement::EmptyExport | Replacement::Nothing => {
                        // The statement had a line to itself.
                        if out.last().is_none_or(|&byte| byte == b'\n') {
                            copied += line_ending(&text[copied..]).len();
                        }
                    }
                }
            }
        }
    }
    out.extend_from_slice(&text[copied.min(text.len())..]);
    out
}

/// True if the `export =` of `file` names an import of its own that has no types.
pub fn assigns_untyped_import(file: &Declarations) -> bool {
    let session = Session::new();
    let atoms = Interner::new_in(&session);
    let parsed = parse(&session, &atoms, &file.text);
    let imported = find_imported_names(&parsed);
    let mut name = find_export_assignment(&parsed).and_then(|it| it.1.last().copied());
    // `import a = b.c` can be circular.
    for _ in 0..imported.len() {
        let Some(&statement) = name.and_then(|it| imported.get(&it)) else {
            break;
        };
        let Stmt { kind, start, loc } = parsed[statement];
        if let StmtKind::ImportEquals(it) = kind
            && let ImportEqualsTarget::Entity(names) = parsed[it].target
        {
            name = parsed.texts(names).next();
            continue;
        }
        let import = (file.imports.iter()).find(|it| (start..loc.end).contains(&it.start));
        return import
            .is_some_and(|it| matches!(it.target, Target::Unresolved(..) | Target::Optional));
    }
    false
}

/// `import * as` of such a file is an error (TS2497), and TypeScript 7 hangs.
pub fn export_only_the_value(text: &mut Vec<u8>) {
    let session = Session::new();
    let atoms = Interner::new_in(&session);
    let parsed = parse(&session, &atoms, text);
    let Some((statement, names)) = find_export_assignment(&parsed) else {
        return;
    };
    let mut name = b"_exports".to_vec();
    while strings::contains(text, &name) {
        name.push(b'_');
    }
    let value: Vec<&[u8]> = names.iter().rev().map(|&it| atoms.bytes(it)).collect();
    let declaration = [
        b"declare const ",
        &name[..],
        b": typeof ",
        &value.join(&b'.'),
    ]
    .concat();
    let statement = parsed[statement].start as usize..parsed[statement].loc.end as usize;
    text.splice(
        statement,
        [&declaration[..], b";\nexport = ", &name, b";"].concat(),
    );
}

fn find_export_assignment(parsed: &File<'_>) -> Option<(StmtId, Vec<Atom>)> {
    (parsed.ids(parsed.body)).find_map(|it| match parsed[it].kind {
        StmtKind::ExportAssign(value) => Some((it, names_of_entity(parsed, value)?)),
        _ => None,
    })
}

/// `a.b` is `[b, a]`.
fn names_of_entity(parsed: &File<'_>, value: ExprId) -> Option<Vec<Atom>> {
    let mut value = Some(value).filter(|&it| is_entity_name_expression(parsed, it))?;
    let mut names = Vec::new();
    while let ExprKind::Dot { obj, name, .. } = parsed[value].kind {
        names.push(name);
        value = obj;
    }
    let ExprKind::Ident(name) = parsed[value].kind else {
        return None;
    };
    names.push(name);
    Some(names)
}

/// The names at the top of the file that only an import declares, and that statement.
fn find_imported_names(parsed: &File<'_>) -> FxHashMap<Atom, StmtId> {
    let names = |it: StmtId| {
        names_declared_by(parsed, it)
            .into_iter()
            .map(move |name| (name.0, it))
    };
    let is_import = |&it: &StmtId| {
        matches!(
            parsed[it].kind,
            StmtKind::Import(_) | StmtKind::ImportEquals(_)
        )
    };
    let mut imported: FxHashMap<_, _> = parsed
        .ids(parsed.body)
        .filter(is_import)
        .flat_map(names)
        .collect();
    let declarations = (parsed.ids(parsed.body)).filter(|&it| declares_a_name(parsed, it));
    for (name, _) in declarations.flat_map(names) {
        imported.remove(&name);
    }
    imported
}

fn exports_all(kind: StmtKind) -> bool {
    matches!(kind, StmtKind::ExportStar { alias, .. } if alias.is_none())
}

fn write_quoted(specifier: &[u8], quote: u8, kind: ImportKind, out: &mut Vec<u8>) {
    let has_escapes = kind != ImportKind::Reference;
    let quote = match !has_escapes && strings::contains_char(specifier, quote) {
        true if quote == b'"' => b'\'',
        true => b'"',
        false => quote,
    };
    out.push(quote);
    for &byte in specifier {
        if has_escapes && (byte == quote || byte == b'\\') {
            out.push(b'\\');
        }
        out.push(byte);
    }
    out.push(quote);
}

fn line_ending(text: &[u8]) -> &[u8] {
    match text {
        [b'\r', b'\n', ..] => b"\r\n",
        [b'\n', ..] => b"\n",
        _ => b"",
    }
}

fn end_of_string_literal(text: &[u8], start: usize) -> Option<usize> {
    let quote = *text.get(start).filter(|it| matches!(it, b'"' | b'\''))?;
    let mut at = start + 1;
    loop {
        match *text.get(at)? {
            b'\\' => at += 2,
            byte if byte == quote => return Some(at + 1),
            _ => at += 1,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use bstr::BStr;

    fn import(start: u32, end: u32, statement: Option<Range<u32>>) -> Import {
        Import {
            end,
            holder: statement.map(|it| (it, Replacement::Nothing)),
            ..Import::added(
                start as usize,
                ImportKind::Other,
                Target::Package(None, None),
            )
        }
    }

    fn written(text: &str, imports: &[Import], write: impl Fn(&Import) -> Written) -> String {
        let written = write_imports(text.as_bytes(), imports, ModuleFormat::Esm, &write);
        BStr::new(&written).to_string()
    }

    #[test]
    fn a_specifier_keeps_its_quotes() {
        let text = "export * from \"./a\";\nimport './b';\n";
        let imports = [import(14, 19, None), import(28, 33, None)];
        let write = |import: &Import| Written::File(format!("./{}.js", import.start).into());
        assert_eq!(
            written(text, &imports, write),
            "export * from \"./14.js\";\nimport './28.js';\n"
        );
    }

    #[test]
    fn a_quote_in_a_path_does_not_end_the_specifier() {
        let write = |_: &Import| Written::File(b"./it's".into());
        assert_eq!(written("'a'", &[import(0, 3, None)], write), r"'./it\'s'");
        let reference = Import {
            kind: ImportKind::Reference,
            ..import(0, 3, None)
        };
        assert_eq!(written("'a'", &[reference], write), "\"./it's\"");
        assert_eq!(end_of_string_literal(br"'it\'s';", 0), Some(7));
    }

    #[test]
    fn a_dropped_statement_takes_its_line_with_it() {
        for ending in ["\n", "\r\n"] {
            let text = format!("import \"./a\";{ending}export declare const b = 1;{ending}");
            let imports = [import(7, 12, Some(0..13))];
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
        let imports = [(7, 12, 0..13), (21, 26, 14..27)].map(|(start, end, statement)| Import {
            holder: Some((statement, Replacement::EmptyExport)),
            ..import(start, end, None)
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
            let name = file_name_of_pattern(pattern.as_bytes());
            assert_eq!(BStr::new(&name), expected);
        }
    }

    #[test]
    fn a_range_outside_the_text_is_left_alone() {
        let text = "export {};\n";
        let imports = [import(40, 44, Some(40..44))];
        assert_eq!(written(text, &imports, |_| Written::Drop), text);
        assert_eq!(
            written(text, &imports, |_| Written::File(b"./a.js".into())),
            text
        );
    }
}
