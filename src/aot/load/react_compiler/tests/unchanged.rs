use bun_ast::runtime::ReactCompilerMode;
use bun_ast::{Loader, Log};
use bun_sema::hir::{ExprTag, FnBody};
use bun_sema::hir_from_data::{DataValue, HostValue};
use bun_sema::resolve::TreeChange;
use bun_sema_parser::{CompileParseOptions, parse_for_compile};

use super::{
    COMPILER_RUNTIME, HELLO, MAIN_PATH, RULE, Tree, UNTYPED_HELLO, with_compiled_tree,
    with_project, with_tree, with_workbench,
};
use crate::compile::testing::default_settings;
use crate::diagnostics::{Diagnostics, LoadMessages};
use crate::load::react_compiler::names_bound_again::find_name_bound_elsewhere;
use crate::load::react_compiler::{ReactCompiler, may_hold_component_or_hook};
use crate::load::source_provider::WithoutServices;
use crate::options::PathFilter;

struct NodeShapes {
    expressions: Vec<(ExprTag, u32, u32)>,
    statement_starts: Vec<u32>,
    type_ranges: Vec<(u32, u32)>,
    function_count: usize,
}

fn node_shapes(text: &str, mode: ReactCompilerMode) -> NodeShapes {
    with_tree("main.tsx", text, mode, |tree| {
        let hir = tree.hir();
        let expressions = hir.exprs.iter();
        NodeShapes {
            expressions: expressions
                .map(|it| (it.kind.tag(), it.pos, it.end))
                .collect(),
            statement_starts: hir.stmts.iter().map(|it| it.start).collect(),
            type_ranges: hir.types.iter().map(|it| (it.pos, it.end)).collect(),
            function_count: hir.fns.len(),
        }
    })
}

#[test]
fn only_a_file_that_may_hold_a_component_or_a_hook_is_parsed_a_second_time() {
    for (text, expected) in [
        (
            "export function add(a: number, b: number) { return a + b; }",
            false,
        ),
        ("export function Label() { return null; }", false),
        (
            "export function Label() { used(); user.useless(); use(); return 'use'; }",
            false,
        ),
        ("export function Label() { return <b />; }", true),
        ("export function Label() { return <></>; }", true),
        ("export function Label() { useThing(); return null; }", true),
        ("export function Label() { use1(); return null; }", true),
        (
            "export function Label() { (useThing as any)!(); return null; }",
            true,
        ),
        (
            "export function Label() { Things.useThing(); return null; }",
            true,
        ),
        (
            "export function Label() { Things['useThing'](); return null; }",
            true,
        ),
        (
            "import { useThing as thing } from 'things'; export function Label() { thing(); return null; }",
            true,
        ),
        (
            "export function add(a: number, b: number) { 'use memo'; return a + b; }",
            true,
        ),
        (
            "export const add = (a: number, b: number) => { 'use forget'; return a + b; };",
            true,
        ),
    ] {
        let found = with_workbench(text, |bench| {
            may_hold_component_or_hook(&bench.tree, &bench.atoms)
        });
        assert_eq!(found, expected, "{text}");
    }
}

fn write_messages(messages: &LoadMessages) -> (Log, bool) {
    let mut diagnostics = Diagnostics::new();
    diagnostics.add_load_messages(messages);
    assert!(diagnostics.has_errors());
    let has_internal_errors = diagnostics.has_internal_errors();
    let mut log = Log::init();
    diagnostics.write_to(&mut log);
    (log, has_internal_errors)
}

#[test]
fn applies_to_javascript_like_loaders_outside_node_modules() {
    use ReactCompilerMode::{Client, Disabled, Ssr};
    let messages = LoadMessages::default();
    for (mode, path, loader, expected) in [
        (Client, "/project/a.tsx", Loader::Tsx, true),
        (Client, "/project/a.js", Loader::Jsx, true),
        (Ssr, "/project/a.tsx", Loader::Tsx, true),
        (Client, "/project/a.ts", Loader::Ts, true),
        (Client, "/project/a.mjs", Loader::Js, true),
        (Ssr, "/project/a.ts", Loader::Ts, true),
        (Client, "/project/a.json", Loader::Json, false),
        (Client, "/project/node_modules/p/a.tsx", Loader::Tsx, false),
        (Client, "/project/node_modules/p/a.ts", Loader::Ts, false),
        (Disabled, "/project/a.tsx", Loader::Tsx, false),
    ] {
        let compiler = ReactCompiler::new(mode, &WithoutServices, &messages);
        let applies = compiler.applies_to(path.as_bytes(), loader);
        assert_eq!(applies, expected, "{mode:?} {path}");
    }
}

