use crate::compile::testing::with_bind_input_of_test_files;
use crate::ir::generated::ImportPhase;
use crate::modules::testing::{bind_whole_program, file_named, with_graph_of_test_files};
use crate::modules::{BindInput, ModuleGraph, ModuleRef};

const GAUGE: (&str, &str) = (
    "gauge.cjs",
    "if (globalThis.cold) throw 0;\nexports.reading = 1;",
);

fn files_that_run_again<'a>(
    files: &[(&'a str, &str)],
    test_files: usize,
    preloads: usize,
) -> Vec<&'a str> {
    with_graph_of_test_files(files, test_files, preloads, |graph, input| {
        let names = files.iter().map(|&(name, _)| name);
        names
            .filter(|name| graph.may_be_reevaluated(file_named(input, name)))
            .collect()
    })
}

#[test]
fn mocked_package_reloads_with_importers() {
    let es = r#"{ "type": "module", "main": "index.js" }"#;
    let test_file = "import { test, vi } from 'bun:test';\nimport './reader.ts';\nvi.mock('kit');\nvi.mock('old');\nvi.mock('./own.ts');\ntest('t', () => import('kit'));";
    let files = [
        ("a.test.ts", test_file),
        (
            "reader.ts",
            "import { x } from 'kit';\nimport { w } from 'free';\nimport './own.ts';\nimport 'old';\nexport const y = [x, w];",
        ),
        ("own.ts", "export const z = 1;"),
        ("node_modules/kit/package.json", es),
        ("node_modules/kit/index.js", "export const x = 1;"),
        ("node_modules/free/package.json", es),
        ("node_modules/free/index.js", "export const w = 1;"),
        ("node_modules/old/package.json", r#"{ "main": "index.js" }"#),
        ("node_modules/old/index.js", "exports.v = 1;"),
    ];
    let code = files.iter().map(|&(name, _)| name);
    let code = code.filter(|name| !name.ends_with(".json"));
    let marked: Vec<&str> = with_graph_of_test_files(&files, 1, 0, |graph, input| {
        code.filter(|name| graph.may_be_reevaluated(file_named(input, name)))
            .collect()
    });
    assert_eq!(
        marked,
        [
            "reader.ts",
            "own.ts",
            "node_modules/kit/index.js",
            "node_modules/old/index.js"
        ]
    );
}

fn reloadable_files<'a>(files: &[(&'a str, &str)], test_files: usize) -> Vec<&'a str> {
    with_graph_of_test_files(files, test_files, 0, |graph, input| {
        let names = files.iter().map(|&(name, _)| name);
        names
            .filter(|name| graph.is_reloadable(file_named(input, name)))
            .collect()
    })
}

#[test]
fn a_mocked_file_and_its_importers_are_reloadable() {
    let files = [
        (
            "a.test.ts",
            "import { vi } from 'bun:test';\nimport './top.ts';\nimport './aside.ts';\nvi.doMock('./dep.ts', () => ({}));",
        ),
        ("b.test.ts", "import './aside.ts';\nimport('./top.ts');"),
        ("top.ts", "export * from './user.cjs';"),
        ("user.cjs", "exports.dep = require('./dep.ts');"),
        ("dep.ts", "import './below.ts';\nexport const who = 1;"),
        ("below.ts", "export const low = 1;"),
        ("aside.ts", "export const far = 1;"),
    ];
    assert_eq!(
        reloadable_files(&files, 2),
        ["a.test.ts", "top.ts", "user.cjs", "dep.ts"]
    );
}

fn reloadable_commonjs_files<'a>(files: &[(&'a str, &str)], test_files: usize) -> Vec<&'a str> {
    with_graph_of_test_files(files, test_files, 0, |graph, input| {
        let is_marked = &graph.test_run().is_reloadable_commonjs;
        let names = files.iter().map(|&(name, _)| name);
        names
            .filter(|name| is_marked[file_named(input, name).idx()])
            .collect()
    })
}

#[test]
fn evicted_commonjs_files_may_run_again() {
    let files = [
        (
            "a.test.ts",
            "import { mock } from 'bun:test';\nimport './user.cjs';\nimport './reader.ts';\nmock.module('./gauge.cjs', () => ({}));\nmock.module('node:os', () => ({}));",
        ),
        ("b.test.ts", "import './above.cjs';\nimport './aside.cjs';"),
        ("gauge.cjs", "exports.word = 1;"),
        (
            "user.cjs",
            "exports.word = () => require('./gauge.cjs').word;",
        ),
        ("above.cjs", "exports.user = require('./reader.ts');"),
        (
            "reader.ts",
            "import './system.cjs';\nimport os from 'node:os';\nexport const host = os;",
        ),
        ("system.cjs", "exports.os = require('node:os');"),
        ("aside.cjs", "exports.far = 1;"),
    ];
    assert_eq!(
        reloadable_commonjs_files(&files, 2),
        ["gauge.cjs", "user.cjs", "above.cjs"]
    );
    let without_mock = [("a.test.ts", "import './gauge.cjs';"), files[2]];
    assert!(reloadable_commonjs_files(&without_mock, 1).is_empty());
}

