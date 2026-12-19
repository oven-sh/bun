use bstr::BStr;
use bun_core::strings::contains;
use bun_sema::bind::{Binding, CommonJsVariable, Parent};
use bun_sema::hir::{ExprId, ExprKind, StmtKind, UnOp};
use bun_sema::import_sites::find_module_printed_as_require;

use crate::compile::testing::{BUNDLED_LIBS, TestProject, default_settings, run_build};
use crate::diagnostic_codes::Code;
use crate::load::ProjectId;
use crate::load::source_provider::WithoutServices;
use crate::load::sources::parsed_source;

/// A file, its text, and the names that its lists of `export { .. }` have once it is loaded.
type Row = (&'static str, &'static str, &'static [&'static str]);

const DEPENDENCIES: [(&str, &str); 3] = [
    ("common.js", "export const isBrowser = false;"),
    ("foo.js", "export const foo = 1;"),
    ("wallet.js", "export default class NodeWallet {}"),
];

const SPELLED: &[Row] = &[
    ("top.js", "export const a = 1; exports.W = 2;", &["W"]),
    (
        "of_module.js",
        "export const a = 1; module.exports.W = 2; if (a) { module.exports.X = 3; }",
        &["W", "X"],
    ),
    (
        "nested.js",
        "import { isBrowser } from './common.js'; export { foo } from './foo.js'; \
         if (!isBrowser) { exports.Wallet = require('./wallet.js').default; }",
        &["Wallet"],
    ),
    (
        "both_levels.js",
        "export let a = 1; exports.c = 3; if (a) { exports.b = exports.c - a; }",
        &["b", "c"],
    ),
    (
        "called.js",
        "export function store() { exports.late = 1; }",
        &["late"],
    ),
    (
        "read.js",
        "export const a = 1; exports.n = a; console.log(exports.n, module.exports.n, exports.never);",
        &["n", "never"],
    ),
    (
        "counted.js",
        "export const a = 1; exports.count = 0; exports.count++; --module.exports.count; \
         exports.count += 2; module.exports.count ||= a;",
        &["count"],
    ),
    ("awaited.js", "await 0; exports.t = 1;", &["t"]),
    (
        "asked.js",
        "export const kinds = typeof exports + typeof module; exports.x = 1;",
        &["x"],
    ),
    (
        "beside_dead.js",
        "export const a = 1; if (false) { Object.assign(module.exports, { e: 5 }); } exports.y = 2;",
        &["y"],
    ),
    (
        "typed.ts",
        "export const a: number = 1; exports.W = a; module.exports.X = exports.W;",
        &["W", "X"],
    ),
    (
        "required.js",
        "export const load = () => module.require('./foo.js'); exports.loaded = module.require('./common.js');",
        &["loaded"],
    ),
];

const WHOLE: &[(&str, &str)] = &[
    (
        "assigned.js",
        "export const a = 1; Object.assign(module.exports, { e: 5 });",
    ),
    (
        "computed.js",
        "export const a = 1; for (const key of ['b', 'c']) exports[key] = a;",
    ),
    (
        "value.js",
        "export const a = 1; const all = exports; all.d = a;",
    ),
    (
        "argument.js",
        "export function take(object) { object.k = 1; } take(exports);",
    ),
    ("deleted.js", "export const a = 1; delete exports.n;"),
    (
        "replaced.js",
        "export const a = 1; module.exports = { v: a };",
    ),
    (
        "of_loader.js",
        "export const a = 1; console.log(module.id, module.hot);",
    ),
    ("awaited_whole.js", "await 0; module.exports = 1;"),
    (
        "several.js",
        "export const a = 1; Object.assign(exports, { b: 2 }); \
         console.log(Object.keys(module.exports), module.id); delete exports.b;",
    ),
    (
        "typed_whole.ts",
        "export const a: number = 1; Object.assign(module.exports, { e: a });",
    ),
    (
        "required_whole.js",
        "export const a = 1; module.exports = { v: module.require('./common.js') };",
    ),
];

const BESIDE_THE_OBJECT: &[Row] = &[
    (
        "beside.js",
        "export const a = 1; exports.s = 1; Object.assign(exports, { b: 2 });",
        &["s"],
    ),
    (
        "exports_replaced.js",
        "export const a = 1; exports = { b: 2 }; exports.c = 3;",
        &[],
    ),
    (
        "module_exports_replaced.js",
        "export const a = 1; module.exports = { b: 2 }; module.exports.c = 3; exports.d = 4;",
        &[],
    ),
];