#[test]
fn for_module_compiles_every_javascript_like_loader_outside_node_modules() {
    use ReactCompilerMode::{Client, Disabled, Ssr};
    for (mode, loader, is_node_module, is_compiled, expected) in [
        (Client, Loader::Tsx, false, true, Client),
        (Client, Loader::Jsx, false, true, Client),
        (Client, Loader::Ts, false, true, Client),
        (Client, Loader::Js, false, true, Client),
        (Ssr, Loader::Ts, false, true, Ssr),
        (Client, Loader::Json, false, true, Disabled),
        (Client, Loader::Css, false, true, Disabled),
        (Client, Loader::Tsx, true, true, Disabled),
        (Client, Loader::Ts, false, false, Disabled),
        (Disabled, Loader::Tsx, false, true, Disabled),
    ] {
        let got = mode.for_module(loader, || is_node_module, || is_compiled);
        assert_eq!(
            got, expected,
            "{mode:?} {loader:?} node_module={is_node_module} compiled={is_compiled}"
        );
    }
}

#[test]
fn for_module_does_not_scan_the_path_when_the_compiler_is_off() {
    let mode = ReactCompilerMode::Disabled.for_module(
        Loader::Tsx,
        || panic!("is_node_module ran with the compiler off"),
        || panic!("is_compiled ran with the compiler off"),
    );
    assert_eq!(mode, ReactCompilerMode::Disabled);
}

#[test]
fn applies_to_narrows_by_the_path_filter() {
    fn not_a_test_file(path: &[u8]) -> bool {
        !path.ends_with(b".test.ts")
    }
    let messages = LoadMessages::default();
    let compiler = ReactCompiler::new(ReactCompilerMode::Client, &WithoutServices, &messages)
        .with_filter(Some(PathFilter(&not_a_test_file)));
    for (path, loader, expected) in [
        ("/project/useTotal.ts", Loader::Ts, true),
        ("/project/useTotal.test.ts", Loader::Ts, false),
        ("/project/node_modules/p/useTotal.ts", Loader::Ts, false),
        ("/project/data.json", Loader::Json, false),
    ] {
        let applies = compiler.applies_to(path.as_bytes(), loader);
        assert_eq!(applies, expected, "{path}");
    }
}

#[test]
fn disabled_mode_changes_nothing() {
    with_workbench(HELLO, |bench| {
        let messages = LoadMessages::default();
        let compiler = ReactCompiler::new(ReactCompilerMode::Client, &WithoutServices, &messages);
        let nodes = bench.tree.exprs.as_ptr();

        let (change, source) = bench.transform(ReactCompilerMode::Disabled);
        assert_eq!(change, TreeChange::Unchanged);
        assert!(!source.has_compiled_components);
        assert!(!compiler.needs_declarations(&source));
        assert_eq!(bench.tree.exprs.as_ptr(), nodes);

        let (change, source) = bench.transform(ReactCompilerMode::Client);
        assert_eq!(change, TreeChange::Changed);
        assert!(source.has_compiled_components);
        assert!(compiler.needs_declarations(&source));
        assert_ne!(bench.tree.exprs.as_ptr(), nodes);
    });
}

#[test]
fn file_without_components_is_not_copied() {
    let no_candidate = "export const x: number = 1;\n\
                        export function double(value: number) { return value * 2; }\n";
    let no_component = "export function Plain() { return 1; }\n";
    for text in [no_candidate, no_component] {
        with_workbench(text, |bench| {
            let nodes = bench.tree.exprs.as_ptr();
            let (change, source) = bench.transform(ReactCompilerMode::Client);
            assert_eq!(change, TreeChange::Unchanged, "{text}");
            assert!(!source.has_compiled_components, "{text}");
            assert_eq!(bench.tree.exprs.as_ptr(), nodes, "{text}");
        });
    }
}