#[test]
fn importers_of_a_mocked_built_in_module_are_reloadable() {
    let files = [
        (
            "a.test.ts",
            "import { mock } from 'bun:test';\nimport './reader.ts';\nmock.module('node:os', () => ({}));",
        ),
        (
            "reader.ts",
            "import os from 'node:os';\nexport const host = os;",
        ),
        ("b.test.ts", "import './other.ts';"),
        (
            "other.ts",
            "import path from 'node:path';\nexport const sep = path;",
        ),
    ];
    assert_eq!(reloadable_files(&files, 2), ["a.test.ts", "reader.ts"]);
}

#[test]
fn instances_of_es_modules() {
    let files = [
        (
            "a.test.ts",
            "import { vi } from 'bun:test';\nimport { read } from './user.ts';\nimport './old.cjs';\nvi.doMock('./dep.ts', () => ({}));\nread();",
        ),
        (
            "user.ts",
            "import { who } from './dep.ts';\nexport const read = () => who;\nexport let count = 0;\nlet hidden = 1;\nhidden++;",
        ),
        ("old.cjs", "exports.dep = require('./dep.ts');"),
        ("dep.ts", "export const who = 1;"),
    ];
    with_graph_of_test_files(&files, 1, 0, |graph, input| {
        let (user, dep) = (file_named(input, "user.ts"), file_named(input, "dep.ts"));
        let layout = graph.instance_layout(user);
        let layout = layout.expect("user.ts imports a mocked file");
        assert_eq!(layout.exports().len(), 2);
        assert_eq!(layout.links(), [dep]);
        assert_eq!(layout.field_of_link(dep), Some(2));
        assert_eq!(layout.field_of_mock(ModuleRef::File(dep)), Some(3));
        assert_eq!(layout.field_of_namespace(ImportPhase::Evaluation), 4);
        assert_eq!(layout.field_of_scope(), 6);
        assert!(graph.has_instances(file_named(input, "a.test.ts")));
        assert!(graph.is_reloadable(file_named(input, "old.cjs")));
        assert!(!graph.has_instances(file_named(input, "old.cjs")));
    });
}

#[test]
fn an_importer_of_a_mocked_file_is_reloadable_where_every_module_may_load_again() {
    let files = [
        ("a.test.ts", "import './user.ts';"),
        (
            "b.test.ts",
            "import { vi } from 'bun:test';\nimport './user.ts';\nvi.mock('./dep.ts', () => ({}));",
        ),
        ("user.ts", "import './dep.ts';\nexport const who = 1;"),
        ("dep.ts", "export const dep = 1;"),
    ];
    with_bind_input_of_test_files(&files, 2, 0, |input| {
        let input = BindInput {
            any_module_loads_again: true,
            ..*input
        };
        let graph = bind_whole_program(&input);
        for name in ["user.ts", "dep.ts"] {
            assert!(graph.has_instances(file_named(&input, name)), "{name}");
        }
    });
}

#[test]
fn nothing_is_reloadable_where_no_module_is_mocked() {
    let files = [
        ("a.test.ts", "import './user.ts';"),
        ("user.ts", "export const who = 1;"),
    ];
    assert!(reloadable_files(&files, 1).is_empty());
}

#[test]
fn what_threw_under_one_test_file_runs_again_for_the_next() {
    let asks = "import { test } from 'bun:test';\nconst gauge = require('./gauge.cjs');\ntest('reads', () => gauge.reading);";
    let files = [("a.test.ts", asks), ("b.test.ts", asks), GAUGE];
    assert_eq!(files_that_run_again(&files, 2, 0), ["gauge.cjs"]);
    assert!(files_that_run_again(&[("a.test.ts", asks), GAUGE], 1, 0).is_empty());
}

#[test]
fn what_lies_below_the_file_that_threw_runs_again_with_it() {
    let asks = "const outer = require('./outer.cjs');";
    let outer = (
        "outer.cjs",
        "const gauge = require('./gauge.cjs');\nexports.reading = gauge.reading;",
    );
    let files = [("a.test.ts", asks), ("b.test.ts", asks), outer, GAUGE];
    assert_eq!(
        files_that_run_again(&files, 2, 0),
        ["outer.cjs", "gauge.cjs"]
    );
}

