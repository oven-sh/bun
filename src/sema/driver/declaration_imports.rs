//! What the specifiers of an emitted declaration file name, and how a build that writes the file elsewhere spells them.

use bun_core::fmt::hex_lower;
use bun_core::strings;
use bun_sema::atom::{Interner, known};
use bun_sema::check::{Checker, DeclaredImport};
use bun_sema::hir::{
    File, Flags, ImportEqualsTarget, ModuleName, ResolutionMode, SpecifierKind, StmtId, StmtKind,
};
use bun_sema::program::{FileId, Sym};
use bun_sema::resolve::{Dialect, ScriptKind, is_relative, join, parent_directory};
use bun_sema::session::Session;

/// What a module specifier or a `/// <reference path>` of a declaration file names.
#[derive(Debug, PartialEq, Eq)]
pub enum Target {
    /// A file of the project, by its path. The build writes a declaration file for it.
    Source(Vec<u8>),
    /// A module that has no declaration file: a JSON file, or `declare module "*.txt"`. The build writes one
    /// ([`describe_module`]) as if there were a file at `source`.
    Described {
        source: Vec<u8>,
        module: Sym,
        is_pattern: bool,
    },
    /// A package. `Some`: the specifier only resolves inside this project, and this name resolves anywhere.
    Package(Option<Vec<u8>>),
    /// Nothing that has types.
    Unresolved,
}

