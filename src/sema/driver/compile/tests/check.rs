use super::support::{
    BringsBunTypes, BuildSummary, CheckedBuild, DEPENDENCY_MANIFEST, FAILING_DEPENDENCY,
    IMPORTS_DEPENDENCY, LacksBunTypes, PROJECT, TYPE_ERROR, TestProgram, check, check_only, codes,
    project_disk, with_defines, with_host, with_host_and_look_for_type_errors,
    with_look_for_type_errors, with_look_for_type_errors_and_defines, with_program,
    with_runtime_project,
};
use crate::compile::BunTypes;
use crate::{
    BuildDiagnostic, CompileRequest, Locator, PassCount, Passes, Progress, check_and_lower,
    check_and_lower_noting_commits, decide_roles, equal_diagnostics, global, log_message,
};
use bun_sema::check::aot::{
    BuiltinTypeSymbols, DiagnosticClass, Effect, NamedValue, NamedValues, QueryInputs,
};
use bun_sema::hir::ExprId;
use bun_sema::program::{FileId, FileRole};
use bun_sema::util::SharedSort;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

const STOPS_BUILD: (DiagnosticClass, Effect) = (DiagnosticClass::Semantic, Effect::StopsBuild);

const NAMES_BUN_TYPES: (&str, &str) = (
    "tsconfig.json",
    r#"{ "compilerOptions": { "strict": true, "noLib": true, "types": ["bun"], "module": "preserve", "moduleResolution": "bundler" } }"#,
);

struct NoNamedValues;

impl NamedValues for NoNamedValues {
    fn find_named_value(&self, _: FileId, _: ExprId) -> Option<NamedValue> {
        None
    }
}

#[test]
fn default_project_checks_cleanly() {
    let files = [("main.ts", "export const list: number[] = [1];\n")];
    with_program(&files, &["./main.ts"], 1, |program| {
        assert_eq!(codes(&program.loaded.diagnostics), [0; 0]);
        let build = check_only(program);
        assert_eq!(codes(&build.roles.diagnostics), [0; 0]);
        assert_eq!(codes(&build.program.diagnostics), [0; 0]);
        assert!(build.roles.incomplete.is_empty());
        assert!(build.program.incomplete.is_empty());
        assert!(build.roles.demoted.is_empty());
    });
}

#[test]
fn bases_that_declarations_of_one_interface_repeat() {
    let bases = "interface A { x: number; y: number }\ninterface B { x: string; y: number }\n";
    let rows: [(&str, &str, &[u32]); 4] = [
        ("A", "A", &[]),
        ("B", "A", &[2320]),
        ("B", "B", &[2320]),
        ("A", "B", &[2320]),
    ];
    for (second, third, expected) in rows {
        let text = format!(
            "{bases}interface All extends A {{ own0: number }}\n\
             interface All extends {second} {{ own1: number }}\n\
             interface All extends {third} {{ own2: number }}\nexport let all: All;\n"
        );
        let files = [("main.ts", text.as_str())];
        with_program(&files, &["./main.ts"], 1, |program| {
            assert_eq!(check_only(program).codes(), expected, "{second} {third}");
        });
    }
    let text = "class A { private p = 1 }\nclass B { private p = 1 }\ninterface All extends A {}\n\
                interface All extends B {}\ninterface All extends A {}\nexport let all: All;\n";
    with_program(&[("main.ts", text)], &["./main.ts"], 1, |program| {
        assert_eq!(check_only(program).codes(), [2320]);
    });
}

#[test]
fn members_are_held_against_an_index_signature_in_the_file_where_they_stand() {
    let main = (
        "main.ts",
        "import \"./a\";\nimport \"./b\";\nimport \"./c\";\n",
    );
    let in_global = |text: &str| format!("declare global {{ {text} }}\nexport {{}};\n");
    let rows = [
        [
            "interface Held { [name: string]: string } interface Held {}",
            "interface Held { right: string } interface Held {} interface Held { wrong: number }",
            "interface Held { other: boolean }",
        ],
        [
            "interface Held { [name: `on${string}`]: string }",
            "interface Held { onA: number }",
            "interface Held { off: number }",
        ],
    ];
    for (row, is_reported_in_last) in rows.iter().zip([true, false]) {
        let [a, b, c] = row.map(in_global);
        let files = [main, ("a.ts", &a), ("b.ts", &b), ("c.ts", &c)];
        with_program(&files, &["./main.ts"], 1, |program| {
            let build = check_only(program);
            assert!(!build.has_diagnostics(program.file("a.ts")));
            assert_eq!(build.reported(program.file("b.ts"), 2411), [STOPS_BUILD]);
            let in_last = build.reported(program.file("c.ts"), 2411);
            assert_eq!(!in_last.is_empty(), is_reported_in_last);
        });
    }
}

/// `first.ts` and so many more files that several share a task, each with a declaration in `declare global`. Returns how
/// often `code` is reported in `first.ts`, and the least and the most often in one of the others.
fn reported_in_many_files(
    first: &str,
    declared: &dyn Fn(usize) -> String,
    code: u32,
) -> (usize, usize, usize) {
    const PARTS: usize = 300;
    let in_global = |text: &str| format!("declare global {{ {text} }}\nexport {{}};\n");
    let names: Vec<String> = (0..PARTS).map(|index| format!("part{index}.ts")).collect();
    let texts: Vec<String> = (0..PARTS)
        .map(|index| in_global(&declared(index)))
        .collect();
    let imports = (0..PARTS).map(|index| format!("import \"./part{index}\";\n"));
    let main = format!("import \"./first\";\n{}", imports.collect::<String>());
    let first = in_global(first);
    let mut files = vec![("main.ts", main.as_str()), ("first.ts", first.as_str())];
    files.extend(
        names
            .iter()
            .zip(&texts)
            .map(|(name, text)| (name.as_str(), text.as_str())),
    );
    with_program(&files, &["./main.ts"], 1, |program| {
        let build = check_only(program);
        let count = |name: &str| build.reported(program.file(name), code).len();
        let counts = names.iter().map(|name| count(name));
        (
            count("first.ts"),
            counts.clone().min().unwrap(),
            counts.max().unwrap(),
        )
    })
}

#[test]
fn each_of_many_files_reports_what_stands_in_it() {
    let name = |index: usize| format!("interface Held {{ k{index}: number }}");
    let held = "interface Held { [name: string]: string }";
    assert_eq!(reported_in_many_files(held, &name, 2411), (0, 1, 1));
    let bases = "interface A { x: string } interface B { x: string; y: string }";
    let first = format!("{bases} interface Held extends A, B {{ [name: string]: string }}");
    assert_eq!(reported_in_many_files(&first, &name, 2411), (0, 1, 1));
    let bases = "interface A { x: string } interface B { x: \"x\" }";
    let first = format!("{bases} interface Held extends A, B {{ [name: string]: string }}");
    assert_eq!(reported_in_many_files(&first, &name, 2411), (0, 0, 0));
    assert_eq!(reported_in_many_files(&first, &name, 2320), (1, 0, 0));
    let generic =
        |index: usize| format!("interface Same<R, T = unknown> {{ a{index}: R; b{index}: T }}");
    let same = "interface Same<R, T = unknown> { a: R; b: T }";
    assert_eq!(reported_in_many_files(same, &generic, 2428), (0, 0, 0));
    let other = "interface Same<R, U = unknown> { a: R; b: U }";
    assert_eq!(reported_in_many_files(other, &generic, 2428), (1, 1, 1));
    let varied = |index: usize| format!("interface Varied<in T> {{ a{index}(): T }}");
    assert_eq!(
        reported_in_many_files("interface Varied<T> { a: number }", &varied, 2636),
        (1, 1, 1)
    );
    let both = |index: usize| format!("interface Both<in T, out U> {{ a{index}(value: T): U }}");
    assert_eq!(
        reported_in_many_files("interface Both<T, U> { a: number }", &both, 2636),
        (0, 0, 0)
    );
}