#[test]
fn node_modules_file_is_not_compiled() {
    let main = "export { Hello as Installed } from 'widgets';\n\
                export { Hello } from './widget.jsx';\n";
    let manifest = r#"{"name":"widgets","version":"1.0.0","main":"index.jsx"}"#;
    let files = [
        ("main.tsx", main),
        ("widget.jsx", UNTYPED_HELLO),
        ("node_modules/widgets/package.json", manifest),
        ("node_modules/widgets/index.jsx", UNTYPED_HELLO),
    ];
    with_project(
        &files,
        &default_settings(),
        ReactCompilerMode::Client,
        |project| {
            let installed = Tree::new(project, "node_modules/widgets/index.jsx");
            assert!(!installed.has_compiled_components());
            assert_eq!(installed.count_jsx_elements(), 1);
            assert!(installed.imported_names(COMPILER_RUNTIME).is_empty());

            let own = Tree::new(project, "widget.jsx");
            assert!(own.has_compiled_components());
            assert_eq!(own.count_jsx_elements(), 0);
        },
    );
}

#[test]
fn ts_loader_without_jsx_is_compiled() {
    let text = "export function useDouble(value: number) {\n\
                useState(value);\n\
                return [value * 2];\n\
                }\n";
    let is_compiled = |name: &str| {
        let mode = ReactCompilerMode::Client;
        with_tree(name, text, mode, |tree| tree.has_compiled_components())
    };
    assert!(is_compiled("main.ts"));
    assert!(is_compiled("main.tsx"));
}

#[test]
fn use_no_memo_opts_out() {
    with_compiled_tree(&["'use no memo';\n", HELLO].concat(), |tree| {
        assert!(!tree.has_compiled_components());
        assert_eq!(tree.count_jsx_elements(), 1);
    });

    let skipped = "export function Skipped() {\n\
                   'use no memo';\n\
                   return <hr />;\n\
                   }\n";
    with_compiled_tree(&[skipped, HELLO].concat(), |tree| {
        assert!(tree.has_compiled_components());
        assert_eq!(tree.cache_size(tree.function_named("Skipped")), None);
        assert!(tree.cache_size(tree.function_named("Hello")).is_some());
        assert_eq!(tree.count_jsx_elements(), 1);
    });
}

#[test]
fn plain_function_is_left_alone() {
    let text = [
        "function double(value: number) {\nreturn value * 2;\n}\n",
        HELLO,
    ]
    .concat();
    let record_of_double = |mode: ReactCompilerMode| {
        with_tree("main.tsx", &text, mode, |tree| {
            let function = tree.hir()[tree.function_named("double")];
            let FnBody::Block(body) = function.body else {
                panic!("expected a block");
            };
            (tree.has_compiled_components(), function.params, body)
        })
    };
    let (is_compiled, parameters, body) = record_of_double(ReactCompilerMode::Client);
    assert!(is_compiled);
    assert_eq!(
        (false, parameters, body),
        record_of_double(ReactCompilerMode::Disabled)
    );
}

#[test]
fn rule_violation_leaves_the_function_as_written() {
    let broken = "export function Broken(props: { on: boolean }) {\n\
                  if (props.on) {\n\
                  useState(0);\n\
                  }\n\
                  return <div />;\n\
                  }\n";
    with_compiled_tree(&[broken, RULE].concat(), |tree| {
        assert!(tree.has_compiled_components());
        assert_eq!(tree.cache_size(tree.function_named("Broken")), None);
        assert!(tree.cache_size(tree.function_named("Rule")).is_some());
        assert_eq!(tree.count_jsx_elements(), 1);
    });
    with_compiled_tree(broken, |tree| assert!(!tree.has_compiled_components()));
}

#[test]
fn generation_error_is_a_build_error() {
    let messages = LoadMessages::default();
    let compiler = ReactCompiler::new(ReactCompilerMode::Client, &WithoutServices, &messages);
    compiler.report_compiler_error("Invalid type configuration for module", MAIN_PATH);
    let (log, has_internal_errors) = write_messages(&messages);
    assert!(!has_internal_errors);
    assert_eq!((log.msgs.len(), log.errors.get()), (1, 1));
    let expected =
        b"React Compiler: Invalid type configuration for module in \"/project/main.tsx\"";
    let msgs = log.msgs.take();
    assert_eq!(&*msgs[0].data.text, expected);
}