#[test]
fn what_one_test_file_alone_asks_for_is_told_apart_wherever_the_test_file_stands() {
    let own = ("own.cjs", "exports.name = 1;");
    let shared = "const gauge = require('./gauge.cjs');";
    let with_own = "const own = require('./own.cjs');\nconst gauge = require('./gauge.cjs');";
    let first_has_it = [("a.test.ts", with_own), ("b.test.ts", shared), own, GAUGE];
    assert_eq!(files_that_run_again(&first_has_it, 2, 0), ["gauge.cjs"]);
    let second_has_it = [("a.test.ts", shared), ("b.test.ts", with_own), own, GAUGE];
    assert_eq!(files_that_run_again(&second_has_it, 2, 0), ["gauge.cjs"]);
    let nothing = "const one = 1;";
    let third_has_it = [
        ("a.test.ts", nothing),
        ("b.test.ts", nothing),
        ("c.test.ts", with_own),
        own,
        GAUGE,
    ];
    assert!(files_that_run_again(&third_has_it, 3, 0).is_empty());
    let both_have_it = [("a.test.ts", with_own), ("b.test.ts", with_own), own, GAUGE];
    assert_eq!(
        files_that_run_again(&both_have_it, 2, 0),
        ["own.cjs", "gauge.cjs"]
    );
}

#[test]
fn a_test_function_of_a_later_file_asks_for_what_threw_under_an_earlier_one() {
    let at_the_top = "const gauge = require('./gauge.cjs');";
    let in_a_test =
        "import { test } from 'bun:test';\ntest('reads', () => require('./gauge.cjs').reading);";
    let files = [("a.test.ts", at_the_top), ("b.test.ts", in_a_test), GAUGE];
    assert_eq!(files_that_run_again(&files, 2, 0), ["gauge.cjs"]);
}

#[test]
fn a_test_file_does_not_run_again_for_being_started() {
    let asks = "const gauge = require('./gauge.cjs');";
    let files = [("a.test.cjs", asks), ("b.test.cjs", asks), GAUGE];
    assert_eq!(files_that_run_again(&files, 2, 0), ["gauge.cjs"]);
}

#[test]
fn what_a_preload_hands_out_is_callable_from_the_first_statement_of_a_test_file() {
    let test_file = "console.log(globalThis.attempt());\nconst gauge = require('./gauge.cjs');";
    let setup = "globalThis.attempt = () => {\n  try { return require('./gauge.cjs').reading; } catch { return 0; }\n};";
    let files = [("a.test.ts", test_file), ("setup.ts", setup), GAUGE];
    assert_eq!(files_that_run_again(&files, 1, 1), ["gauge.cjs"]);
}

#[test]
fn a_hoisted_statement_runs_in_front_of_the_imports_that_are_written_above_it() {
    let panel = (
        "panel.cjs",
        "globalThis.probe();\nconst gauge = require('./gauge.cjs');",
    );
    let probe = "vi.hoisted(() => {\n  globalThis.probe = () => {\n    try { require('./gauge.cjs'); } catch {}\n  };\n});";
    let head = "import { vi } from 'bun:test';";
    let below = format!("{head}\nimport './panel.cjs';\n{probe}");
    let above = format!("{head}\n{probe}\nimport './panel.cjs';");
    for test_file in [&below, &above] {
        let files = [("a.test.ts", &test_file[..]), panel, GAUGE];
        assert_eq!(
            files_that_run_again(&files, 1, 0),
            ["gauge.cjs"],
            "{test_file}"
        );
    }
    let in_place = format!(
        "import './panel.cjs';\n{}",
        probe.replace("vi.hoisted", "(run => run())")
    );
    let files = [("a.test.ts", &in_place[..]), panel, GAUGE];
    assert!(files_that_run_again(&files, 1, 0).is_empty());
}