#[test]
fn generic_bases_that_several_ways_lead_to() {
    let text = "interface A0<T> { a: T }\ninterface B0<T> { b: T }\n\
                interface A1<T> extends A0<T>, B0<T> { x: T }\ninterface B1<T> extends A0<T>, B0<T> { y: T }\n\
                interface A2<T> extends A1<T>, B1<T> {}\n\
                declare const all: A2<number>;\n\
                export const right: number = all.a + all.b + all.x + all.y;\n\
                export const wrong: string = all.y;\n";
    let files = [("main.ts", text)];
    with_program(&files, &["./main.ts"], 1, |program| {
        assert_eq!(check_only(program).codes(), [2322]);
    });
}

#[test]
fn type_errors_are_looked_for_where_the_program_says_what_the_project_says() {
    let returns_undefined = "export function first(list: number[]): number {
  return list.length ? list[0] : undefined;
}
";
    let files = [
        ("main.ts", "import \"./lib/index\";\n"),
        ("lib/index.ts", returns_undefined),
        (
            "lib/tsconfig.json",
            r#"{ "extends": "../tsconfig.json", "compilerOptions": { "strictNullChecks": false } }"#,
        ),
    ];
    with_look_for_type_errors(&files, &["./main.ts"], |program| {
        assert_eq!(check_only(program).codes(), [0; 0]);
    });
    let same_program = (
        "lib/tsconfig.json",
        r#"{ "extends": "../tsconfig.json", "compilerOptions": { "noUnusedLocals": true } }"#,
    );
    let with_same_program = [files[0], files[1], same_program];
    for files in [&files[..2], &with_same_program[..]] {
        with_look_for_type_errors(files, &["./main.ts"], |program| {
            assert_eq!(check_only(program).codes(), [2322]);
        });
    }
    let early_error = ("lib/index.ts", "let x;\nlet x;\nexport {};\n");
    let with_early_error = [files[0], early_error, files[2]];
    with_look_for_type_errors(&with_early_error, &["./main.ts"], |program| {
        assert!(check_only(program).codes().contains(&2451));
    });
}

#[test]
fn requested_by_origin() {
    let main_text = r#"import "./a.js";
import "./b.js";
const wrong: string = 1;
"#;
    let files = [
        ("main.ts", main_text),
        ("a.js", "/** @type {string} */\nconst wrong = 1;\n"),
        ("b.js", "let x;\nlet x;\n"),
    ];
    with_program(&files, &["./main.ts"], 1, |program| {
        let build = check_only(program);
        assert_eq!(build.reported(program.file("main.ts"), 2322), [STOPS_BUILD]);
        assert!(!build.has_diagnostics(program.file("a.js")));
        let redeclarations = build.reported(program.file("b.js"), 2451);
        let early_error = (DiagnosticClass::EarlyError, Effect::StopsBuild);
        assert!(!redeclarations.is_empty());
        assert!(redeclarations.iter().all(|it| *it == early_error));
        assert!(build.roles.demoted.is_empty());
    });
}

#[test]
fn import_call_takes_one_or_two_arguments() {
    let main_text = r#"import "./none.js";
import "./three.js";
import "./spread.js";
import "./two.js";
"#;
    let files = [
        ("main.js", main_text),
        ("none.js", "export const load = () => import();\n"),
        (
            "three.js",
            "export const load = (a, b, c) => import(a, b, c);\n",
        ),
        ("spread.js", "export const load = (a) => import(...a);\n"),
        ("two.js", "export const load = (a, b) => import(a, b);\n"),
    ];
    with_program(&files, &["./main.js"], 1, |program| {
        let build = check_only(program);
        let early_error = [(DiagnosticClass::EarlyError, Effect::StopsBuild)];
        assert_eq!(build.reported(program.file("none.js"), 1450), early_error);
        assert!(
            build
                .diagnostics()
                .all(|it| log_message(&it.diagnostic).is_some())
        );
        assert_eq!(build.reported(program.file("three.js"), 1450), early_error);
        assert_eq!(build.reported(program.file("spread.js"), 1325), early_error);
        assert!(!build.has_diagnostics(program.file("two.js")));
    });
}

const REFUSED_AFTER_FUNCTION_DIRECTIVE: [&str; 26] = [
    r#"function f(a, a) { "use strict"; }"#,
    r#"function f(public) { "use strict"; }"#,
    r#"function public() { "use strict"; }"#,
    r#"function f(eval) { "use strict"; }"#,
    r#"function eval() { "use strict"; }"#,
    r#"function f(a = 1) { "use strict"; }"#,
    r#"function f() { "use strict"; with (f) {} }"#,
    r#"function f() { "use strict"; delete f; }"#,
    r#"function f() { "use strict"; var public; }"#,
    r#"function f() { "use strict"; var static; }"#,
    r#"function f() { "use strict"; var yield; }"#,
    r#"function f() { "use strict"; var let; }"#,
    r#"function f() { "use strict"; var interface; }"#,
    r#"function f() { "use strict"; eval = 1; }"#,
    r#"function f() { "use strict"; arguments = 1; }"#,
    r#"function f() { "use strict"; var eval; }"#,
    r#"function f() { "use strict"; var arguments; }"#,
    r#"function f() { "use strict"; function g(a, a) {} }"#,
    r#"function f() { "use strict"; function g() { var public; } }"#,
    r#"function f() { "use strict"; return () => { var public; }; }"#,
    r#"function f() { "use strict"; function eval() {} }"#,
    r#"function f() { "use strict"; function g(eval) {} }"#,
    r#"function f() { "use strict"; function g(public) {} }"#,
    r#"function f() { "use strict"; public = 1; }"#,
    r#"function f() { "use strict"; return public; }"#,
    r#""use strict"; function f() { delete f; }"#,
];

const ACCEPTED_WITH_FUNCTION_DIRECTIVE: [&str; 6] = [
    r#"function f() { "use strict"; 010; }"#,
    r#"function f() { "use strict"; "\010"; }"#,
    r#"function f() { "use strict"; if (1) function g() {} }"#,
    r#"function f() { "use strict"; l: function g() {} }"#,
    r#"function f() { var public; "use strict"; }"#,
    r#"function f() { var public; var eval; var arguments; }"#,
];

#[test]
fn function_directive_makes_strict_mode_code() {
    let cases = REFUSED_AFTER_FUNCTION_DIRECTIVE
        .iter()
        .chain(&ACCEPTED_WITH_FUNCTION_DIRECTIVE);
    let case_count = cases.clone().count();
    let names: Vec<String> = (0..case_count)
        .map(|index| format!("{index}.cjs"))
        .collect();
    let require = |name: &String| format!("require(\"./{name}\");\n");
    let main_text = names.iter().map(require).collect::<String>();
    let mut files = vec![("main.cjs", main_text.as_str())];
    files.extend(names.iter().map(String::as_str).zip(cases.copied()));
    with_program(&files, &["./main.cjs"], 1, |program| {
        let build = check_only(program);
        for (index, &(name, text)) in files[1..].iter().enumerate() {
            let file = Some(program.file(name));
            let is_refused = build.diagnostics().any(|it| {
                it.diagnostic.file == file && it.diagnostic.class == DiagnosticClass::EarlyError
            });
            assert_eq!(
                is_refused,
                index < REFUSED_AFTER_FUNCTION_DIRECTIVE.len(),
                "{text}"
            );
        }
    });
}

