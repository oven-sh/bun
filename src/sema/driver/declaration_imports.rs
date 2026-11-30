//! What the specifiers of an emitted declaration file name, and how a build that writes the file elsewhere spells them.

use bun_sema::atom::Interner;
use bun_sema::check::{Checker, DeclaredImport};
use bun_sema::hir::{ModuleName, ReferenceKind, ResolutionMode, SpecifierKind};
use bun_sema::program::{FileId, Sym};
use bun_sema::resolve::{Dialect, ScriptKind, join, parent_directory};
use bun_sema::session::Session;

/// What a module specifier or a `/// <reference path>` of a declaration file names.
#[derive(Debug, PartialEq, Eq)]
pub enum Target {
    /// A file of the project, by its path. The build writes a declaration file for it.
    Source(Vec<u8>),
    /// A module that has no declaration file of its own, such as a JSON file: the module, and the path that the build
    /// describes it at.
    Described { source: Vec<u8>, module: Sym },
    /// A `declare module "name"` of the project, which the package has to keep, by the path of the file it is in.
    Ambient(Vec<u8>),
    /// A file of a package. `Some`: the specifier only resolves inside this project, and this name resolves anywhere.
    Package(Option<Vec<u8>>),
    /// Nothing that the build writes, and nothing that it can describe.
    Unresolved,
}

/// A module specifier or a `/// <reference path>` of a declaration file.
#[derive(Debug, PartialEq, Eq)]
pub struct Import {
    /// The specifier itself, between its quotes.
    pub start: u32,
    pub end: u32,
    /// The statement that holds it, if dropping the statement would leave the file valid: it names nothing.
    pub statement: Option<(u32, u32)>,
    /// `/// <reference path="..." />`, which names a declaration file and not the JavaScript beside it.
    pub is_reference: bool,
    pub target: Target,
}

/// How [`write_imports`] spells one [`Import`].
pub enum Written {
    Keep,
    Specifier(Vec<u8>),
    /// The specifier names nothing to write. The statement goes if the [`Import`] has one, and otherwise the
    /// specifier stays as it is, because what it names is all that the names it binds can come from.
    Drop,
}

/// The imports of `text`, which is the declaration file emitted for `file`, or that file's own text if it is one.
pub fn resolve_imports(checker: &mut Checker<'_, '_>, file: FileId, text: &[u8]) -> Vec<Import> {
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
    let mut imports: Vec<Import> = Vec::new();
    for use_of in parsed.specifier_uses.iter() {
        let Some(specifier) = string_literal_at(text, use_of.pos as usize) else {
            continue;
        };
        let start = use_of.pos + 1;
        // `import "m";` is the one import that names nothing, so it is the one that can go.
        let names_nothing = use_of.kind == SpecifierKind::SideEffect;
        imports.push(Import {
            start,
            end: start + specifier.len() as u32,
            statement: names_nothing
                .then(|| statement_at(&parsed, use_of.pos))
                .flatten(),
            is_reference: false,
            target: resolve(checker, file, specifier, use_of.kind, use_of.mode),
        });
    }
    // `declare module "./a" { .. }` augments the module that `./a` names.
    for module in parsed.modules.iter() {
        let ModuleName::String(_) = module.name else {
            continue;
        };
        let Some(specifier) = string_literal_at(text, module.name_pos as usize) else {
            continue;
        };
        let start = module.name_pos + 1;
        imports.push(Import {
            start,
            end: start + specifier.len() as u32,
            statement: None,
            is_reference: false,
            target: resolve(
                checker,
                file,
                specifier,
                SpecifierKind::Import,
                ResolutionMode::None,
            ),
        });
    }
    for &(kind, value, pos, _) in parsed.references.iter() {
        if kind != ReferenceKind::Path {
            continue;
        }
        let value = atoms.bytes(value);
        let target = match checker.resolve_declared_reference(file, value) {
            Some(target) => Target::Source(checker.file_path(target).to_vec()),
            None => Target::Unresolved,
        };
        imports.push(Import {
            start: pos,
            end: pos + value.len() as u32,
            statement: None,
            is_reference: true,
            target,
        });
    }
    imports.sort_unstable_by_key(|import| import.start);
    imports
}

