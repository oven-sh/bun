use bstr::BStr;
use bun_ast::Log;
use bun_core::strings::contains;
use bun_sema::atom::{Atom, Interner};
use bun_sema::hir::{ExprId, ExprKind, File};

use crate::compile::link_program;
use crate::compile::testing::{
    BUNDLED_LIBS, TestProject, default_settings, describe_messages, run_build,
};
use crate::load::ProjectId;
use crate::load::source_provider::WithoutServices;

const MAIN: &str = "import { store } from './called.js';\n\
    import { store as first } from './first.js';\n\
    import { count } from './steps.js';\n\
    import { Kept } from './member.js';\n\
    import { names } from './whole.js';\n\
    import { reset } from './both_levels.js';\n\
    console.log(store(1), first(2), count(), new Kept().last(), names(), reset());\n\
    console.log(String(store), String(first), String(count), String(Kept), String(names), String(reset));";

/// Each has a function or a class whose text names `exports` or `module`. In three of them that text starts the file.
const MODULES: [(&str, &str); 6] = [
    (
        "called.js",
        "export function store(value) { exports.late = value; return exports.late; }",
    ),
    (
        "first.js",
        "function store(value) { module.exports.late = value; }\nexport { store };",
    ),
    (
        "steps.js",
        "export const count = () => { exports.n = 0; exports.n++; exports.n += 2; return typeof exports.n; };",
    ),
    (
        "member.js",
        "class Kept { static first = (exports.first = 1); last() { return (exports.last = this); } }\nexport { Kept };",
    ),
    (
        "whole.js",
        "function names() { return Object.keys(exports); }\nexport { names };\nexports.a = 1;",
    ),
    (
        "both_levels.js",
        "export function reset() { exports.g = 0; }\nexports.g = 2;",
    ),
];

const FIRST_FUNCTION: &str = "function store(value) { exports.late = value; }";

struct Written {
    /// What each store of the file's own text stores to, in the order of the file.
    targets: Vec<String>,
    /// Where the variables of the names are read and stored.
    places_of_variables: Vec<u32>,
}

/// `a.b.c` for a name and its members.
fn describe(hir: &File<'_>, atoms: &Interner<'_>, expression: ExprId) -> String {
    let text_of = |name: Atom| BStr::new(atoms.bytes(name)).to_string();
    match hir[expression].kind {
        ExprKind::Ident(name) => text_of(name),
        ExprKind::Dot { obj, name, .. } => {
            format!("{}.{}", describe(hir, atoms, obj), text_of(name))
        }
        _ => String::new(),
    }
}

/// Loads `text` as the entry point of an executable, and lists what is written into its tree.
fn load(text: &str) -> Written {
    let mut project = TestProject::new(&[("main.js", text)], &default_settings());
    project.builds_executable = true;
    run_build(&project, BUNDLED_LIBS, &WithoutServices, |build| {
        build.with_loaded_projects(|_, loaded| {
            let files = loaded.project(ProjectId::Application).loaded.files();
            let file = files.by_path.get(&b"/project/main.js"[..]);
            let hir = files.hir(file.expect("the file is in the program"));
            let mut targets: Vec<(u32, String)> = Vec::new();
            let mut places_of_variables = Vec::new();
            for expression in (0..hir.exprs.len() as u32).map(ExprId) {
                let (pos, end) = (hir[expression].pos, hir[expression].end);
                match hir[expression].kind {
                    ExprKind::Ident(name) if files.atoms.bytes(name).starts_with(b"%export:") => {
                        places_of_variables.push(pos);
                    }
                    // What the object is written with has no text.
                    ExprKind::Assign { target, .. } if pos < end => {
                        targets.push((pos, describe(hir, &files.atoms, target)));
                    }
                    _ => {}
                }
            }
            targets.sort();
            Ok(Written {
                targets: targets.into_iter().map(|(_, target)| target).collect(),
                places_of_variables,
            })
        })
    })
}

#[test]
fn a_name_in_a_function_is_stored_through_the_object() {
    let written = load(
        "export function store(value) { exports.late = value; module.exports.other = value; }\n\
         export class Kept { static first = (exports.first = 1); }\n\
         exports.top = 1;",
    );
    let targets = [
        "%exports.late",
        "%module.exports.other",
        "%exports.first",
        "%export:top",
    ];
    assert_eq!(written.targets, targets);
}

#[test]
fn the_object_is_written_outside_the_text_that_starts_the_file() {
    let written = load(&format!("{FIRST_FUNCTION}\nexport {{ store }};"));
    assert_eq!(written.targets, ["%exports.late"]);
    assert!(!written.places_of_variables.is_empty());
    for place in written.places_of_variables {
        assert!(place as usize >= FIRST_FUNCTION.len(), "{place}");
    }
}

/// A test build reads the text of each function back, and reports one that differs from the tree as TS100090.
#[test]
fn the_text_of_a_function_that_names_exports_reads_back_as_its_tree() {
    let mut files = vec![("main.js", MAIN)];
    files.extend_from_slice(&MODULES);
    let mut project = TestProject::new(&files, &default_settings());
    project.builds_executable = true;
    let mut log = Log::init();
    let result = link_program(&project.options(BUNDLED_LIBS), &WithoutServices, &mut log);
    let said = describe_messages(&log);
    assert!(result.is_ok(), "{said}");
    assert!(!contains(said.as_bytes(), b"TS100090"), "{said}");
}