#[test]
fn file_loaded_for_its_types_alone_reports_nothing() {
    let files = [
        (
            "main.ts",
            r#"import type { Shape } from "./shapes.ts";
            export const shape: Shape = { sides: 3 };
            if (process.env.X === "a") {
                (require("./tool.ts") as typeof import("./tool.ts")).run();
            }"#,
        ),
        (
            "shapes.ts",
            "export interface Shape { sides: number }\nconst wrong: number = 'text';",
        ),
        (
            "tool.ts",
            "export function run() { const wrong: number = 'text'; return wrong; }",
        ),
    ];
    with_defines(
        &files,
        &["./main.ts"],
        &[("process.env.X", "b")],
        |program| {
            for name in ["shapes.ts", "tool.ts"] {
                assert!(!program.files().is_compiled(program.file(name)), "{name}");
            }
            assert_eq!(check_only(program).codes(), []);
        },
    );
}

#[test]
fn one_result_per_lowered_file() {
    let main_text = r#"import "./a.ts";
import "./b.js";
import type { C } from "./c.ts";
export type D = C;
"#;
    let files = [
        ("main.ts", main_text),
        ("a.ts", "import \"./b.js\";\nexport {};\n"),
        ("b.js", "export {};\n"),
        ("c.ts", "export type C = 1;\n"),
    ];
    let check_with_threads = |threads: usize| {
        with_program(&files, &["./main.ts"], threads, |program| {
            let files = program.files();
            let build = check(program, &|_, file| files.module(file).file_name().to_vec());
            let mut compiled = files.compiled_files().to_vec();
            compiled.shared_sort_unstable();
            let lowered: Vec<FileId> = build.program.lowered.iter().map(|it| it.0).collect();
            assert_eq!(lowered, compiled);
            assert_eq!(lowered.len(), 3);
            assert!(!lowered.contains(&program.file("c.ts")));
            for (file, name) in &build.program.lowered {
                assert_eq!(name, files.module(*file).file_name());
            }
            build.into_summary()
        })
    };
    assert_eq!(check_with_threads(1), check_with_threads(4));
}

fn is_first_entry_point_held(text: &str) -> (bool, bool) {
    let sources = [("main.ts", text), ("other.ts", "export const b = 2;\n")];
    with_program(&sources, &["./main.ts", "./other.ts"], 1, |program| {
        let (files, main, other) = (
            program.files(),
            program.file("main.ts"),
            program.file("other.ts"),
        );
        assert!(files.module(main).is_leaf != files.module(main).is_read_by_every_task);
        assert!(files.module(other).is_leaf);
        let has_tree = || !files.hir(main).stmts.is_empty();
        let had_tree = AtomicBool::new(false);
        let build = check(program, &|_, file| {
            if file == other {
                had_tree.store(has_tree(), Ordering::Relaxed);
            }
        });
        assert_eq!(build.codes(), []);
        (had_tree.load(Ordering::Relaxed), has_tree())
    })
}

#[test]
fn tree_that_every_task_reads_stays_until_the_pass_ends() {
    let plain = "class A {\n  create() {}\n}\ninterface B {\n  b: number;\n}\nexport const a: B = { b: 1 };\nnew A().create();\n";
    assert_eq!(is_first_entry_point_held(plain), (false, false));
    let with_static_member = "class A {\n  static create() {}\n}\nA.create();\nexport {};\n";
    assert_eq!(is_first_entry_point_held(with_static_member), (true, false));
    let with_heritage = "interface B {\n  b: number;\n}\ninterface C extends B {\n  c: number;\n}\nexport const a: C = { b: 1, c: 2 };\n";
    assert_eq!(is_first_entry_point_held(with_heritage), (true, false));
}

#[test]
fn progress_counts_each_file_once() {
    with_program(&FAILING_DEPENDENCY, &["./main.ts"], 1, |program| {
        let progress = Progress::default();
        let request = CompileRequest {
            progress: Some(&progress),
            ..*program.request
        };
        let files_to_lower = program.files().compiled_files();
        let (loaded, host) = (program.loaded, program.host);
        let roles = decide_roles(loaded, host, &request, files_to_lower);
        let checked = check_and_lower(loaded, host, &request, &roles, files_to_lower, &|_, _| {
            Some(())
        });
        assert!(roles.checked.is_empty());
        assert_eq!(checked.lowered.len(), 2);
        let count = |counter: &AtomicUsize| counter.load(Ordering::Relaxed);
        assert_eq!(count(&progress.to_check), 2);
        assert_eq!(count(&progress.checked), count(&progress.to_check));
        assert_ne!(count(&progress.bytes_to_check), 0);
        assert_eq!(
            count(&progress.bytes_checked),
            count(&progress.bytes_to_check)
        );
    });
}

#[test]
fn nobody_looks_for_type_errors_in_a_runtime_project() {
    with_runtime_project(&[("a.ts", TYPE_ERROR)], &["a.ts"], |program| {
        let build = check_only(program);
        let file = program.file("a.ts");
        assert_eq!(build.codes(), [0; 0]);
        assert_eq!(build.roles.role(file), FileRole::Checked);
        let lowered: Vec<FileId> = build.program.lowered.iter().map(|it| it.0).collect();
        assert_eq!(lowered, [file]);
    });
}

#[test]
fn syntax_error_in_runtime_project_is_internal() {
    with_runtime_project(
        &[("a.ts", "export const value = ;\n")],
        &["a.ts"],
        |program| {
            let build = check_only(program);
            let reported: Vec<(DiagnosticClass, Effect)> = build
                .diagnostics()
                .map(|it| (it.diagnostic.class, it.effect))
                .collect();
            let internal_error = (DiagnosticClass::EarlyError, Effect::InternalError);
            assert!(!reported.is_empty());
            assert!(reported.iter().all(|it| *it == internal_error));
            assert!(build.has_diagnostics(program.file("a.ts")));
        },
    );
}

#[test]
fn skip_lib_check_skips_reached_declaration_file() {
    let main_text = r#"import type { Shape } from "./shape";
export type Copy = Shape;
"#;
    for skips_lib_check in [false, true] {
        let tsconfig = format!(
            r#"{{
                "compilerOptions": {{
                    "strict": true, "noLib": true, "types": [], "skipLibCheck": {skips_lib_check},
                    "module": "preserve", "moduleResolution": "bundler"
                }}
            }}"#
        );
        let files = [
            ("tsconfig.json", &tsconfig[..]),
            ("main.ts", main_text),
            ("shape.d.ts", "export interface Shape { side: }\n"),
        ];
        with_program(&files, &["./main.ts"], 1, |program| {
            let shape = program.file("shape.d.ts");
            assert!(
                program
                    .files()
                    .module(program.file("main.ts"))
                    .edges
                    .contains(&shape)
            );
            let build = check_only(program);
            assert_eq!(build.has_diagnostics(shape), !skips_lib_check);
            let lowered: Vec<FileId> = build.program.lowered.iter().map(|it| it.0).collect();
            assert_eq!(lowered, [program.file("main.ts")]);
        });
    }
}

#[test]
fn semantic_error_in_declaration_file_is_dropped() {
    let main_text = r#"import type { Shape } from "./shape";
export type Copy = Shape;
"#;
    let files = [
        ("main.ts", main_text),
        ("shape.d.ts", "export interface Shape { side: Missing }\n"),
    ];
    with_program(&files, &["./main.ts"], 1, |program| {
        assert_eq!(check_only(program).codes(), [0; 0]);
    });
}

#[test]
fn only_compiled_source_files_are_checked() {
    let main_text = r#"import type { Size } from "./reached.ts";
export type Copy = Size;
"#;
    let only_types = "export type Size = number;\nconst wrong: string = 1;\n";
    let files = [
        ("main.ts", main_text),
        ("reached.ts", only_types),
        ("unreached.ts", only_types),
    ];
    with_program(&files, &["./main.ts"], 1, |program| {
        let (reached, unreached) = (program.file("reached.ts"), program.file("unreached.ts"));
        assert!(!program.files().is_compiled(reached));
        let build = check_only(program);
        assert!(!build.has_diagnostics(reached));
        assert!(!build.has_diagnostics(unreached));
        let lowered: Vec<FileId> = build.program.lowered.iter().map(|it| it.0).collect();
        assert_eq!(lowered, [program.file("main.ts")]);
    });
}