#[test]
fn unsupported_node_is_an_internal_error() {
    let messages = LoadMessages::default();
    let compiler = ReactCompiler::new(ReactCompilerMode::Client, &WithoutServices, &messages);
    compiler.report_unsupported_node("EClass", MAIN_PATH);
    let (log, has_internal_errors) = write_messages(&messages);
    assert!(has_internal_errors);
    assert_eq!(log.msgs.len(), 1);
    let expected = b"React Compiler output has a EClass node in /project/main.tsx";
    let msgs = log.msgs.take();
    assert!(msgs[0].data.text.ends_with(expected));
}

#[test]
fn existing_ids_keep_their_nodes() {
    let text = ["const limit: number = 2 * 3;\n", HELLO, RULE].concat();
    let written = node_shapes(&text, ReactCompilerMode::Disabled);
    let compiled = node_shapes(&text, ReactCompilerMode::Client);
    assert!(compiled.expressions.len() > written.expressions.len());
    assert_eq!(
        compiled.expressions[..written.expressions.len()],
        written.expressions[..]
    );
    assert!(compiled.statement_starts.len() > written.statement_starts.len());
    let statement_count = written.statement_starts.len();
    assert_eq!(
        compiled.statement_starts[..statement_count],
        written.statement_starts[..]
    );
    assert_eq!(
        compiled.type_ranges[..written.type_ranges.len()],
        written.type_ranges[..]
    );
    assert_eq!(compiled.function_count, written.function_count);
}

#[test]
fn name_that_binds_to_another_declaration_behind_the_writer_is_found() {
    let written = "const rate = 100;\n\
                   {\n\
                   let rate = 3;\n\
                   function Listed({ items }: { items: number[] }) {\n\
                   return <p>{items.map(n => n * rate)}</p>;\n\
                   }\n\
                   console.log(Listed);\n\
                   }\n";
    let twin = written.replace("let rate", "let late");
    with_workbench(&twin, |bench| {
        let (change, _) = bench.transform(ReactCompilerMode::Client);
        assert_eq!(change, TreeChange::Changed);
        let (arena, atoms, compiled) = (bench.arena, &bench.atoms, &bench.tree);
        let parse = |text: &str| {
            let options = CompileParseOptions {
                path: MAIN_PATH,
                script_kind: None,
                experimental_decorators: false,
                every_file_is_a_module: true,
                reads_jsdoc: true,
                accepts_legacy_octal: false,
                ignores_pure_comments: false,
            };
            parse_for_compile(arena, &options, text.as_bytes(), atoms)
        };
        let of_its_own_text = find_name_bound_elsewhere(&parse(&twin), compiled, atoms, arena);
        assert_eq!(of_its_own_text, None);
        let found = find_name_bound_elsewhere(&parse(written), compiled, atoms, arena);
        let (position, name) = found.expect("the name binds to the outer declaration");
        assert_eq!(atoms.bytes(name), b"rate");
        assert_eq!(position as usize, written.find("* rate").unwrap() + 2);
    });
}

#[test]
fn file_with_macro_is_left_as_written_without_the_bundler() {
    let text = "import { version } from './macro.ts' with { type: 'macro' };\n\
                export const built = version();\n\
                export function Hello({ name }: { name: string }) {\n\
                return <div>{name}{built}</div>;\n\
                }\n";
    with_workbench(text, |bench| {
        let arena = bench.arena;
        let (_, analysis) = bench.analyze(&[]);
        let [call] = *analysis.pending_macro_calls else {
            panic!("expected one macro call");
        };
        let result = &*arena.alloc(DataValue::Number(7.0));
        let host_values = &*arena.alloc_slice_copy(&[(call, HostValue::Data(result))]);
        bench.analyze(host_values);

        let (change, _) = bench.transform(ReactCompilerMode::Client);
        assert_eq!(change, TreeChange::Unchanged);
    });
}