#[derive(PartialEq, Eq, Debug)]
struct Outcome {
    /// The live names of the free `exports` and of the free `module` that are no operand of `typeof` and no
    /// `module` of a call of `module.require`.
    names_left: usize,
    /// What the lists of `export { .. }` without `from` name, sorted.
    exports: Vec<String>,
    /// How each warning of a use of the object ends.
    warnings: Vec<String>,
    statement_count: usize,
}

fn text_of(bytes: &[u8]) -> String {
    BStr::new(bytes).to_string()
}

/// Loads a program that imports every one of `modules`, and gives what each of them is then.
fn load(modules: &[(&str, &str)], builds_executable: bool) -> Vec<Outcome> {
    let imports = modules
        .iter()
        .map(|(name, _)| format!("import './{name}';\n"));
    let main: String = imports.collect();
    let mut files = vec![("main.js", &main[..])];
    files.extend_from_slice(modules);
    let mut project = TestProject::new(&files, &default_settings());
    project.builds_executable = builds_executable;
    run_build(&project, BUNDLED_LIBS, &WithoutServices, |build| {
        build.with_loaded_projects(|_, loaded| {
            let files = loaded.project(ProjectId::Application).loaded.files();
            let outcome_of = |&(name, _): &(&str, &str)| {
                let file = files.by_path.get(format!("/project/{name}").as_bytes());
                let file = file.expect("the file is in the program");
                let (hir, bound) = (files.hir(file), files.bound(file));
                let decisions = &files.analysis(file).decisions;
                let is_operand_of_typeof = |name: ExprId| match bound.parent_of_expr(name) {
                    Parent::Expr(user) if user.is_some() => matches!(
                        hir[user].kind,
                        ExprKind::Unary {
                            op: UnOp::Typeof,
                            ..
                        }
                    ),
                    _ => false,
                };
                let is_object_of_require_call = |name: ExprId| match bound.parent_of_expr(name) {
                    Parent::Expr(user) if user.is_some() => {
                        find_module_printed_as_require(hir, bound, user) == Some(name)
                    }
                    _ => false,
                };
                let is_left = |&&(name, binding): &&(ExprId, Binding)| {
                    let is_of_loader = matches!(
                        binding,
                        Binding::CommonJs(CommonJsVariable::Exports | CommonJsVariable::Module)
                    );
                    is_of_loader
                        && !decisions.is_dead_expr(name)
                        && !is_operand_of_typeof(name)
                        && !is_object_of_require_call(name)
                };
                let mut exports: Vec<String> = Vec::new();
                for statement in hir.ids(hir.body) {
                    let StmtKind::ExportNamed(export) = hir[statement].kind else {
                        continue;
                    };
                    let export = hir[export];
                    if !export.has_module_specifier {
                        let names = export.items.iter().map(|item| hir[item].exported);
                        exports.extend(names.map(|name| text_of(files.atoms.bytes(name))));
                    }
                }
                exports.sort_unstable();
                let source = parsed_source(files, file).expect("the file has a payload");
                let warnings = source
                    .diagnostics
                    .iter()
                    .filter(|it| it.code == Code::ExportsUsedAsObjectInEsModule)
                    .map(|it| text_of(&it.arguments.concat()))
                    .collect();
                Outcome {
                    names_left: bound.ident_bindings().iter().filter(is_left).count(),
                    exports,
                    warnings,
                    statement_count: hir.ids(hir.body).len(),
                }
            };
            Ok(modules.iter().map(outcome_of).collect())
        })
    })
}

fn load_rows(
    rows: impl Iterator<Item = (&'static str, &'static str)>,
    builds_executable: bool,
) -> Vec<Outcome> {
    let modules: Vec<(&str, &str)> = rows.chain(DEPENDENCIES).collect();
    load(&modules, builds_executable)
}

fn texts_of(rows: &'static [Row]) -> impl Iterator<Item = (&'static str, &'static str)> + Clone {
    rows.iter().map(|&(name, text, _)| (name, text))
}