const TYPE_AND_WRONG_VALUE: &str = "export type Size = number;\nexport const wrong: string = 1;\n";

const REACHED_WITHOUT_ITS_CODE: [&str; 6] = [
    "import type { Size } from \"./reached.ts\";\nexport type Copy = Size;\n",
    "import type * as reached from \"./reached.ts\";\nexport type Copy = reached.Size;\n",
    "import { type Size } from \"./reached.ts\";\nexport type Copy = Size;\n",
    "export type { Size } from \"./reached.ts\";\n",
    "export const one: typeof import(\"./reached.ts\").wrong = \"\";\n",
    "import { wrong } from \"./reached.ts\";\nexport const one = 1;\n",
];

#[test]
fn a_look_for_type_errors_checks_own_source_files_that_are_not_compiled() {
    for main_text in REACHED_WITHOUT_ITS_CODE {
        let files = [
            ("main.ts", main_text),
            ("reached.ts", TYPE_AND_WRONG_VALUE),
            ("unreached.ts", TYPE_AND_WRONG_VALUE),
        ];
        with_look_for_type_errors(&files, &["./main.ts"], |program| {
            let (reached, unreached) = (program.file("reached.ts"), program.file("unreached.ts"));
            assert!(!program.files().is_compiled(reached), "{main_text}");
            let build = check_only(program);
            assert_eq!(build.reported(reached, 2322), [STOPS_BUILD], "{main_text}");
            assert!(!build.has_diagnostics(unreached), "{main_text}");
            assert_eq!(build.program.checked_beside_code, [reached], "{main_text}");
            let lowered: Vec<FileId> = build.program.lowered.iter().map(|it| it.0).collect();
            assert_eq!(lowered, [program.file("main.ts")], "{main_text}");
        });
        with_program(&files, &["./main.ts"], 1, |program| {
            let build = check_only(program);
            assert_eq!(build.codes(), [0; 0], "{main_text}");
            assert_eq!(build.program.rounds[0].files, 1, "{main_text}");
            assert_eq!(build.program.checked_beside_code.capacity(), 0);
        });
    }
}

#[test]
fn source_file_that_is_not_compiled_reports_what_bun_check_reports() {
    let main = ("main.ts", REACHED_WITHOUT_ITS_CODE[0]);
    let no_check = (
        "tsconfig.json",
        r#"{ "compilerOptions": { "strict": true, "noLib": true, "types": [], "noCheck": true } }"#,
    );
    let declared_twice = "export type Size = number;\nlet x;\nlet x;\n";
    let no_check_directive = format!("// @ts-nocheck\n{declared_twice}{TYPE_ERROR}");
    let wrong_and_declared_twice = format!("{declared_twice}{TYPE_ERROR}");
    let syntax_error = format!("{declared_twice}export const one: string = ;\n");
    let imports_helper = "import { value } from \"./helper.ts\";\nexport type Size = number;\nexport const copy = value;\n";
    let cases: [(&[(&str, &str)], &[u32], usize); 6] = [
        (&[("reached.ts", declared_twice)], &[2451, 2451], 1),
        (&[("reached.ts", &no_check_directive)], &[], 0),
        (
            &[("reached.ts", &wrong_and_declared_twice), no_check],
            &[],
            1,
        ),
        (&[("reached.ts", &syntax_error)], &[1109], 1),
        (&[("reached.ts", &syntax_error), no_check], &[1109], 1),
        (
            &[("reached.ts", imports_helper), ("helper.ts", TYPE_ERROR)],
            &[2322],
            2,
        ),
    ];
    for (beside, codes, checked_beside_code) in cases {
        let files = [&[main][..], beside].concat();
        with_look_for_type_errors(&files, &["./main.ts"], |program| {
            let build = check_only(program);
            let text = beside[0].1;
            assert_eq!(build.codes(), codes, "{text}");
            assert_eq!(
                build.program.checked_beside_code.len(),
                checked_beside_code,
                "{text}"
            );
        });
    }
}

#[test]
fn source_file_of_another_program_that_is_not_compiled_reports_nothing() {
    let returns_undefined = "export type Size = number;
export function first(list: string[]): string {
  return list.length ? list[0] : undefined;
}
";
    let files = [
        (
            "main.ts",
            "import type { Size } from \"./lib/index.ts\";\nexport type Copy = Size;\n",
        ),
        ("lib/index.ts", returns_undefined),
        (
            "lib/tsconfig.json",
            r#"{ "extends": "../tsconfig.json", "compilerOptions": { "strictNullChecks": false } }"#,
        ),
    ];
    with_look_for_type_errors(&files[..2], &["./main.ts"], |program| {
        assert_eq!(check_only(program).codes(), [2322]);
    });
    with_look_for_type_errors(&files, &["./main.ts"], |program| {
        let build = check_only(program);
        assert_eq!(build.codes(), [0; 0]);
        assert!(build.program.checked_beside_code.is_empty());
    });
}

#[test]
fn a_define_removes_nothing_from_a_file_that_is_not_compiled() {
    let tool = (
        "tool.ts",
        r#"declare const process: { env: { X: string } };
export function run() { return 1; }
if (process.env.X === "a") {
    const wrong: number = 'text';
}"#,
    );
    let names_type = r#"if (process.env.X === "a") {
    (require("./tool.ts") as typeof import("./tool.ts")).run();
    const wrong: number = 'text';
}"#;
    let imports_at_run_time = r#"if (process.env.X === "a") {
    (await import("./tool.ts")).run();
}
export {};"#;
    let names_code_alone = r#"if (process.env.X === "a") {
    require("./tool.ts").run();
}"#;
    let cases = [
        (names_type, &[2322][..]),
        (imports_at_run_time, &[2322]),
        (names_code_alone, &[]),
    ];
    for (main_text, codes) in cases {
        let files = [("main.ts", main_text), tool];
        let defines = [("process.env.X", "b")];
        with_look_for_type_errors_and_defines(&files, &["./main.ts"], &defines, |program| {
            let tool = program.file("tool.ts");
            assert!(!program.files().is_compiled(tool));
            let build = check_only(program);
            assert_eq!(build.codes(), codes, "{main_text}");
            assert_eq!(build.has_diagnostics(tool), !codes.is_empty());
        });
    }
}