#[test]
fn path_through_barrels() {
    let files = [
        (
            "a.test.ts",
            "import { vi } from 'bun:test';\nimport { value } from './outer.ts';\nvi.doMock('./leaf.ts', () => ({}));\nvalue;",
        ),
        ("outer.ts", "export * from './inner.ts';"),
        ("inner.ts", "export { leaf as value } from './leaf.ts';"),
        ("leaf.ts", "export const leaf = 1;"),
    ];
    with_graph_of_test_files(&files, 1, 0, |graph, input| {
        let file = |name| file_named(input, name);
        let (outer, inner, leaf) = (file("outer.ts"), file("inner.ts"), file("leaf.ts"));
        let value = input.files.atoms.intern(b"value");
        let path = graph.find_path_to_declaration(outer, value, leaf);
        assert_eq!(path, Some(vec![outer, inner, leaf]));
        let path = graph.find_path_to_holder(outer, value, inner);
        assert_eq!(path, Some(vec![outer, inner]));
        assert_eq!(graph.find_path_to_declaration(inner, value, outer), None);
        let layout = graph.instance_layout(outer).expect("it may load again");
        assert_eq!(layout.links(), [inner]);
        let files = |&path| graph.files_of_path(path);
        let reexports: Vec<_> = layout.reexports().iter().map(files).collect();
        assert_eq!(reexports, [vec![inner, leaf]]);
        let after_scope = layout.field_of_scope() + 1;
        let field_of = |path: &[_]| graph.field_of_path(outer, graph.intern_path(path)?);
        assert_eq!(field_of(&[inner, leaf]), Some(after_scope));
        assert_eq!(field_of(&[inner]), layout.field_of_link(inner));
    });
}

#[test]
fn path_leaves_star_cycle() {
    let files = [
        (
            "a.test.ts",
            "import { vi } from 'bun:test';\nimport { leaf } from './outer.ts';\nvi.doMock('./leaf.ts', () => ({}));\nleaf;",
        ),
        (
            "outer.ts",
            "export * from './inner.ts';\nexport * from './leaf.ts';",
        ),
        (
            "inner.ts",
            "export * from './outer.ts';\nexport const own = 1;",
        ),
        ("leaf.ts", "export const leaf = 1;"),
    ];
    with_graph_of_test_files(&files, 1, 0, |graph, input| {
        let file = |name| file_named(input, name);
        let (outer, inner, leaf) = (file("outer.ts"), file("inner.ts"), file("leaf.ts"));
        let name = input.files.atoms.intern(b"leaf");
        let path = graph.find_path_to_declaration(outer, name, leaf);
        assert_eq!(path, Some(vec![outer, leaf]));
        let path = graph.find_path_to_declaration(inner, name, leaf);
        assert_eq!(path, Some(vec![inner, outer, leaf]));
    });
}

#[test]
fn reloadable_files_of_one_realm() {
    let files = [
        (
            "calls.test.ts",
            "import { mock } from 'bun:test';\nmock.module('./dep.ts', () => ({}));\nawait import('./user.ts');",
        ),
        (
            "mocks.test.ts",
            "import { mock } from 'bun:test';\nimport './other.ts';\nmock.module('./leaf.ts', () => ({}));",
        ),
        (
            "imports.test.ts",
            "import './user.ts';\nimport './other.ts';",
        ),
        ("user.ts", "import './dep.ts';"),
        ("dep.ts", "export const dep = 1;"),
        ("other.ts", "import './leaf.ts';"),
        ("leaf.ts", "export const leaf = 1;"),
    ];
    let reloadable = |graph: &ModuleGraph, input: &BindInput<'_, '_>| -> Vec<&str> {
        let names = files.iter().map(|&(name, _)| name);
        let is_reloadable = |name: &&str| graph.is_reloadable(file_named(input, name));
        names.filter(is_reloadable).collect()
    };
    with_bind_input_of_test_files(&files, 3, 0, |input| {
        let graph = bind_whole_program(input);
        assert_eq!(reloadable(&graph, input).len(), 6);
        let input = BindInput {
            runs_in_several_realms: true,
            ..*input
        };
        let graph = bind_whole_program(&input);
        assert_eq!(
            reloadable(&graph, &input),
            ["imports.test.ts", "user.ts", "dep.ts"]
        );
        let input = BindInput {
            entry_points_run_again: true,
            ..input
        };
        let graph = bind_whole_program(&input);
        assert_eq!(reloadable(&graph, &input).len(), 6);
    });
}

#[test]
fn reloadable_files_of_preload() {
    let files = [
        ("a.test.ts", "import './user.ts';"),
        (
            "preload.ts",
            "import { mock } from 'bun:test';\nimport './user.ts';\nmock.module('./dep.ts', () => ({}));",
        ),
        ("user.ts", "import './dep.ts';"),
        ("dep.ts", "export const dep = 1;"),
    ];
    with_bind_input_of_test_files(&files, 1, 1, |input| {
        let input = BindInput {
            runs_in_several_realms: true,
            ..*input
        };
        let graph = bind_whole_program(&input);
        for (name, _) in files {
            assert!(graph.is_reloadable(file_named(&input, name)), "{name}");
        }
    });
}