#[test]
fn a_spelled_name_is_an_export_and_neither_free_name_is_left() {
    let loaded = load_rows(texts_of(SPELLED), true);
    for (outcome, &(name, _, exports)) in loaded.iter().zip(SPELLED) {
        assert_eq!(outcome.names_left, 0, "{name}");
        assert_eq!(outcome.exports, exports, "{name}");
        assert!(outcome.warnings.is_empty(), "{name}: {outcome:?}");
    }
}

#[test]
fn a_use_of_the_object_is_warned_of_once_and_neither_free_name_is_left() {
    let loaded = load_rows(WHOLE.iter().copied(), true);
    for (outcome, (name, _)) in loaded.iter().zip(WHOLE) {
        assert_eq!(outcome.names_left, 0, "{name}");
        assert_eq!(outcome.warnings, [""], "{name}");
    }
}

#[test]
fn a_name_spelled_beside_the_object_is_an_export_unless_the_object_is_replaced() {
    let loaded = load_rows(texts_of(BESIDE_THE_OBJECT), true);
    for (outcome, &(name, _, exports)) in loaded.iter().zip(BESIDE_THE_OBJECT) {
        assert_eq!(outcome.names_left, 0, "{name}");
        assert_eq!(outcome.exports, exports, "{name}");
        assert_eq!(outcome.warnings, [""], "{name}");
    }
}

#[test]
fn a_name_that_a_declaration_exports_is_not_exported_again() {
    let text = "export let b = 2; console.log(exports.b); exports.c = 4;";
    let loaded = load(&[("declared.js", text)], true);
    assert_eq!(loaded[0].names_left, 0);
    assert_eq!(loaded[0].exports, ["c"]);
}

#[test]
fn what_is_not_built_as_an_executable_keeps_both_free_names() {
    let rows = texts_of(SPELLED)
        .chain(texts_of(BESIDE_THE_OBJECT))
        .chain(WHOLE.iter().copied());
    let loaded = load_rows(rows.clone(), false);
    for (outcome, (name, _)) in loaded.iter().zip(rows) {
        assert_ne!(outcome.names_left, 0, "{name}");
        assert!(
            outcome.exports.is_empty() && outcome.warnings.is_empty(),
            "{name}: {outcome:?}"
        );
    }
}

#[test]
fn a_file_without_a_live_free_name_beside_export_or_await_is_unchanged() {
    let modules = [
        ("without.js", "export const a = 1; console.log(a);"),
        (
            "own_names.js",
            "export function f(module) { module.exports = 1; } const exports = {}; exports.a = f;",
        ),
        (
            "import_only.js",
            "import { isBrowser } from './common.js'; \
             function forBrowserify() { exports.isBrowser = isBrowser; } console.log(typeof forBrowserify);",
        ),
        ("common.cjs", "exports.a = 1; module.exports.b = 2;"),
        (
            "dead.js",
            "export const a = 1; if (false) { exports.x = 1; module.exports = { y: 2 }; }",
        ),
        (
            "requires.js",
            "export const load = () => module.require('./common.js');",
        ),
        DEPENDENCIES[0],
    ];
    let in_executable = load(&modules, true);
    assert_eq!(in_executable, load(&modules, false));
    let names_left = in_executable.iter().map(|outcome| outcome.names_left);
    assert_eq!(names_left.collect::<Vec<usize>>(), [0, 0, 1, 2, 0, 0, 0]);
    for (outcome, (name, _)) in in_executable.iter().zip(modules) {
        assert!(
            outcome.exports.is_empty() && outcome.warnings.is_empty(),
            "{name}: {outcome:?}"
        );
    }
}

#[test]
fn the_warning_of_a_file_of_a_package_names_the_other_ways_to_load_it() {
    let text = "export const a = 1; Object.assign(module.exports, { e: 5 });";
    let modules = [("own.js", text), ("node_modules/pkg/index.js", text)];
    let loaded = load(&modules, true);
    assert_eq!(loaded[0].warnings, [""]);
    let [said] = &loaded[1].warnings[..] else {
        panic!("a file of a package is warned of once: {:?}", loaded[1]);
    };
    let names = |words: &[u8]| contains(said.as_bytes(), words);
    assert!(
        names(b"--main-fields main --main-fields module") && names(b"require("),
        "{said}"
    );
}