fn resolve(
    checker: &mut Checker<'_, '_>,
    file: FileId,
    specifier: &[u8],
    kind: SpecifierKind,
    mode: ResolutionMode,
) -> Target {
    match checker.resolve_declared_import(file, specifier, kind, mode) {
        DeclaredImport::File(target) if checker.has_declaration_file(target) => {
            Target::Source(checker.file_path(target).to_vec())
        }
        DeclaredImport::File(target) => Target::Described {
            source: checker.file_path(target).to_vec(),
            module: checker.module_symbol(target),
        },
        DeclaredImport::Pattern(module) => Target::Described {
            source: described_path(checker, file, specifier),
            module,
        },
        // The specifier stays as it is, so the package has to keep the file that declares the module.
        DeclaredImport::Ambient(module) => match checker.file_text(module.file) {
            Some(_) => Target::Ambient(checker.file_path(module.file).to_vec()),
            None => Target::Package(None),
        },
        DeclaredImport::Package(name) => Target::Package(name),
        DeclaredImport::Unresolved => Target::Unresolved,
    }
}

/// The path that a module matching a pattern, such as `declare module "*.txt"`, is described at: where its file is.
fn described_path(checker: &Checker<'_, '_>, file: FileId, specifier: &[u8]) -> Vec<u8> {
    join(parent_directory(checker.file_path(file)), specifier)
}

/// `text` with each import spelled as `write` says. The ranges of `imports` don't overlap and go from left to right.
pub fn write_imports(
    text: &[u8],
    imports: &[Import],
    write: &dyn Fn(&Import) -> Written,
) -> Vec<u8> {
    let mut out: Vec<u8> = Vec::with_capacity(text.len());
    let mut copied = 0;
    for import in imports {
        let (start, end) = (import.start as usize, import.end as usize);
        if start < copied || end > text.len() {
            continue;
        }
        match write(import) {
            Written::Keep => continue,
            Written::Specifier(specifier) => {
                out.extend_from_slice(&text[copied..start]);
                out.extend_from_slice(&specifier);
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
                // The statement had a line to itself.
                if out.last().is_none_or(|&byte| byte == b'\n') {
                    copied += line_ending(&text[copied..]).len();
                }
            }
        }
    }
    out.extend_from_slice(&text[copied.min(text.len())..]);
    out
}

fn line_ending(text: &[u8]) -> &[u8] {
    match text {
        [b'\r', b'\n', ..] => b"\r\n",
        [b'\n', ..] => b"\n",
        _ => b"",
    }
}

/// The statement that holds the specifier at `pos`: the innermost, because a `declare module` block holds statements.
fn statement_at(parsed: &bun_sema::hir::File<'_>, pos: u32) -> Option<(u32, u32)> {
    let statements = parsed.imports.iter().map(|import| &parsed[import.stmt]);
    let holds = |statement: &&bun_sema::hir::Stmt| {
        (statement.start..statement.loc.end).contains(&pos) && statement.loc.end > statement.start
    };
    let innermost = statements
        .filter(holds)
        .min_by_key(|statement| statement.loc.end - statement.start)?;
    Some((innermost.start, innermost.loc.end))
}

fn string_literal_at(text: &[u8], start: usize) -> Option<&[u8]> {
    let quote = *text.get(start).filter(|it| matches!(it, b'"' | b'\''))?;
    let rest = &text[start + 1..];
    let length = rest
        .iter()
        .position(|&byte| matches!(byte, b'\\' | b'\n') || byte == quote)?;
    (rest[length] == quote).then_some(&rest[..length])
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
            is_reference: false,
            target: Target::Unresolved,
        }
    }

    fn written(text: &str, imports: &[Import], write: impl Fn(&Import) -> Written) -> String {
        BStr::new(&write_imports(text.as_bytes(), imports, &write)).to_string()
    }

    #[test]
    fn a_specifier_is_written_between_its_quotes() {
        let text = "export * from \"./a\";\nimport \"./b\";\n";
        let imports = [import(15, 18, None), import(29, 32, None)];
        let write = |import: &Import| Written::Specifier(format!("./{}.js", import.start).into());
        assert_eq!(
            written(text, &imports, write),
            "export * from \"./15.js\";\nimport \"./29.js\";\n"
        );
    }

    #[test]
    fn a_dropped_statement_takes_its_line_with_it() {
        for ending in ["\n", "\r\n"] {
            let text = format!("import \"./a\";{ending}export declare const b = 1;{ending}");
            let imports = [import(8, 11, Some((0, 13)))];
            assert_eq!(
                written(&text, &imports, |_| Written::Drop),
                format!("export declare const b = 1;{ending}")
            );
            assert_eq!(written(&text, &imports, |_| Written::Keep), text);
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