/// A module specifier or a `/// <reference path>` of a declaration file.
#[derive(Debug, PartialEq, Eq)]
pub struct Import {
    /// The specifier, with its quotes.
    pub start: u32,
    pub end: u32,
    /// The statement that holds it, if the file can do without: it names nothing.
    pub statement: Option<(u32, u32)>,
    /// Nothing but statements like this one makes the file a module.
    pub makes_module: bool,
    /// `/// <reference path="..." />`, which names a declaration file and not the JavaScript beside it.
    pub is_reference: bool,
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

pub struct Imports {
    pub list: Vec<Import>,
    /// `export =`, which is an error in an ECMAScript declaration file (TS1203).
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

/// What the checker doesn't know about the build.
#[derive(Clone, Copy)]
pub struct Build<'a> {
    /// Whether the JavaScript gets what a specifier names from a package. `None`: it doesn't import that.
    pub is_external: &'a (dyn Fn(&[u8]) -> Option<bool> + Sync),
    /// True for a path in the directory that the build writes to.
    pub is_in_outdir: &'a (dyn Fn(&[u8]) -> bool + Sync),
}

/// The imports of `text`, which is the declaration file emitted for `file`, or that file's own text if it is one.
pub fn resolve_imports(
    checker: &mut Checker<'_, '_>,
    file: FileId,
    text: &[u8],
    build: Build<'_>,
) -> Imports {
    resolve_imports_in(None, checker, file, text, build)
}

/// The text and the imports of the declaration file for a [`Target::Described`]. `None`: no file can say the same.
pub fn describe_module(
    checker: &mut Checker<'_, '_>,
    source: &[u8],
    module: Sym,
    build: Build<'_>,
) -> Option<(Vec<u8>, Vec<Import>)> {
    let (mut text, mut imports) = (Vec::new(), Vec::new());
    for (file, part) in checker.describe_module(module)? {
        let offset = text.len() as u32;
        let of_part = resolve_imports_in(Some(source), checker, file, &part, build);
        imports.extend(of_part.list.into_iter().map(|import| Import {
            start: import.start + offset,
            end: import.end + offset,
            statement: (import.statement).map(|(start, end)| (start + offset, end + offset)),
            ..import
        }));
        text.extend(part);
    }
    // A package can name a file that it doesn't export.
    let leads_nowhere = |it: &Import| it.target == Target::Unresolved && it.statement.is_none();
    (!imports.iter().any(leads_nowhere)).then_some((text, imports))
}

/// The specifiers of `text` are those of `file`. `described`: `text` is a part of the description of this source.
fn resolve_imports_in(
    described: Option<&[u8]>,
    checker: &mut Checker<'_, '_>,
    file: FileId,
    text: &[u8],
    build: Build<'_>,
) -> Imports {
    let session = Session::new();
    let atoms = Interner::new_in(&session);
    let parsed = bun_sema_parser::summarize_as(
        Dialect::default(),
        session.arena(),
        checker.file_path(file),
        Some(ScriptKind::Ts),
        text,
        &atoms,
        false,
        true,
    );
    let top_level = || parsed.ids(parsed.body);
    let has_export_assignment =
        top_level().any(|it| matches!(parsed[it].kind, StmtKind::ExportAssign(_)));
    let source = described.unwrap_or_else(|| checker.file_path(file));
    // An ECMAScript module that imports the default of a CommonJS one gets all of it.
    let format: &[u8] = match bun_paths::extension(source) {
        _ if has_export_assignment => b".cts",
        b".cts" | b".cjs" => b".cts",
        b".mts" | b".mjs" => b".mts",
        _ => b".ts",
    };
    let has_other_module_syntax =
        described.is_some() || top_level().any(|it| binds_or_exports(&parsed, it));
    // A declaration file exports all that it declares, unless it has something like `export {}`.
    let exports_implicitly =
        !has_other_module_syntax && top_level().any(|it| declares_a_name(&parsed, it));

    let mut list: Vec<Import> = Vec::new();
    let mut add = |start: u32, specifier: &[u8], kind: SpecifierKind, mode: ResolutionMode| {
        let Some(end) = end_of_string_literal(text, start as usize) else {
            return;
        };
        let range = |it: StmtId| (parsed[it].start, parsed[it].loc.end);
        let holds = |it: StmtId| (range(it).0..range(it).1).contains(&start);
        let statement = (parsed.imports.iter().map(|it| it.stmt))
            .find(|&it| kind == SpecifierKind::SideEffect && holds(it));
        let makes_module = !has_other_module_syntax
            && statement.is_some_and(|statement| top_level().any(|it| it == statement));
        let is_external = (build.is_external)(specifier)
            .or_else(|| checker.names_a_dependency(file, specifier).then_some(true));
        let declared = checker.resolve_declared_import(file, specifier, kind, mode, is_external);
        let default = match imports_default(&parsed, holds) {
            false => ImportedDefault::None,
            true if checker.is_its_own_default(file, &declared) => ImportedDefault::WholeModule,
            true => ImportedDefault::Export,
        };
        let keeps_its_name = match declared {
            // A statement in `declare module "a" { .. }` can't have a relative specifier (TS2439).
            DeclaredImport::File(_) | DeclaredImport::Json(_) | DeclaredImport::Pattern(..)
                if kind != SpecifierKind::ImportType && is_in_block(&parsed, start) =>
            {
                true
            }
            DeclaredImport::File(target) => {
                is_external != Some(false)
                    && checker.names_declarations_of_own_package(file, specifier, target)
                    && !(build.is_in_outdir)(checker.file_path(target))
            }
            _ => false,
        };
        let format = match default {
            ImportedDefault::WholeModule => b".cts",
            _ => format,
        };
        let has_to_stay = makes_module && exports_implicitly;
        list.push(Import {
            start,
            end: end as u32,
            statement: statement.map(range).filter(|_| !has_to_stay),
            makes_module,
            is_reference: false,
            default,
            target: match target_of(checker, specifier, declared, format) {
                _ if keeps_its_name => Target::Package(None),
                Target::Unresolved if has_to_stay => Target::Source(source.to_vec()),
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
        list.push(Import {
            start: pos.saturating_sub(1),
            end: pos + value.len() as u32 + 1,
            statement: None,
            makes_module: false,
            is_reference: true,
            default: ImportedDefault::None,
            target: Target::Source(checker.source_path(target).to_vec()),
        });
    }
    list.sort_unstable_by_key(|import| import.start);
    Imports {
        list,
        has_export_assignment,
        is_module: parsed.has_module_syntax,
        declares_globals: has_globals(&parsed, &atoms),
    }
}

/// True if files that don't import the TypeScript file at `path` see what it declares.
pub fn declares_globals(path: &[u8], text: &[u8]) -> bool {
    let session = Session::new();
    let atoms = Interner::new_in(&session);
    let (dialect, arena) = (Dialect::default(), session.arena());
    let parsed =
        bun_sema_parser::summarize_as(dialect, arena, path, None, text, &atoms, false, true);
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

/// `format`: the extension of a file that has the module format that the importer needs.
fn target_of(
    checker: &Checker<'_, '_>,
    specifier: &[u8],
    declared: DeclaredImport<'_>,
    format: &[u8],
) -> Target {
    match declared {
        DeclaredImport::File(target) => Target::Source(checker.source_path(target).to_vec()),
        DeclaredImport::Json(module) => Target::Described {
            source: [checker.file_path(module.file), b".cts"].concat(),
            module,
            is_pattern: false,
        },
        DeclaredImport::Pattern(module, pattern) => {
            let extension = match checker.is_described_by_export_assignment(module) {
                true => b".cts",
                false => format,
            };
            // `a:*` and `a/*` get the same name, and a source can have it too.
            let unique = match checker.is_augmented_match(module) {
                true => specifier,
                false => pattern,
            };
            let directory = format!("*{}/", hex_lower(unique));
            let name = [
                directory.as_bytes(),
                &file_name_of_pattern(pattern),
                extension,
            ]
            .concat();
            Target::Described {
                source: join(parent_directory(checker.file_path(module.file)), &name),
                module,
                is_pattern: true,
            }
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
        match write(import) {
            Written::Keep => continue,
            Written::Specifier(specifier) => {
                out.extend_from_slice(&text[copied..start]);
                write_quoted(&specifier, text[start], import.is_reference, &mut out);
                copied = end;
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

fn write_quoted(specifier: &[u8], quote: u8, is_reference: bool, out: &mut Vec<u8>) {
    // A reference has no escapes.
    let quote = match is_reference && strings::contains_char(specifier, quote) {
        true if quote == b'"' => b'\'',
        true => b'"',
        false => quote,
    };
    out.push(quote);
    for &byte in specifier {
        if !is_reference && (byte == quote || byte == b'\\') {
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
            start,
            end,
            statement,
            makes_module: false,
            is_reference: false,
            default: ImportedDefault::None,
            target: Target::Unresolved,
        }
    }

    fn written(text: &str, imports: &[Import], write: impl Fn(&Import) -> Written) -> String {
        BStr::new(&write_imports(text.as_bytes(), imports, &write)).to_string()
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
            is_reference: true,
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
