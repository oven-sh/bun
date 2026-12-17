//! `import source`, `import.source()` and `import.defer()` are compiled as plain imports of a module that is written here.
//! The statement binds its default export. A call settles with what its `then` export resolves with.

use bun_core::fmt::format_json_string_utf8;
use bun_sema::atom::Interner;
use bun_sema::hir::{ExprKind, File};

use crate::builtins::resolve::HELPERS_OF_IMPORT_PHASES;

/// What such a module calls the file that the import was resolved to.
pub(crate) const TARGET: &[u8] = b"%target";

pub(crate) enum Imported<'a> {
    DeferredNamespace,
    /// Of "bun", for which a statement binds the `Bun` object.
    DeferredNamespaceFromLoader,
    /// The default export of the file is its path in the executable.
    SourceOfEmbeddedFile,
    SourceOfFileInPlace {
        path: &'a [u8],
    },
    /// The program may load the file only if `is_imported`.
    SourceOfExternal {
        is_imported: bool,
    },
    /// `None`: the module is named after the file that has no source.
    NoSource {
        name: Option<&'a [u8]>,
    },
}

fn quote(text: &[u8]) -> String {
    format_json_string_utf8(text, Default::default()).to_string()
}

pub(crate) fn write_module(
    imported: &Imported<'_>,
    specifier: &[u8],
    attributes: &[(&str, &[u8])],
) -> Vec<u8> {
    let attributes = attributes.iter();
    let attributes = attributes.map(|&(key, value)| format!("{key}: {}", quote(value)));
    let attributes = attributes.collect::<Vec<_>>().join(", ");
    let name = quote(specifier);
    let options = format!("{{ with: {{ {attributes} }} }}");
    let (from, arguments) = match attributes.is_empty() {
        true => (name.clone(), name.clone()),
        false => (
            format!("{name} with {{ {attributes} }}"),
            format!("{name}, {options}"),
        ),
    };
    let load = |name: &str| {
        format!("const value = $loadModuleSource({name}, {options}, import.meta.path);")
    };
    let declaration = match *imported {
        Imported::DeferredNamespace => format!("import defer * as value from {from};"),
        // The export has the build compile the members.
        Imported::DeferredNamespaceFromLoader => format!(
            "export * as members from {from};\nconst value = $importDeferredByName({name}, {options}, import.meta.path);"
        ),
        Imported::SourceOfEmbeddedFile => format!("import path from {from};\n{}", load("path")),
        // The call only has the build compile the file. With a statement, a mock of the file would have the importers run again.
        Imported::SourceOfFileInPlace { path } => {
            format!(
                "export const file = () => import({arguments});\n{}",
                load(&quote(path))
            )
        }
        Imported::SourceOfExternal { is_imported: true } => {
            format!("import {from};\n{}", load(&name))
        }
        Imported::SourceOfExternal { is_imported: false } => load(&name),
        Imported::NoSource { name } => {
            let name = name.map_or_else(|| "import.meta.path".to_owned(), quote);
            format!("const value = $throwWithoutModuleSource({name});")
        }
    };
    format!(
        "{declaration}\nexport default value;\nexport function then(resolve) {{\n  resolve(value);\n}}\n"
    )
    .into_bytes()
}

/// `$name` becomes `%name`, which no program can write.
pub(crate) fn name_helpers(hir: &mut File<'_>, atoms: &Interner<'_>) {
    for (helper, _) in HELPERS_OF_IMPORT_PHASES {
        let written = atoms.intern(&[b"$", &helper[1..]].concat());
        for expression in hir.exprs.iter_mut() {
            if matches!(expression.kind, ExprKind::Ident(name) if name == written) {
                expression.kind = ExprKind::Ident(atoms.intern(helper));
            }
        }
    }
}
