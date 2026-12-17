//! What the specifiers of an emitted declaration file name, and how a build that writes the file elsewhere spells them.

use std::cell::LazyCell;
use std::collections::BTreeSet;
use std::ops::Range;

use bun_core::fmt::hex_lower;
use bun_core::strings;
use bun_sema::atom::{Atom, Interner, known};
use bun_sema::check::spans::skip_trivia;
use bun_sema::check::{Checker, DeclaredImport, Linkage, NamedGlobal};
use bun_sema::hir::{
    CommentDirective, CommentDirectiveKind, ExprKind, File, Flags, ImportEqualsTarget, ModuleName,
    ResolutionMode, SpecifierKind, StmtId, StmtKind, TypeNode, TypeNodeKind,
};
use bun_sema::module_format::ModuleFormat;
use bun_sema::program::{FileId, Sym};
use bun_sema::resolve::{
    SummaryOptions, is_relative, join, parent_directory, remove_file_extension, split_package_name,
};
use bun_sema::session::Session;
use bun_sema::util::{FxHashMap, FxHashSet};
use bun_sort::SortByNumber;

/// What a module specifier or a `/// <reference path>` of a declaration file names.
#[derive(Debug, PartialEq, Eq)]
pub enum Target {
    /// A file, by its path. The build writes a declaration file for it.
    Source(Vec<u8>),
    /// The build writes a declaration file for it ([`describe`]) as if there were a file at this path.
    Described(Vec<u8>, Described),
    /// A package. `Some`: the specifier only resolves inside this project, and this name resolves anywhere.
    Package(Option<Vec<u8>>),
    /// Nothing that has types.
    Unresolved,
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
    /// Exports `any`, for what comes from a module without types.
    Untyped(UntypedExport),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum UntypedExport {
    /// One of each [`Meaning`] and one for import types, by name.
    Names,
    /// What `declare module "a" { .. }` adds.
    Augmented,
    /// `export =`, for `import a = require("a")`.
    Whole(Meaning),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Meaning {
    ValueAndType,
    Value,
}

/// The names of a file that have to get along with each other.
#[derive(Clone, Copy, PartialEq, Eq, Hash)]
enum Names {
    Local,
    Exported,
}

/// A module specifier or a `/// <reference path>` of a declaration file.
#[derive(Debug, PartialEq, Eq)]
pub struct Import {
    /// The specifier, with its quotes.
    pub start: u32,
    pub end: u32,
    /// The end of the `with { .. }` after it. `end` if there is none, or only a `resolution-mode`, which stays.
    pub end_of_attributes: u32,
    pub kind: ImportKind,
    /// The statement that holds it, if the file can do without.
    holder: Option<(Range<u32>, Replacement)>,
    clause: Option<Clause>,
    /// The lines that get a `// @ts-ignore`, because `any` can't say the same. Each can be split at this position.
    ignored: Vec<u32>,
    pub default: ImportedDefault,
    pub target: Target,
}

/// Replaces the text around a specifier.
#[derive(Debug, PartialEq, Eq)]
struct Clause {
    range: Range<u32>,
    before: Vec<u8>,
    after: &'static [u8],
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ImportKind {
    /// `import a from "a"` or `export { a } from "a"`, at the top of the file.
    Value,
    /// `import("a").A`
    Type,
    /// `import type`, `import a = require("a")`, `declare module "a"` and the statements in its block.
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
            (Written::Keep | Written::Package(_), ..) => true,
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
        Described::Untyped(export) => {
            // What TypeScript makes of a name and of an import type that it can't find. `T extends any` is `unknown`.
            let declared = b"declare const untyped: any, untypedValue: any;\n\
                /** @ts-ignore It has no types. */\n\
                type untyped<A = any, B = any, C = any, D = any> = untyped.any;\n\
                /** @ts-ignore It has no types. */\n\
                type untypedImport = {}[\"has no types\"];\n\
                declare namespace untyped {}\n\
                declare namespace untypedValue {}\n";
            let text: [&[u8]; 2] = match export {
                UntypedExport::Names => [
                    declared,
                    b"export { untyped, untypedValue, untypedImport };\n",
                ],
                UntypedExport::Augmented => [b"", b"export {};\n"],
                UntypedExport::Whole(Meaning::ValueAndType) => [declared, b"export = untyped;\n"],
                UntypedExport::Whole(Meaning::Value) => [declared, b"export = untypedValue;\n"],
            };
            return Some(Declarations {
                text: text.concat(),
                has_export_assignment: matches!(export, UntypedExport::Whole(_)),
                is_module: true,
                ..Default::default()
            });
        }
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
            clause: None,
            ignored: Vec::new(),
            default: ImportedDefault::None,
            target,
        }
    }

    pub fn source(&self) -> Option<&[u8]> {
        match &self.target {
            Target::Source(source) | Target::Described(source, _) => Some(source),
            Target::Package(_) | Target::Unresolved => None,
        }
    }

    /// True if what it imports is `any`.
    pub fn lacks_types(&self) -> bool {
        match self.target {
            Target::Described(_, Described::Untyped(_)) => self.kind != ImportKind::Reference,
            Target::Unresolved => self.holder.is_none(),
            _ => false,
        }
    }

    fn moved_by(self, offset: u32) -> Import {
        let moved = |it: &Range<u32>| it.start + offset..it.end + offset;
        Import {
            start: self.start + offset,
            end: self.end + offset,
            end_of_attributes: self.end_of_attributes + offset,
            holder: self.holder.map(|(it, with)| (moved(&it), with)),
            clause: self.clause.map(|it| Clause {
                range: moved(&it.range),
                ..it
            }),
            ignored: self.ignored.iter().map(|it| it + offset).collect(),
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
    // TypeScript doesn't load a file that is only augmented, so the blocks of two files wouldn't merge.
    let augmented = Described::Untyped(UntypedExport::Augmented);
    let sources: BTreeSet<Vec<u8>> = (declarations.imports.iter())
        .filter(|it| matches!(it.target, Target::Described(_, it) if it == augmented))
        .filter_map(|it| Some(it.source()?.to_vec()))
        .collect();
    for source in sources {
        declarations.add_reference(Target::Described(source, augmented));
    }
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

    let index = LazyCell::new(|| Index::of(&parsed));
    let rewritten = checker.rewritten_specifiers(file);
    let mut list: Vec<Import> = Vec::new();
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
        let at_top = top_level().find(|&it| holds(it));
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
        let mut declared = match loading.map(|it| parsed[it].kind) {
            None | Some(StmtKind::Import(_)) => resolve(&attributes),
            Some(statement) => {
                // A loader's pattern is usually an `export =`, which `export *` can't name. An external file may lose the attribute.
                let can_use_pattern = matches!(statement, StmtKind::ExportNamed(_))
                    && linkage != Some(Linkage::External);
                resolve_re_export((specifier, &attributes), can_use_pattern, &mut resolve)
            }
        };
        let is_missing = matches!(declared, DeclaredImport::Unresolved) && statement.is_none();
        let import_type = (is_missing && kind == SpecifierKind::ImportType)
            .then(|| index.import_type_at(start))
            .flatten();
        // `import("../node_modules/a").A` looks for types that the user may have installed.
        let is_optional = import_type.is_some_and(|it| !is_whole_value(it))
            && strings::rsplit_once(specifier, b"/node_modules/").is_some_and(|(_, installed)| {
                let of_package = linkage_of(split_package_name(installed).0);
                ![linkage, of_package].contains(&Some(Linkage::Bundled))
            })
            && directive_before(start, (&parsed, text)).is_some();
        if is_missing && (kind.is_source_phase() || is_optional) {
            declared = DeclaredImport::Package(None);
        }
        let is_untyped = matches!(declared, DeclaredImport::Unresolved);
        let default = match !is_untyped && imports_default(&parsed, holds) {
            false => ImportedDefault::None,
            true if checker.is_its_own_default(file, &declared) => ImportedDefault::WholeModule,
            true => ImportedDefault::Export,
        };
        // A statement in `declare module "a" { .. }` can't have a relative specifier (TS2439).
        let keeps_its_name = is_in_block
            && !matches!(
                declared,
                DeclaredImport::Unresolved | DeclaredImport::Package(_)
            );
        // `declare module "a";` has no types, so `URL` is still the global one after `import { URL } from "a"`.
        let is_declared =
            is_untyped && (!attributes.is_empty() || checker.has_module(file, specifier));
        let is_type = |name: Atom, among: Names| {
            checker.exports_own_type(file, atoms.bytes(name))
                || is_declared && checker.is_global_type(atoms.bytes(name))
                || index.types.contains(&(name, among))
        };
        let meaning_of = |name: Atom, among: Names| index.meaning_of((name, among), &is_type);
        let required = at_top.and_then(|it| match parsed[it].kind {
            StmtKind::ImportEquals(it) if is_untyped && kind == SpecifierKind::Require => {
                Some(meaning_of(parsed[it].name, Names::Local))
            }
            _ => None,
        });
        let imports_at_top = at_top.filter(|_| kind == SpecifierKind::Import);
        let clause = imports_at_top.and_then(|it| match parsed[it].kind {
            // JavaScript can have `export *` of a module with `export =`, which is an error here (TS2498).
            StmtKind::ExportStar {
                alias, star_pos, ..
            } if alias.is_none() && (is_untyped || checker.has_export_assignment(&declared)) => {
                Some((star_pos, b"{} from ".to_vec()))
            }
            _ if is_untyped => untyped_clause((&parsed, text), &atoms, (it, start), &meaning_of),
            _ => None,
        });
        let clause = clause.map(|(start, before)| Clause {
            range: start..end as u32,
            before,
            after: b"",
        });
        let import_kind = match kind {
            SpecifierKind::ImportType => ImportKind::Type,
            _ if of_values.is_some() => ImportKind::Value,
            _ => ImportKind::Other,
        };
        let mut clause = match import_type.filter(|_| is_untyped) {
            Some(it) => index.untyped_import_type(it, text),
            None => clause,
        };
        // A directive goes away with the text around it, which only `export { a }` copies.
        let is_copied =
            at_top.is_some_and(|it| matches!(parsed[it].kind, StmtKind::ExportNamed(_)));
        if let Some(clause) = clause.as_mut().filter(|_| !is_copied)
            && let Some(last) =
                (parsed.comment_directives.iter()).rfind(|it| clause.range.contains(&it.start))
        {
            let after = &text[last.end as usize..clause.range.end as usize];
            clause
                .before
                .extend(match strings::contains_char(after, b'\n') {
                    true => &b"// @ts-ignore\n"[..],
                    false => b"/* @ts-ignore */ ",
                });
        }
        let augments = |it: StmtId| matches!(parsed[it].kind, StmtKind::Module(it) if parsed[it].name_pos == start);
        let is_augmented = at_top.is_some_and(augments);
        let is_renamed = clause.is_some() || required.is_some() || is_augmented;
        let mut ignored = match (at_top, import_type) {
            _ if !is_missing || kind.is_source_phase() => Vec::new(),
            (_, Some(_)) if is_renamed => Vec::new(),
            (_, Some(it)) if is_untyped => vec![start_of_qualifier(&parsed, it)],
            (Some(it), None) if is_renamed => index.errors_with_names_of(&parsed, it),
            // TS2439 is at the start of the statement.
            _ => (parsed.modules.iter().flat_map(|it| parsed.ids(it.body)))
                .filter(|&it| is_in_block && holds(it))
                .map(|it| range(it).0)
                .max()
                .into_iter()
                .chain([start])
                .collect(),
        };
        ignored.retain(|&at| {
            let between = |it: &CommentDirective| &text[it.end as usize..at as usize];
            let directive = directive_before(at, (&parsed, text));
            !directive.is_some_and(|it| strings::contains_char(between(it), b'\n'))
        });
        let has_to_stay = makes_module && exports_implicitly;
        let holder = statement.map(range).filter(|_| !has_to_stay);
        let holder = holder.map(|(start, end)| match makes_module {
            true => (start..end, Replacement::EmptyExport),
            false => (start..end, Replacement::Nothing),
        });
        let target = match target_of(checker, specifier, declared) {
            _ if keeps_its_name => Target::Package(None),
            Target::Unresolved if has_to_stay => Target::Source(
                described
                    .unwrap_or_else(|| checker.file_path(file))
                    .to_vec(),
            ),
            Target::Unresolved if is_renamed || import_type.is_some() => {
                let (source, export) = match required {
                    // What's added to two modules can have the same name.
                    None if is_augmented => (
                        format!("*{}/_untyped-augmented.ts", hex_lower(specifier)),
                        UntypedExport::Augmented,
                    ),
                    None => ("_untyped.ts".into(), UntypedExport::Names),
                    Some(it @ Meaning::ValueAndType) => {
                        ("_untyped-module.ts".into(), UntypedExport::Whole(it))
                    }
                    Some(it @ Meaning::Value) => {
                        ("_untyped-value.ts".into(), UntypedExport::Whole(it))
                    }
                };
                Target::Described(source.into(), Described::Untyped(export))
            }
            target => target,
        };
        list.push(Import {
            start,
            end: end as u32,
            end_of_attributes: end_of_attributes as u32,
            kind: import_kind,
            holder,
            clause,
            ignored,
            default,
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
        let target = target_of(checker, value, DeclaredImport::File(target));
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
    use bun_ast::Loader;
    let of_file = resolve(&[]);
    let own = match (Loader::of_specifier(specifier), &of_file) {
        (_, DeclaredImport::Json(_)) => Loader::Json,
        (None, DeclaredImport::File(_) | DeclaredImport::Package(_)) => Loader::Js,
        (own, _) => own.unwrap_or(Loader::File),
    };
    let loader = (attributes.iter().find(|it| it.0 == b"type"))
        .and_then(|it| Loader::from_type_attribute(it.1))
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

/// The `@ts-ignore` or `@ts-expect-error` on the line of `pos`, where the emit can move it, or on the one above.
fn directive_before<'a>(
    pos: u32,
    (parsed, text): (&'a File<'_>, &[u8]),
) -> Option<&'a CommentDirective> {
    let last = parsed.comment_directives.iter().rfind(|it| it.end <= pos)?;
    let lines = strings::split(text.get(last.end as usize..=pos as usize)?, b"\n").skip(1);
    let lines = lines.map(<[u8]>::trim_ascii);
    let mut code = lines.filter(|it| !it.is_empty() && !it.starts_with(b"//"));
    code.nth(1).is_none().then_some(last)
}

/// `typeof import("a")`
fn is_whole_value(node: &TypeNode) -> bool {
    matches!(node.kind, TypeNodeKind::Import { name, is_typeof: true, .. } if name.is_empty())
}

/// The `A` of `import("a").A`, where it's an error that it's missing.
fn start_of_qualifier(parsed: &File<'_>, node: &TypeNode) -> u32 {
    let first = match node.kind {
        TypeNodeKind::Import { name, .. } => name.iter().next(),
        _ => None,
    };
    first.map_or(node.pos, |it| parsed[it].pos())
}

/// What each import without types has to know about its file.
#[derive(Default)]
struct Index<'a> {
    /// By position.
    imports_and_infers: Vec<&'a TypeNode>,
    types: FxHashSet<(Atom, Names)>,
    /// `export { a as b }`
    exported_as: FxHashMap<Atom, Vec<Atom>>,
    /// The `a` of `import b = a` and of `namespace b { export { a } }`.
    aliased: FxHashSet<Atom>,
    /// Where `a.B` and `a<1, 2, 3, 4, 5>` are, by `a`.
    errors: FxHashMap<Atom, Vec<u32>>,
}

impl<'a> Index<'a> {
    fn of(parsed: &'a File<'_>) -> Index<'a> {
        let mut index = Index::default();
        for node in parsed.types.iter() {
            match node.kind {
                TypeNodeKind::Import { .. } | TypeNodeKind::Infer(_) => {
                    index.imports_and_infers.push(node);
                }
                // `untyped` has four parameters.
                TypeNodeKind::Ref { name, args } if name.len() > 1 || args.len() > 4 => {
                    let first = name.iter().next().map_or(Atom::NONE, |it| parsed[it].text);
                    index.errors.entry(first).or_default().push(node.pos);
                }
                _ => {}
            }
        }
        index.imports_and_infers.sort_by_number(|it| it.pos);
        for it in parsed.ids(parsed.body) {
            let name = match parsed[it].kind {
                StmtKind::Interface(it) => parsed[it].name,
                StmtKind::TypeAlias(it) => parsed[it].name,
                _ => continue,
            };
            let modifiers = parsed.modifiers_to_flags(parsed.stmt_modifiers(it));
            index.types.insert((name, Names::Local));
            if modifiers.contains(Flags::DEFAULT) {
                index.types.insert((known::default, Names::Exported));
            } else if modifiers.contains(Flags::EXPORT) {
                index.types.insert((name, Names::Exported));
            }
        }
        for list in parsed.exports.iter().filter(|it| !it.has_module_specifier) {
            let is_in_block = is_in_block(parsed, parsed[list.stmt].start);
            for it in list.items.iter().map(|it| &parsed[it]) {
                match is_in_block {
                    true => _ = index.aliased.insert(it.local),
                    false => index
                        .exported_as
                        .entry(it.local)
                        .or_default()
                        .push(it.exported),
                }
            }
        }
        for it in parsed.import_equals.iter() {
            if let ImportEqualsTarget::Entity(name) = it.target
                && name.len() == 1
            {
                index.aliased.extend(name.iter().map(|it| parsed[it].text));
            }
        }
        index
    }

    fn import_type_at(&self, specifier: u32) -> Option<&'a TypeNode> {
        let all = &self.imports_and_infers;
        let before = &all[..all.partition_point(|it| it.pos < specifier)];
        before.last().copied().filter(|it| specifier < it.end)
    }

    /// `import("a").A<B>` is `import("a").untypedImport`. `None`: `B` declares a name or loads a file.
    fn untyped_import_type(&self, node: &TypeNode, text: &[u8]) -> Option<Clause> {
        let all = &self.imports_and_infers;
        let next = all.get(all.partition_point(|it| it.pos <= node.pos));
        let (before, after): (&[u8], &[u8]) = match is_whole_value(node) {
            true => (b"typeof import(", b").untyped "),
            false if next.is_some_and(|it| it.pos < node.end) => return None,
            false => (b"import(", b").untypedImport "),
        };
        // `typeof import("a")extends b`
        let is_glued = (text.get(node.end as usize)).is_some_and(u8::is_ascii_alphabetic);
        Some(Clause {
            range: node.pos..node.end,
            before: before.to_vec(),
            after: &after[..after.len() - usize::from(!is_glued)],
        })
    }

    /// `export { A } from "a"; export interface A {}` only takes the value, and so does `import { A as B } from "a"; export { B as A }`.
    fn meaning_of(
        &self,
        (name, among): (Atom, Names),
        is_type: &dyn Fn(Atom, Names) -> bool,
    ) -> Meaning {
        let is_passed_on = || {
            let mut exported_as = self.exported_as.get(&name).into_iter().flatten();
            self.aliased.contains(&name) || exported_as.any(|&it| is_type(it, Names::Exported))
        };
        match is_type(name, among) || among == Names::Local && is_passed_on() {
            true => Meaning::Value,
            false => Meaning::ValueAndType,
        }
    }

    fn errors_with_names_of(&self, parsed: &File<'_>, statement: StmtId) -> Vec<u32> {
        let names: Vec<Atom> = match parsed[statement].kind {
            StmtKind::Import(it) => (parsed[it].named.iter().map(|it| parsed[it].local))
                .chain([parsed[it].default, parsed[it].namespace])
                .collect(),
            StmtKind::ImportEquals(it) => vec![parsed[it].name],
            _ => Vec::new(),
        };
        let errors = names.iter().filter(|it| it.is_some());
        (errors
            .filter_map(|it| self.errors.get(it))
            .flatten()
            .copied())
        .collect()
    }
}

/// `import a, { b } from` is `import { untyped as a, untyped as b } from`.
fn untyped_clause(
    (parsed, text): (&File<'_>, &[u8]),
    atoms: &Interner<'_>,
    (statement, specifier): (StmtId, u32),
    meaning_of: &dyn Fn(Atom, Names) -> Meaning,
) -> Option<(u32, Vec<u8>)> {
    let untyped_as = |name: Atom, among: Names| match meaning_of(name, among) {
        Meaning::ValueAndType => &b"untyped as "[..],
        Meaning::Value => b"untypedValue as ",
    };
    let slice = |from: u32, to: u32| text.get(from as usize..to as usize);
    match parsed[statement].kind {
        StmtKind::Import(it) => {
            let keyword = |is_type_only: bool| if is_type_only { &b"type "[..] } else { b"" };
            let whole = [parsed[it].default, parsed[it].namespace].map(|it| (false, it));
            let named =
                (parsed[it].named.iter()).map(|it| (parsed[it].type_only, parsed[it].local));
            let names = whole.into_iter().chain(named).filter(|it| it.1.is_some());
            let names = names.map(|(is_type_only, name)| {
                let untyped_as = untyped_as(name, Names::Local);
                [b" ", keyword(is_type_only), untyped_as, atoms.bytes(name)].concat()
            });
            let names = names.collect::<Vec<_>>().join(&b',');
            let clause = [keyword(parsed[it].type_only), b"{", &names, b" } from "].concat();
            Some((parsed[it].clause_start, clause))
        }
        StmtKind::ExportNamed(it) => {
            let start = parsed[statement].start;
            let (mut clause, mut copied) = (Vec::new(), start);
            for it in parsed[it].items.iter().map(|it| &parsed[it]) {
                clause.extend(slice(copied, it.local_pos)?);
                clause.extend(untyped_as(it.exported, Names::Exported));
                copied = it.pos;
            }
            clause.extend(slice(copied, specifier)?);
            Some((start, clause))
        }
        StmtKind::ExportStar {
            alias,
            star_pos,
            alias_pos,
            ..
        } => {
            let quoted = end_of_string_literal(text, alias_pos as usize);
            let quoted = quoted.and_then(|end| slice(alias_pos, end as u32));
            let name = quoted.unwrap_or_else(|| atoms.bytes(alias));
            let untyped_as = untyped_as(alias, Names::Exported);
            Some((star_pos, [b"{ ", untyped_as, name, b" } from "].concat()))
        }
        // The block of a `declare module` can't import a file (TS2439).
        _ => None,
    }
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

fn imports_values(parsed: &File<'_>, statement: StmtId) -> bool {
    match parsed[statement].kind {
        StmtKind::Import(it) => !parsed[it].type_only,
        StmtKind::ExportNamed(it) => !parsed[it].type_only,
        StmtKind::ExportStar { type_only, .. } => !type_only,
        _ => false,
    }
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

fn target_of(checker: &Checker<'_, '_>, specifier: &[u8], declared: DeclaredImport<'_>) -> Target {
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
        DeclaredImport::Package(name) => Target::Package(name),
        DeclaredImport::Unresolved => Target::Unresolved,
    }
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
    let mut ignored: Vec<u32> = imports.iter().flat_map(|it| &it.ignored).copied().collect();
    ignored.sort_by_number(|&it| it);
    let mut ignored = ignored.into_iter().map(|it| it as usize).peekable();
    let mut ignore_until = |end: usize, copied: &mut usize, out: &mut Vec<u8>| {
        while let Some(at) = ignored.next_if(|&it| it <= end) {
            if let Some(before) = text.get(*copied..at) {
                out.extend_from_slice(before);
                *copied = at;
                ignore_last_line(out);
            }
        }
    };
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
        ignore_until(start, &mut copied, &mut out);
        match (written, &import.holder) {
            (Written::Keep, _) | (Written::Drop, None) => {
                out.extend_from_slice(&text[copied..end]);
                copied = rest;
            }
            (Written::Package(it) | Written::File(it) | Written::JsonFile(it), _) => {
                let clause =
                    (import.clause.as_ref()).filter(|it| it.range.start as usize >= copied);
                let from = clause.map_or(start, |it| it.range.start as usize);
                out.extend_from_slice(&text[copied..from]);
                out.extend(clause.iter().flat_map(|it| &it.before));
                write_quoted(&it, text[start], import.kind, &mut out);
                out.extend(clause.iter().flat_map(|it| it.after));
                copied = clause.map_or(rest, |it| rest.max(it.range.end as usize));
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
    ignore_until(text.len(), &mut copied, &mut out);
    out.extend_from_slice(&text[copied.min(text.len())..]);
    ignore_expected_errors(&mut out);
    out
}

/// A line that was an error can be fine with another specifier, and then the directive is one (TS2578).
fn ignore_expected_errors(text: &mut Vec<u8>) {
    let expects = b"@ts-expect-error";
    if !strings::contains(text, expects) {
        return;
    }
    let session = Session::new();
    let atoms = Interner::new_in(&session);
    let parsed = parse(&session, &atoms, text);
    let directives = parsed.comment_directives.iter().rev();
    let directives = directives.filter(|it| it.kind == CommentDirectiveKind::ExpectError);
    let found: Vec<usize> = directives
        .filter_map(|it| {
            let comment = &text[it.start as usize..it.end as usize];
            Some(it.start as usize + strings::index_of(comment, expects)?)
        })
        .collect();
    for at in found {
        text.splice(at..at + expects.len(), *b"@ts-ignore");
    }
}

/// A line that can start in a comment or a string ends with the directive instead.
fn ignore_last_line(out: &mut Vec<u8>) {
    let line = strings::last_index_of_char(out, b'\n').map_or(0, |it| it + 1);
    let (above, last) = (out[..line].trim_ascii_end(), &out[line..]);
    if above.ends_with(b"// @ts-ignore") {
        return;
    }
    let before_comment = strings::split_once(last, b"/*").map_or(last, |it| it.0);
    let starts_inside = above.ends_with(b"\\")
        || strings::contains(before_comment, b"*/")
        || strings::contains_char(last, b'`')
        || strings::contains(last, b"${");
    let (at, indent) = match starts_inside {
        true => (out.len(), &b""[..]),
        false => (line, &last[..last.len() - last.trim_ascii_start().len()]),
    };
    let directive = [indent, b"// @ts-ignore\n"].concat();
    out.splice(at..at, directive);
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
            ..Import::added(start as usize, ImportKind::Other, Target::Unresolved)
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