#[test]
fn source_file_that_only_an_excluded_entry_point_reads_for_its_types_reports_nothing() {
    let options = r#""compilerOptions": { "strict": true, "noLib": true, "types": [] }"#;
    let excludes = format!(r#"{{ {options}, "exclude": ["job.worker.ts"] }}"#);
    let main = ("main.ts", "export const one: number = 1;\n");
    let worker = (
        "job.worker.ts",
        "import type { Size } from \"./reached\";\nexport type Copy = Size;\n",
    );
    let reached = ("reached.ts", TYPE_AND_WRONG_VALUE);
    let entry_points = ["./main.ts", "./job.worker.ts"];
    with_look_for_type_errors(&[main, worker, reached], &entry_points, |program| {
        assert_eq!(check_only(program).codes(), [2322]);
    });
    let excluded = [main, worker, reached, ("tsconfig.json", &excludes[..])];
    with_look_for_type_errors(&excluded, &entry_points, |program| {
        assert_eq!(check_only(program).codes(), [0; 0]);
    });
}

#[test]
fn each_diagnostic_is_reported_once() {
    let files = [
        ("main.ts", IMPORTS_DEPENDENCY),
        ("node_modules/dep/package.json", DEPENDENCY_MANIFEST),
        (
            "node_modules/dep/index.ts",
            "const wrong: string = 1;\nexport const value = ;\n",
        ),
    ];
    with_program(&files, &["./main.ts"], 1, |program| {
        let dep = program.file("node_modules/dep/index.ts");
        let build = check_only(program);
        let all: Vec<&BuildDiagnostic> = build.diagnostics().collect();
        for (index, first) in all.iter().enumerate() {
            let mut later = all[index + 1..].iter();
            let is_repeated = later.any(|it| equal_diagnostics(&first.diagnostic, &it.diagnostic));
            assert!(!is_repeated, "TS{}", first.diagnostic.code);
        }
        assert!(build.roles.diagnostics.is_empty());
        assert!(!all.is_empty());
        for reported in all {
            assert_eq!(reported.diagnostic.file, Some(dep));
            assert_eq!(reported.diagnostic.class, DiagnosticClass::EarlyError);
        }
    });
}

#[test]
fn javascript_goes_through_queue() {
    let files = [
        ("main.ts", "import \"./a.js\";\n"),
        ("a.js", "import \"./b.js\";\n"),
        ("b.js", "import \"./c.js\";\n"),
        ("c.js", "import \"./a.js\";\n"),
    ];
    with_program(&files, &["./main.ts"], 4, |program| {
        let build = check_only(program);
        assert_eq!(build.program.lowered.len(), 4);
        assert_eq!(build.program.rounds[0].files, 4);
        assert_eq!(build.codes(), [0; 0]);
    });
}

#[test]
fn locator_works_after_lowering() {
    let files = [("main.ts", "export {};\nconst value = 1;\n")];
    with_program(&files, &["./main.ts"], 1, |program| {
        let (files, main) = (program.files(), program.file("main.ts"));
        check_only(program);
        // SAFETY: no task runs, and nothing refers to the file.
        unsafe { files.free_tree(main) };
        assert!(files.hir(main).stmts.is_empty());
        let located = Locator::new(files, main).locate(17, 22, global(1, &[""; 0]));
        assert_eq!(located.file, Some(main));
        assert_eq!((located.line, located.column), (2, 7));
        assert_eq!((located.end_line, located.end_column), (2, 12));
    });
}

const GENERATED_FILE_COUNT: usize = 36;

fn generated_name(index: usize) -> String {
    let extension = if index.is_multiple_of(4) { "js" } else { "ts" };
    format!("f{index}.{extension}")
}

fn generated_text(index: usize) -> String {
    let Some(before) = index.checked_sub(1) else {
        return "let twice;\nlet twice;\nexport const value0 = 0;\n".to_owned();
    };
    let import = format!(
        "import {{ value{before} }} from \"./{}\";\n",
        generated_name(before)
    );
    let rest = match index % 4 {
        0 => format!("let twice;\nlet twice;\nexport const value{index} = value{before};\n"),
        1 => format!("export const value{index}: number = {index};\nvalue{before};\n"),
        _ => format!("export const value{index}: string = value{before};\n"),
    };
    import + &rest
}

fn check_generated_program(threads: usize, passes: usize) -> BuildSummary<usize> {
    let generated: Vec<(String, String)> = (0..GENERATED_FILE_COUNT)
        .map(|index| (generated_name(index), generated_text(index)))
        .collect();
    let files = generated.iter().map(|(path, text)| (&path[..], &text[..]));
    let files: Vec<(&str, &str)> = files.collect();
    let entry_point = format!("./{}", generated_name(GENERATED_FILE_COUNT - 1));
    with_program(&files, &[&entry_point[..]], threads, |program| {
        let files_to_lower = program.files().compiled_files();
        let (loaded, host, request) = (program.loaded, program.host, program.request);
        let roles = decide_roles(loaded, host, request, files_to_lower);
        let renewals = AtomicUsize::new(0);
        let checked = check_and_lower_noting_commits(
            loaded,
            host,
            request,
            &roles,
            files_to_lower,
            &|_, file, _| Some(file.idx()),
            &|_, _| {},
            &Passes {
                count: PassCount::Exactly(passes),
                before_next: &|| {
                    renewals.fetch_add(1, Ordering::Relaxed);
                },
            },
        );
        assert_eq!(renewals.into_inner() + 1, passes);
        let build = CheckedBuild {
            roles,
            program: checked,
        };
        assert_eq!(build.program.lowered.len(), GENERATED_FILE_COUNT);
        let second = program.file(&generated_name(2));
        assert_eq!(build.reported(second, 2322), [STOPS_BUILD]);
        assert!(
            !build
                .reported(program.file(&generated_name(4)), 2451)
                .is_empty()
        );
        build.into_summary()
    })
}

#[test]
fn diagnostics_do_not_depend_on_threads() {
    let on_one_thread = check_generated_program(1, 1);
    for threads in [2, 8] {
        assert_eq!(
            check_generated_program(threads, 1),
            on_one_thread,
            "{threads} threads"
        );
    }
}

#[test]
fn first_pass_takes_large_scripts() {
    let values = |count: usize| "a, ".repeat(count);
    let text = |rest: &str, count: usize| {
        format!(
            "{rest}export const all = (a: number) => [{}];\n",
            values(count)
        )
    };
    let mut generated: Vec<(String, String)> = (0..GENERATED_FILE_COUNT)
        .map(|index| match index.checked_sub(1) {
            None => ("f0.ts".to_owned(), text("", 100)),
            Some(before) => {
                let import = format!("import \"./f{before}.ts\";\n");
                (format!("f{index}.ts"), text(&import, 100))
            }
        })
        .collect();
    let script =
        |count: usize| format!("export function all(a) {{ return [{}]; }}\n", values(count));
    generated.push(("large.js".to_owned(), script(1000)));
    generated.push(("small.js".to_owned(), script(2)));
    let last = GENERATED_FILE_COUNT - 1;
    generated.push((
        "main.ts".to_owned(),
        format!("import \"./f{last}.ts\";\nimport \"./large.js\";\nimport \"./small.js\";\n"),
    ));
    let files = generated.iter().map(|(path, text)| (&path[..], &text[..]));
    let files: Vec<(&str, &str)> = files.collect();
    with_program(&files, &["./main.ts"], 1, |program| {
        let files_to_lower = program.files().compiled_files();
        let (loaded, host, request) = (program.loaded, program.host, program.request);
        let roles = decide_roles(loaded, host, request, files_to_lower);
        let renewals = AtomicUsize::new(0);
        let checked = check_and_lower_noting_commits(
            loaded,
            host,
            request,
            &roles,
            files_to_lower,
            &|_, _, _| Some(renewals.load(Ordering::Relaxed)),
            &|_, _| {},
            &Passes {
                count: PassCount::Exactly(2),
                before_next: &|| {
                    renewals.fetch_add(1, Ordering::Relaxed);
                },
            },
        );
        let pass_of = |path: &str| {
            let file = program.file(path);
            let found = checked.lowered.iter().find(|entry| entry.0 == file);
            found.expect("it is lowered").1
        };
        assert_eq!(pass_of("f0.ts"), 0);
        assert_eq!(pass_of("large.js"), 0);
        assert_eq!(pass_of("small.js"), 1);
        assert_eq!(pass_of("main.ts"), 1);
    });
}

#[test]
fn diagnostics_do_not_depend_on_passes() {
    let in_one_pass = check_generated_program(1, 1);
    for (threads, passes) in [(1, 2), (1, 3), (8, 2)] {
        assert_eq!(
            check_generated_program(threads, passes),
            in_one_pass,
            "{threads} threads, {passes} passes"
        );
    }
}

fn check_and_request_types(program: &TestProgram<'_, '_>, order: u32) -> CheckedBuild<()> {
    let all = program.files();
    let roles: Vec<FileRole> = (0..all.modules.len() as u32)
        .map(|file| all.role(FileId(file)))
        .collect();
    let inputs = QueryInputs {
        roles: &roles,
        checked_elsewhere: &[],
        builtin_types: &BuiltinTypeSymbols::compute(all, &[], Box::new(|| &[])),
        named_values: &NoNamedValues,
        alias_mentions: None,
        max_inference_nodes: 0,
        limits: Default::default(),
    };
    let request = CompileRequest {
        order,
        ..*program.request
    };
    let program = TestProgram {
        request: &request,
        ..*program
    };
    check(&program, &|checker, file| {
        checker.with_queries(file, &inputs, |queries| {
            for index in 0..queries.hir().exprs.len() {
                let _ = queries.expression_type(ExprId(index as u32));
            }
        })
    })
}

/// `node_modules/dep/index.ts` is lowered and not checked, so its lowering may be the first to resolve the call in
/// `measure.ts`.
#[test]
fn argument_errors_do_not_depend_on_lowering() {
    let calls = [
        ("take({ read: () => 1 })", 2322),
        ("take({ read: () => \"\" }, 1)", 2554),
    ];
    for (call, code) in calls {
        let measure = format!(
            "import {{ take, within }} from \"./take\";\n\
             export function measure() {{ return within(() => {call}); }}\n"
        );
        let files = [
            ("main.ts", "import \"dep\";\n"),
            ("node_modules/dep/package.json", DEPENDENCY_MANIFEST),
            (
                "node_modules/dep/index.ts",
                "import { measure } from \"../../measure\";\nexport const value = measure();\n",
            ),
            ("measure.ts", &measure[..]),
            (
                "take.ts",
                "export function take(options: { read: () => string }): number { return 1; }\n\
                 export function within<T>(run: () => T): T { return run(); }\n",
            ),
        ];
        for order in [1, u32::MAX] {
            with_program(&files, &["./main.ts"], 1, |program| {
                let build = check_and_request_types(program, order);
                let reported = build.reported(program.file("measure.ts"), code);
                assert_eq!(reported, [STOPS_BUILD], "{call}, order {order}");
            });
        }
    }
}

/// The package is lowered and not checked. Both files import each other, so in program order it's lowered before `pick.ts` is checked.
#[test]
fn constraints_do_not_depend_on_lowering() {
    let files = [
        (
            "main.ts",
            "import { used } from \"./pick\";\nexport const sum = used() + 1;\n",
        ),
        (
            "pick.ts",
            "import { use } from \"dep\";
type Last<T extends unknown[]> =
    T extends [unknown, ...infer R] ? (R extends [] ? T[0] : Last<R>) : T[number];
export function pick<T extends { size: number }[]>(last: Last<T>) { return last.size; }
export const used = () => use();
",
        ),
        ("node_modules/dep/package.json", DEPENDENCY_MANIFEST),
        (
            "node_modules/dep/index.ts",
            "import { pick } from \"../../pick\";
export function use() { return pick<{ size: number }[]>({ size: 1 }); }
",
        ),
    ];
    for order in [1, u32::MAX] {
        with_program(&files, &["./main.ts"], 1, |program| {
            let build = check_and_request_types(program, order);
            assert_eq!(build.codes(), [0; 0], "order {order}");
        });
    }
}

fn ask_for_member_accesses(files: &[(&str, &str)], threads: usize) -> Vec<Option<String>> {
    with_program(files, &["./main.ts"], threads, |program| {
        let all = program.files();
        let roles: Vec<FileRole> = (0..all.modules.len() as u32)
            .map(|file| all.role(FileId(file)))
            .collect();
        let inputs = QueryInputs {
            roles: &roles,
            checked_elsewhere: &[],
            builtin_types: &BuiltinTypeSymbols::compute(all, &[], Box::new(|| &[])),
            named_values: &NoNamedValues,
            alias_mentions: None,
            max_inference_nodes: 0,
            limits: Default::default(),
        };
        let main = program.file("main.ts");
        let build = check(program, &|checker, file| {
            if file != main {
                return Vec::new();
            }
            checker.with_queries(file, &inputs, |queries| {
                let hir = queries.hir();
                let mut accesses: Vec<(u32, ExprId)> = (hir.exprs.iter().enumerate())
                    .map(|(index, it)| (it.pos, ExprId(index as u32)))
                    .filter(|&(_, expression)| hir.member_key(expression).is_some())
                    .collect();
                accesses.sort();
                let mut texts = Vec::new();
                for (_, access) in accesses {
                    let ty = queries.expression_type(access).ok();
                    texts.push(ty.map(|ty| String::from_utf8(queries.type_text(ty)).unwrap()));
                }
                texts
            })
        });
        assert_eq!(build.codes(), [2339]);
        let lowered = build.program.lowered.into_iter();
        lowered.flat_map(|(_, texts)| texts).collect()
    })
}

#[test]
fn row_of_export_stars_exports_every_name() {
    let mut row = vec![("m0.ts".to_owned(), "export const v0 = 0;\n".to_owned())];
    for index in 1..8 {
        let below = index - 1;
        let text = format!("export * from \"./m{below}\";\nexport const v{index} = {index};\n");
        row.push((format!("m{index}.ts"), text));
    }
    let main = "import * as all from \"./m7\";\nexport const sum = [all.v0, all.v7, all.v8];\n";
    let files = row.iter().map(|(path, text)| (&path[..], &text[..]));
    let files: Vec<(&str, &str)> = files.chain([("main.ts", main)]).collect();
    for threads in [1, 4] {
        let found = ask_for_member_accesses(&files, threads);
        let found: Vec<Option<&str>> = found.iter().map(Option::as_deref).collect();
        assert_eq!(found, [Some("0"), Some("7"), None], "{threads} threads");
    }
}

#[test]
fn export_stars_in_a_cycle_export_every_name() {
    let files = [
        (
            "main.ts",
            "import * as a from \"./a\";\nimport * as b from \"./b\";\nimport * as above from \"./above\";\nexport const sum = [a.a, a.b, b.a, b.b, above.a, above.b, above.c, above.d];\n",
        ),
        ("above.ts", "export * from \"./a\";\nexport const c = 3;\n"),
        ("a.ts", "export * from \"./b\";\nexport const a = 1;\n"),
        ("b.ts", "export * from \"./a\";\nexport const b = 2;\n"),
    ];
    for threads in [1, 4] {
        let found = ask_for_member_accesses(&files, threads);
        let found: Vec<Option<&str>> = found.iter().map(Option::as_deref).collect();
        let expected = ["1", "2", "1", "2", "1", "2", "3"].map(Some);
        assert_eq!(found[..7], expected, "{threads} threads");
        assert_eq!(found[7], None, "{threads} threads");
    }
}

#[test]
fn parameters_without_types_in_a_list_of_functions_close_no_cycle() {
    let files = [
        (
            LacksBunTypes::DECLARATIONS,
            "declare const provided: any;\n",
        ),
        ("main.ts", "provided([(a, b) => {}, (c, d) => {}]);\n"),
    ];
    let disk = project_disk(&files, 1);
    with_host(&LacksBunTypes(&disk), PROJECT, "./main.ts", |program| {
        let all = program.files();
        let roles: Vec<FileRole> = (0..all.modules.len() as u32)
            .map(|file| all.role(FileId(file)))
            .collect();
        let inputs = QueryInputs {
            roles: &roles,
            checked_elsewhere: &[],
            builtin_types: &BuiltinTypeSymbols::compute(all, &[], Box::new(|| &[])),
            named_values: &NoNamedValues,
            alias_mentions: None,
            max_inference_nodes: 0,
            limits: Default::default(),
        };
        let build = check(program, &|checker, file| {
            let asked = checker.with_queries(file, &inputs, |queries| {
                let patterns: Vec<_> = queries.hir().params.iter().map(|it| it.pat).collect();
                let answers = patterns.into_iter().map(|it| queries.binding_type(it));
                answers.filter(Result::is_ok).count()
            });
            assert_eq!(asked, 4);
            checker.closed_cycle_count()
        });
        assert_eq!(build.codes(), [0; 0]);
        assert_eq!(build.program.lowered, [(program.file("main.ts"), 0)]);
    });
}

#[test]
fn untyped_package_stops_only_a_project_with_bun_types_installed() {
    for is_installed in [false, true] {
        let folder = match is_installed {
            true => "node_modules/@types/bun".to_owned(),
            false => format!("{}/bun", BringsBunTypes::TYPE_ROOT),
        };
        let manifest = format!("{folder}/package.json");
        let declarations = format!("{folder}/index.d.ts");
        let files = [
            (
                "main.ts",
                "import { z } from \"unused\";\nimport { x } from \"untyped\";\n\
                 export const one: number = x;\nx((a, b) => {});\nx([c => {}]);\n",
            ),
            (
                "node_modules/unused/package.json",
                "{ \"name\": \"unused\", \"version\": \"1.0.0\", \"main\": \"index.js\" }",
            ),
            ("node_modules/unused/index.js", "exports.z = 1;\n"),
            (
                "node_modules/untyped/package.json",
                "{ \"name\": \"untyped\", \"version\": \"1.0.0\", \"main\": \"index.js\" }",
            ),
            ("node_modules/untyped/index.js", "exports.x = () => 1;\n"),
            (
                &manifest[..],
                "{ \"name\": \"@types/bun\", \"version\": \"1.0.0\", \"types\": \"index.d.ts\" }",
            ),
            (&declarations[..], "declare const Bun: number;\n"),
            NAMES_BUN_TYPES,
        ];
        let disk = project_disk(&files, 1);
        with_host(&BringsBunTypes(&disk), PROJECT, "./main.ts", |program| {
            let is_brought = matches!(program.loaded.bun_types, BunTypes::Brought);
            assert_eq!(is_brought, !is_installed);
            let build = check_only(program);
            let codes: &[u32] = match is_installed {
                true => &[7016, 7016, 7006, 7006, 7006],
                false => &[],
            };
            assert_eq!(build.codes(), codes);
            assert!(
                build
                    .diagnostics()
                    .all(|it| it.effect == Effect::StopsBuild)
            );
        });
    }
}

#[test]
fn import_that_the_build_finds_in_a_file_that_is_not_compiled_stops_only_a_project_with_bun_types_installed()
 {
    for is_installed in [false, true] {
        let folder = match is_installed {
            true => "node_modules/@types/bun".to_owned(),
            false => format!("{}/bun", BringsBunTypes::TYPE_ROOT),
        };
        let manifest = format!("{folder}/package.json");
        let declarations = format!("{folder}/index.d.ts");
        let files = [
            ("main.ts", REACHED_WITHOUT_ITS_CODE[0]),
            (
                "reached.ts",
                "import { x } from \"untyped\";\nimport logo from \"untyped/logo.svg\";\n\
                 import { y } from \"absent\";\n\
                 export type Size = number;\nexport const one: number = x + y + logo;\n",
            ),
            ("node_modules/untyped/logo.svg", "<svg/>\n"),
            (
                "node_modules/untyped/package.json",
                "{ \"name\": \"untyped\", \"version\": \"1.0.0\", \"main\": \"index.js\" }",
            ),
            ("node_modules/untyped/index.js", "exports.x = 1;\n"),
            (
                &manifest[..],
                "{ \"name\": \"@types/bun\", \"version\": \"1.0.0\", \"types\": \"index.d.ts\" }",
            ),
            (&declarations[..], "declare const Bun: number;\n"),
            NAMES_BUN_TYPES,
        ];
        let disk = project_disk(&files, 1);
        let host = BringsBunTypes(&disk);
        with_host_and_look_for_type_errors(&host, PROJECT, "./main.ts", |program| {
            assert!(!program.files().is_compiled(program.file("reached.ts")));
            let build = check_only(program);
            let found: Vec<(u32, &[u8])> = (build.diagnostics())
                .map(|it| (it.diagnostic.code, &it.diagnostic.args[0][..]))
                .collect();
            let absent: (u32, &[u8]) = (2307, b"absent");
            let all = [(7016, &b"untyped"[..]), (2307, b"untyped/logo.svg"), absent];
            assert_eq!(found, all[if is_installed { 0 } else { 2 }..]);
        });
    }
}

/// `bun check` decides which of these stop a build, which reports them.
#[test]
fn the_check_finds_the_same_under_brought_declarations_as_under_installed_ones() {
    for is_installed in [false, true] {
        let folder = match is_installed {
            true => "node_modules/@types/bun".to_owned(),
            false => format!("{}/bun", BringsBunTypes::TYPE_ROOT),
        };
        let manifest = format!("{folder}/package.json");
        let declarations = format!("{folder}/index.d.ts");
        let files = [
            (
                "main.ts",
                "const odd: number = Bun.version;\n\
                 const kept = Bun.version;\nconst far: number = kept;\n\
                 Bun.take(1);\nconst take = Bun.take;\ntake(2);\n\
                 declare const held: Held;\nheld.b;\n\
                 export const made: Made = Bun.make();\ninterface Made { own: number }\n\
                 export const wrong: number = \"text\";\nBun.take(missing);\n",
            ),
            (
                &manifest[..],
                "{ \"name\": \"@types/bun\", \"version\": \"1.0.0\", \"types\": \"index.d.ts\" }",
            ),
            (
                &declarations[..],
                "declare const Bun: { version: string; take(text: string): void; make(): Held };\n\
                 interface Held { a: number }\n",
            ),
        ];
        for names_them in [false, true] {
            let with_names = [&files[..], &[NAMES_BUN_TYPES]].concat();
            let disk = project_disk(if names_them { &with_names } else { &files }, 1);
            with_host(&BringsBunTypes(&disk), PROJECT, "./main.ts", |program| {
                let is_held = matches!(program.loaded.bun_types, BunTypes::Installed);
                assert_eq!(is_held, is_installed && names_them);
                let codes = [2322, 2322, 2345, 2345, 2339, 2741, 2322, 2304];
                assert_eq!(check_only(program).codes(), codes);
            });
        }
    }
}

/// That the first is no mistake of the program is found where the build reports it: `bun check` does not say it.
#[test]
fn a_script_of_the_program_that_takes_a_name_of_the_brought_declarations_is_reported() {
    let folder = format!("{}/bun", BringsBunTypes::TYPE_ROOT);
    let (manifest, declarations) = (
        format!("{folder}/package.json"),
        format!("{folder}/index.d.ts"),
    );
    let files = [
        (
            "main.ts",
            "type Listeners = { two: number };\ntype Twice = 1;\ntype Twice = 2;\n",
        ),
        (
            &manifest[..],
            "{ \"name\": \"@types/bun\", \"version\": \"1.0.0\", \"types\": \"index.d.ts\" }",
        ),
        (&declarations[..], "interface Listeners { one: number }\n"),
    ];
    let disk = project_disk(&files, 1);
    with_host(&BringsBunTypes(&disk), PROJECT, "./main.ts", |program| {
        assert_eq!(check_only(program).codes(), [2300, 2300, 2300]);
    });
}

#[test]
fn what_the_types_of_bun_refer_to_is_brought_with_them() {
    let manifest = |name: &str| {
        format!(r#"{{ "name": "{name}", "version": "1.0.0", "types": "index.d.ts" }}"#)
    };
    let (of_bun, of_node) = (manifest("@types/bun"), manifest("@types/node"));
    let files = [
        ("main.ts", "export const id: number = later();\n"),
        ("node_modules/@types/bun/package.json", &of_bun[..]),
        (
            "node_modules/@types/bun/index.d.ts",
            "/// <reference types=\"node\" />\n",
        ),
        ("node_modules/@types/node/package.json", &of_node[..]),
        (
            "node_modules/@types/node/index.d.ts",
            "declare function later(): { ref(): void };\n",
        ),
    ];
    let names_node = (
        "tsconfig.json",
        r#"{ "compilerOptions": { "strict": true, "noLib": true, "types": ["node"] } }"#,
    );
    for names_them in [false, true] {
        let with_names = [&files[..], &[names_node]].concat();
        let disk = project_disk(if names_them { &with_names } else { &files }, 1);
        with_host(&BringsBunTypes(&disk), PROJECT, "./main.ts", |program| {
            let of_node = program.file("node_modules/@types/node/index.d.ts");
            assert_eq!(program.files().is_brought(of_node), !names_them);
            assert_eq!(check_only(program).codes(), [2322], "{names_them}");
        });
    }
}

#[test]
fn a_project_that_writes_no_check_is_told_of_early_errors_alone() {
    let no_check = (
        "tsconfig.json",
        r#"{ "compilerOptions": { "strict": true, "noLib": true, "types": [], "noCheck": true } }"#,
    );
    let wrong = ("main.ts", "export const weight: number = \"three\";\n");
    with_look_for_type_errors(&[wrong], &["./main.ts"], |program| {
        assert_eq!(check_only(program).codes(), [2322]);
    });
    with_look_for_type_errors(&[wrong, no_check], &["./main.ts"], |program| {
        assert_eq!(check_only(program).codes(), [0; 0]);
    });
    let declared_twice = ("main.ts", "let x;\nlet x;\nexport {};\n");
    with_look_for_type_errors(&[declared_twice, no_check], &["./main.ts"], |program| {
        assert!(check_only(program).codes().contains(&2451));
    });
}

#[test]
fn what_is_an_error_only_in_a_module_stops_nothing_in_a_script_of_the_project() {
    let reports_unused = (
        "tsconfig.json",
        r#"{ "compilerOptions": { "strict": true, "noLib": true, "types": [], "noUnusedLocals": true } }"#,
    );
    let umd = (
        "shapes.d.ts",
        "export declare function area(): number;\nexport as namespace Shapes;\n",
    );
    let global = (
        "kept.d.ts",
        "interface KeptConstructor { one: number }\ndeclare var Kept: KeptConstructor;\n",
    );
    let cases: [(&str, &[(&str, &str)], u32); 5] = [
        ("const kept = this.kept;\nkept;\n", &[], 2532),
        ("class Unused {}\n", &[reports_unused], 6196),
        (
            "declare module \"made-up\" {\n  const one: number;\n}\n",
            &[],
            2664,
        ),
        ("Shapes.area();\n", &[umd], 2686),
        ("var Kept: KeptConstructor;\nKept.one;\n", &[global], 2454),
    ];
    for (script, beside, code) in cases {
        let module = format!("{script}export {{}};\n");
        for (text, codes) in [(script, &[][..]), (&module[..], &[code][..])] {
            let files = [&[("main.ts", text)], beside].concat();
            with_look_for_type_errors(&files, &["./main.ts"], |program| {
                assert_eq!(check_only(program).codes(), codes, "{text}");
            });
        }
    }
    let inside = "function outer() {\n  const inner = 1;\n}\nouter();\n";
    with_look_for_type_errors(
        &[("main.ts", inside), reports_unused],
        &["./main.ts"],
        |program| {
            assert_eq!(check_only(program).codes(), [6133]);
        },
    );
}

#[test]
fn an_entry_point_that_the_project_excludes_is_told_of_early_errors_alone() {
    let options = r#""compilerOptions": { "strict": true, "noLib": true, "types": [] }"#;
    let excludes = format!(r#"{{ {options}, "exclude": ["job.worker.ts"] }}"#);
    let main = ("main.ts", "export const one: number = 1;\n");
    let worker = (
        "job.worker.ts",
        "import { part } from \"./part\";\nexport const wrong: number = part;\n",
    );
    let part = ("part.ts", "export const part: string = 1;\n");
    let entry_points = ["./main.ts", "./job.worker.ts"];
    with_look_for_type_errors(&[main, worker, part], &entry_points, |program| {
        assert_eq!(check_only(program).codes(), [2322, 2322]);
    });
    let excluded = [main, worker, part, ("tsconfig.json", &excludes[..])];
    with_look_for_type_errors(&excluded, &entry_points, |program| {
        assert_eq!(check_only(program).codes(), [0; 0]);
    });
    let imports_part = ("main.ts", "export { part } from \"./part\";\n");
    let shared = [imports_part, worker, part, ("tsconfig.json", &excludes[..])];
    with_look_for_type_errors(&shared, &entry_points, |program| {
        assert_eq!(check_only(program).codes(), [2322]);
    });
    let declared_twice = ("job.worker.ts", "let x;\nlet x;\nexport {};\n");
    let early = [main, declared_twice, ("tsconfig.json", &excludes[..])];
    with_look_for_type_errors(&early, &entry_points, |program| {
        assert!(check_only(program).codes().contains(&2451));
    });
}

#[test]
fn a_field_declared_again_below_a_class_is_reported_from_the_target_on_that_defines_fields() {
    let main = (
        "main.ts",
        "class Parcel { label: string | number = \"plain\"; }\n\
         export class Numbered extends Parcel { label!: number; }\n",
    );
    for (target, codes) in [("es2020", &[][..]), ("es2022", &[2612][..])] {
        let written = format!(
            r#"{{ "compilerOptions": {{ "strict": true, "noLib": true, "types": [], "target": "{target}" }} }}"#
        );
        let files = [main, ("tsconfig.json", &written[..])];
        with_look_for_type_errors(&files, &["./main.ts"], |program| {
            assert_eq!(check_only(program).codes(), codes, "{target}");
        });
    }
}

#[test]
fn a_field_read_in_front_of_its_declaration_is_reported_under_every_target() {
    let in_front = "export class Parcel { first = this.second; second = 1; }\n";
    let of_parameter =
        "export class Parcel { doubled = this.n * 2; constructor(public n: number) {} }\n";
    let of_base = "class Base { kept = 1; }\n\
         export class Parcel extends Base { first = this.kept; kept = 2; }\n";
    for (text, target, codes) in [
        (in_front, "es2020", &[2729][..]),
        (in_front, "es2022", &[2729][..]),
        (of_parameter, "es2020", &[][..]),
        (of_parameter, "es2022", &[2729][..]),
        (of_base, "es2020", &[][..]),
        (of_base, "es2022", &[2729][..]),
    ] {
        let written = format!(
            r#"{{ "compilerOptions": {{ "strict": true, "noLib": true, "types": [], "target": "{target}" }} }}"#
        );
        let files = [("main.ts", text), ("tsconfig.json", &written[..])];
        with_look_for_type_errors(&files, &["./main.ts"], |program| {
            assert_eq!(check_only(program).codes(), codes, "{target}: {text}");
        });
    }
}

#[test]
fn a_thread_gives_memory_back_under_a_hundred_times_in_a_long_check() {
    let mut before = 30_000;
    let mut is_due = |files_left: &usize| {
        let is_due = crate::has_fallen_by_an_eighth(before, *files_left);
        if is_due {
            before = *files_left;
        }
        is_due
    };
    let due: Vec<usize> = (0..30_000).rev().filter(&mut is_due).collect();
    assert_eq!(due.len(), 74);
    assert_eq!(due[..4], [26_250, 22_969, 20_098, 17_586]);
    assert_eq!(due[due.len() - 4..], [3, 2, 1, 0]);
    assert!(!crate::has_fallen_by_an_eighth(0, 0));
}
