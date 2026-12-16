//! What the specifiers of an emitted declaration file name, and how a build that writes the file elsewhere spells them.

use bun_core::fmt::hex_lower;
use bun_core::strings;
use bun_sema::atom::{Interner, known};
use bun_sema::check::spans::skip_trivia;
use bun_sema::check::{Checker, DeclaredImport, Linkage, NamedGlobal};
use bun_sema::hir::{
    ExprKind, File, Flags, ImportEqualsTarget, ModuleName, ResolutionMode, SpecifierKind, StmtId,
    StmtKind,
};
use bun_sema::module_format::ModuleFormat;
use bun_sema::program::{FileId, Sym};
use bun_sema::resolve::{
    SummaryOptions, is_relative, join, parent_directory, remove_file_extension,
};
use bun_sema::session::Session;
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
    /// All that `untyped:a` exports is `any`.
    Untyped,
}

/// How an [`Import`] is written.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ImportSyntax {
    ModuleSpecifier,
    /// `/// <reference path="..." />`, which names a declaration file and not the JavaScript beside it.
    ReferencePath,
}

/// A module specifier or a `/// <reference path>` of a declaration file.
#[derive(Debug, PartialEq, Eq)]
pub struct Import {
    /// The specifier, with its quotes.
    pub start: u32,
    pub end: u32,
    /// Of the `with { .. }` after it, unless that only has a `resolution-mode`.
    pub end_of_attributes: u32,
    /// They're in a statement of the file that isn't type-only. It needs them for JSON (TS1543), and can't have them in
    /// CommonJS (TS2856).
    pub loads: bool,
    /// The statement that holds it, if the file can do without: it names nothing.
    pub statement: Option<(u32, u32)>,
    /// Nothing but statements like this one makes the file a module.
    pub makes_module: bool,
    pub syntax: ImportSyntax,
    /// The `*` of an `export * from` that's an error, which JavaScript can have. It's written as `{}`.
    pub invalid_star: Option<u32>,
    pub default: ImportedDefault,
    pub target: Target,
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
    Specifier(Vec<u8>),
    /// Removes the `statement`. An [`Import`] without one stays as it is.
    Drop,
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
        Described::Untyped => {
            let text = b"declare module \"untyped:*\";\n".to_vec();
            return Declarations {
                text,
                ..Default::default()
            }
            .into();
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
    fn added(start: usize, syntax: ImportSyntax, target: Target) -> Import {
        Import {
            start: start as u32,
            end: start as u32 + 2,
            end_of_attributes: start as u32 + 2,
            loads: false,
            statement: None,
            makes_module: false,
            syntax,
            invalid_star: None,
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

    fn moved_by(self, offset: u32) -> Import {
        Import {
            start: self.start + offset,
            end: self.end + offset,
            end_of_attributes: self.end_of_attributes + offset,
            statement: (self.statement).map(|(start, end)| (start + offset, end + offset)),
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
        let added = Import::added(
            self.text.len(),
            ImportSyntax::ModuleSpecifier,
            Target::Source(source.to_vec()),
        );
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
        let added = Import::added(at + before.len(), ImportSyntax::ReferencePath, target);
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
    let mut has_untyped = false;
    for it in (declarations.imports.iter_mut())
        .filter(|it| it.target == Target::Unresolved && it.statement.is_none())
    {
        let specifier = &text[it.start as usize + 1..it.end as usize - 1];
        it.target = Target::Package(Some([b"untyped:", specifier].concat()));
        has_untyped = true;
    }
    if has_untyped {
        let target = Target::Described(b"_untyped.ts".to_vec(), Described::Untyped);
        declarations.add_reference(target);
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
        let statement = (parsed.imports.iter().map(|it| it.stmt))
            .find(|&it| kind == SpecifierKind::SideEffect && holds(it));
        let makes_module = !has_other_module_syntax
            && statement.is_some_and(|statement| top_level().any(|it| it == statement));
        let linkage = linkage_of(specifier).or_else(|| {
            checker
                .names_a_dependency(owner, specifier)
                .then_some(Linkage::External)
        });
        let is_in_block = kind != SpecifierKind::ImportType && is_in_block(&parsed, start);
        let (mut attributes, end_of_attributes) = attributes_after(end, (&parsed, text), &atoms);
        let loading = (end_of_attributes > end)
            .then(|| top_level().find(|&it| holds(it) && loads_a_module(&parsed, it)))
            .flatten();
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
        let default = match imports_default(&parsed, holds) {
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
        let star = top_level().find_map(|it| match parsed[it].kind {
            StmtKind::ExportStar {
                alias, star_pos, ..
            } if alias.is_none() && holds(it) => Some(star_pos),
            _ => None,
        });
        let has_to_stay = makes_module && exports_implicitly;
        list.push(Import {
            start,
            end: end as u32,
            end_of_attributes: end_of_attributes as u32,
            loads: loading.is_some(),
            statement: statement.map(range).filter(|_| !has_to_stay),
            makes_module,
            syntax: ImportSyntax::ModuleSpecifier,
            invalid_star: star.filter(|_| checker.has_export_assignment(&declared)),
            default,
            target: match target_of(checker, specifier, declared) {
                _ if keeps_its_name => Target::Package(None),
                Target::Unresolved if has_to_stay => Target::Source(
                    described
                        .unwrap_or_else(|| checker.file_path(file))
                        .to_vec(),
                ),
                target => target,
            },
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
                ImportSyntax::ReferencePath,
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

/// The names and values, without the `resolution-mode` that the emit can have added, and `Import::end_of_attributes`.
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

fn loads_a_module(parsed: &File<'_>, statement: StmtId) -> bool {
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
    for import in imports {
        let (start, end) = (import.start as usize, import.end as usize);
        if start < copied || start >= end || end > text.len() {
            continue;
        }
        let end_of_attributes = end.max(import.end_of_attributes as usize);
        match write(import) {
            Written::Keep if module_format == ModuleFormat::CommonJs && import.loads => {
                out.extend_from_slice(&text[copied..end]);
                copied = end_of_attributes;
            }
            Written::Keep => continue,
            Written::Specifier(specifier) => {
                if let Some(star) = import.invalid_star.map(|it| it as usize) {
                    out.extend([&text[copied..star], b"{}"].concat());
                    copied = star + 1;
                }
                out.extend_from_slice(&text[copied..start]);
                write_quoted(&specifier, text[start], import.syntax, &mut out);
                // They say how to load the file, and can lead away from the types that were written for it.
                let names_the_file = match import.target {
                    Target::Package(_) => !specifier.starts_with(b"untyped:"),
                    _ => import.loads && specifier.ends_with(b".json"),
                };
                copied = match names_the_file
                    && !(module_format == ModuleFormat::CommonJs && import.loads)
                {
                    true => end,
                    false => end_of_attributes,
                };
            }
            Written::Drop => {
                let Some((statement_start, statement_end)) = import.statement else {
                    continue;
                };
                let (statement_start, statement_end) =
                    (statement_start as usize, statement_end as usize);
                if statement_start < copied || statement_end > text.len() {
                    continue;
                }
                out.extend_from_slice(&text[copied..statement_start]);
                copied = statement_end;
                if import.makes_module && !std::mem::replace(&mut has_empty_export, true) {
                    out.extend_from_slice(b"export {};");
                } else if out.last().is_none_or(|&byte| byte == b'\n') {
                    // The statement had a line to itself.
                    copied += line_ending(&text[copied..]).len();
                }
            }
        }
    }
    out.extend_from_slice(&text[copied.min(text.len())..]);
    out
}

fn write_quoted(specifier: &[u8], quote: u8, syntax: ImportSyntax, out: &mut Vec<u8>) {
    // A reference has no escapes.
    let quote =
        match syntax == ImportSyntax::ReferencePath && strings::contains_char(specifier, quote) {
            true if quote == b'"' => b'\'',
            true => b'"',
            false => quote,
        };
    out.push(quote);
    for &byte in specifier {
        if syntax == ImportSyntax::ModuleSpecifier && (byte == quote || byte == b'\\') {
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

    fn import(start: u32, end: u32, statement: Option<(u32, u32)>) -> Import {
        Import {
            end,
            statement,
            ..Import::added(
                start as usize,
                ImportSyntax::ModuleSpecifier,
                Target::Unresolved,
            )
        }
    }

    fn written(text: &str, imports: &[Import], write: impl Fn(&Import) -> Written) -> String {
        BStr::new(&write_imports(
            text.as_bytes(),
            imports,
            ModuleFormat::Esm,
            &write,
        ))
        .to_string()
    }

    #[test]
    fn a_specifier_keeps_its_quotes() {
        let text = "export * from \"./a\";\nimport './b';\n";
        let imports = [import(14, 19, None), import(28, 33, None)];
        let write = |import: &Import| Written::Specifier(format!("./{}.js", import.start).into());
        assert_eq!(
            written(text, &imports, write),
            "export * from \"./14.js\";\nimport './28.js';\n"
        );
    }

    #[test]
    fn a_quote_in_a_path_does_not_end_the_specifier() {
        let write = |_: &Import| Written::Specifier(b"./it's".into());
        assert_eq!(written("'a'", &[import(0, 3, None)], write), r"'./it\'s'");
        let reference = Import {
            syntax: ImportSyntax::ReferencePath,
            ..import(0, 3, None)
        };
        assert_eq!(written("'a'", &[reference], write), "\"./it's\"");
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
            let name = file_name_of_pattern(pattern.as_bytes());
            assert_eq!(BStr::new(&name), expected);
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
