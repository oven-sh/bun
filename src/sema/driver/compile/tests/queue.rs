use super::support::{TestProgram, check, with_program};
use crate::Report;
use crate::compile::queue::{LOWERING_ROUNDS, ROLE_ROUNDS, run_queue};
use crate::compile::{CompileRequest, FileWork, Questions};
use bun_sema::check::aot::{BuiltinTypeSymbols, GaveUp, NamedValue, NamedValues, QueryInputs};
use bun_sema::check::{Checker, Precedence, Requested};
use bun_sema::hir::{ExprId, FnId};
use bun_sema::program::{FileId, FileRole, Files, ReadingTask};
use bun_sema::util::{FxHashMap, SharedSort};
use bun_threading::{Condvar, Guarded};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::{Duration, Instant};

#[derive(Copy, Clone)]
struct PassOptions {
    frees_trees: bool,
    first_round: u32,
}

const LOWERING_PASS: PassOptions = PassOptions {
    frees_trees: false,
    first_round: LOWERING_ROUNDS,
};

const ROLE_PASS: PassOptions = PassOptions {
    frees_trees: false,
    first_round: ROLE_ROUNDS,
};

fn run_pass_over<'s>(
    program: &TestProgram<'_, 's>,
    to_check: Vec<FileId>,
    options: PassOptions,
    requested: &(dyn Fn(FileId) -> Requested + Sync),
    after_file: &(dyn Fn(&mut Checker<'_, 's>, FileId) + Sync),
) -> Report {
    run_queue(
        program.loaded,
        program.host,
        program.request,
        to_check,
        &FileWork {
            requested,
            questions: Some(Questions {
                after_file: &|checker, file, _| after_file(checker, file),
                note_cycles_entered: None,
            }),
            after_commit: &|_| {},
            frees_tree: &|_| options.frees_trees,
            is_last_pass: &|| false,
            cycles_entered_before: &Default::default,
            first_round: options.first_round,
            left_out_bodies: None,
        },
    )
}

fn run_pass<'s>(
    program: &TestProgram<'_, 's>,
    options: PassOptions,
    requested: &(dyn Fn(FileId) -> Requested + Sync),
    after_file: &(dyn Fn(&mut Checker<'_, 's>, FileId) + Sync),
) -> Report {
    let files = program.files();
    let mut to_check: Vec<FileId> = (0..files.modules.len() as u32).map(FileId).collect();
    to_check.shared_sort_by_key(|&file| files.rank_of_file(file));
    run_pass_over(program, to_check, options, requested, after_file)
}

fn check_all_files<'s>(
    program: &TestProgram<'_, 's>,
    options: PassOptions,
    after_file: &(dyn Fn(&mut Checker<'_, 's>, FileId) + Sync),
) -> Report {
    run_pass(program, options, &|_| Requested::All, after_file)
}

fn count_reported(report: &Report, file: FileId, code: u32) -> usize {
    let in_file = report.diagnostics.iter().filter(|it| it.file == Some(file));
    in_file.filter(|it| it.code == code).count()
}

fn codes_reported(report: &Report, file: FileId) -> Vec<u32> {
    let in_file = report.diagnostics.iter().filter(|it| it.file == Some(file));
    in_file.map(|it| it.code).collect()
}

fn import_chain(count: usize) -> Vec<(String, String)> {
    let text_of = |index: usize| match index.checked_sub(1) {
        None => "export const value0 = 0;".to_owned(),
        Some(before) => format!(
            "import {{ value{before} }} from \"./file{before}\";\n\
             export const value{index} = value{before} + 1;"
        ),
    };
    (0..count)
        .map(|index| (format!("file{index}.ts"), text_of(index)))
        .collect()
}

#[test]
fn each_file_is_visited() {
    let chain = import_chain(40);
    let files = chain.iter().map(|(path, text)| (&path[..], &text[..]));
    let files: Vec<(&str, &str)> = files.collect();
    with_program(&files, &["./file39.ts"], 4, |program| {
        let modules = program.files().modules.iter();
        let calls: Vec<AtomicUsize> = modules.map(|_| AtomicUsize::new(0)).collect();
        assert_eq!(calls.len(), chain.len() + 1);
        let report = check_all_files(program, LOWERING_PASS, &|_, file| {
            calls[file.idx()].fetch_add(1, Ordering::Relaxed);
        });
        assert!(calls.iter().all(|count| count.load(Ordering::Relaxed) != 0));
        assert_eq!(report.rounds[0].files, calls.len());
        assert!(report.diagnostics.is_empty());
        assert!(report.incomplete.is_empty());
    });
}

struct EndsWatch<'a, 's>(&'a Files<'s>);

impl Drop for EndsWatch<'_, '_> {
    fn drop(&mut self) {
        self.0.watch_no_more();
    }
}

fn let_trees_go_behind<'a, 's>(files: &'a Files<'s>, listed: &[FileId]) -> EndsWatch<'a, 's> {
    files.let_trees_go_behind(listed);
    EndsWatch(files)
}

fn check_and_let_trees_go(
    program: &TestProgram<'_, '_>,
    to_check: Vec<FileId>,
    pass: PassOptions,
) -> Report {
    let options = PassOptions {
        frees_trees: true,
        ..pass
    };
    run_pass_over(program, to_check, options, &|_| Requested::All, &|_, _| {})
}

const LONGEST_WAIT: Duration = Duration::from_secs(60);

fn wait_until_tree_is_gone(files: &Files<'_>, file: FileId) -> Option<()> {
    let began = Instant::now();
    while !files.is_tree_gone(file) {
        if files.is_tree_kept(file) {
            return None;
        }
        assert!(began.elapsed() < LONGEST_WAIT, "the trees of {file:?} stay");
        drop(ReadingTask::begin());
        std::thread::sleep(Duration::from_millis(1));
    }
    Some(())
}

fn ask_until_answered<T>(ask: fn() -> Option<T>) -> T {
    const MOST_ATTEMPTS: usize = 100;
    let answer = (0..MOST_ATTEMPTS).find_map(|_| ask());
    answer.expect("the trees stay for good every time")
}

fn is_tree_of_last_file_gone(is_last_pass: bool) -> bool {
    let files = [
        ("main.ts", "import \"./last.ts\";\nimport \"./short.ts\";\n"),
        ("last.ts", "export const two = 1 + 1;\n"),
        ("short.ts", "export const one = 1;\n"),
    ];
    with_program(&files, &["./main.ts"], 4, |program| {
        let last = program.file("last.ts");
        let committed = Guarded::new(0usize);
        let has_committed = Condvar::new();
        let all = program.files().modules.len();
        let mut to_check: Vec<FileId> = (0..all as u32).map(FileId).collect();
        to_check.shared_sort_by_key(|&file| program.files().rank_of_file(file));
        let _watch = let_trees_go_behind(program.files(), &to_check);
        run_queue(
            program.loaded,
            program.host,
            program.request,
            to_check,
            &FileWork {
                requested: &|_| Requested::All,
                questions: Some(Questions {
                    after_file: &|_, file, _| {
                        let mut committed = committed.lock();
                        while file == last && *committed + 1 < all {
                            has_committed.wait_guarded(&mut committed);
                        }
                    },
                    note_cycles_entered: None,
                }),
                after_commit: &|_| {
                    *committed.lock() += 1;
                    has_committed.notify_all();
                },
                frees_tree: &|_| true,
                is_last_pass: &|| is_last_pass,
                cycles_entered_before: &Default::default,
                first_round: LOWERING_ROUNDS,
                left_out_bodies: None,
            },
        );
        program.files().is_tree_gone(last)
    })
}

#[test]
fn the_tree_of_the_last_file_of_the_last_pass_stays() {
    assert!(!is_tree_of_last_file_gone(true));
}

fn codes_reported_for_an_import_without_types() -> Option<Vec<u32>> {
    let files = [
        (
            "main.ts",
            "import \"./a.ts\";\nimport \"./far.ts\";\nimport \"./late.ts\";\n",
        ),
        ("a.ts", "export const first = [1].join();\n"),
        ("far.ts", "export const far = [1, 2, 3].join();\n"),
        (
            "late.ts",
            "import { x } from \"untyped\";\nexport const text: string = String(x);\n",
        ),
        (
            "node_modules/untyped/package.json",
            "{ \"name\": \"untyped\", \"version\": \"1.0.0\", \"main\": \"index.js\" }",
        ),
        ("node_modules/untyped/index.js", "exports.x = 1;\n"),
    ];
    with_program(&files, &["./main.ts"], 1, |program| {
        let [far, late] = ["far.ts", "late.ts"].map(|path| program.file(path));
        let files = program.files();
        let _watch = let_trees_go_behind(files, &[far, late]);
        {
            let _task = ReadingTask::begin();
            files.note_commit(far);
        }
        wait_until_tree_is_gone(files, far)?;
        let report = check_and_let_trees_go(program, vec![late], LOWERING_PASS);
        Some(codes_reported(&report, late))
    })
}

#[test]
fn an_import_of_a_package_without_types_reads_no_tree_that_is_gone() {
    let codes = ask_until_answered(codes_reported_for_an_import_without_types);
    assert!(codes.contains(&7016), "{codes:?}");
}

fn check_file_that_reaches_a_tree_through_types() -> Option<()> {
    let files = [
        (
            "main.ts",
            "import \"./a\";\nimport \"./mid\";\nimport \"./near\";\n\
             import \"./late\";\nimport \"./rest\";\n",
        ),
        ("a.ts", "export const first = [1].join();\n"),
        (
            "far.ts",
            "export interface Far { far: number }\nexport const far: Far = { far: 1 };\n",
        ),
        (
            "mid.ts",
            "import { far } from \"./far\";\nexport const mid = far;\n",
        ),
        ("near.ts", "export const near = [1, 2, 3];\n"),
        (
            "late.ts",
            "import { mid } from \"./mid\";\nexport const late: number = mid.far;\n",
        ),
        ("rest.ts", "export const rest = [4];\n"),
    ];
    with_program(&files, &["./main.ts"], 1, |program| {
        let [far, mid, near, late, rest] =
            ["far.ts", "mid.ts", "near.ts", "late.ts", "rest.ts"].map(|path| program.file(path));
        let files = program.files();
        let before_late = vec![far, mid, near];
        let rank = |file: &FileId| files.rank_of_file(*file);
        assert!(before_late.is_sorted_by_key(rank));
        let _watch = let_trees_go_behind(files, &[far, mid, near, late, rest]);
        check_and_let_trees_go(program, before_late, ROLE_PASS);
        wait_until_tree_is_gone(files, near)?;
        assert!(!files.is_tree_gone(far));
        let report = check_and_let_trees_go(program, vec![late], LOWERING_PASS);
        let codes = codes_reported(&report, late);
        assert!(codes.is_empty(), "{codes:?}");
        wait_until_tree_is_gone(files, far)
    })
}

#[test]
fn a_tree_reached_through_the_types_of_another_file_stays_until_its_reader_is_committed() {
    ask_until_answered(check_file_that_reaches_a_tree_through_types);
}

#[test]
fn a_search_of_every_module_that_cannot_end_stops_at_once() {
    const MODULES: usize = 30;
    let names: Vec<String> = (0..MODULES).map(|index| format!("m{index}")).collect();
    let imports = ["asks", "asks-too"].into_iter();
    let imports: Vec<String> = imports
        .chain(names.iter().map(|it| &it[..]))
        .map(|name| format!("import \"./{name}\";\n"))
        .chain(["import \"./ring.cjs\";\n".to_owned()])
        .collect();
    let exports_base = |name: &str| format!("export {{ base as {name} }} from \"./base\";\n");
    let mut sources = vec![
        ("main.ts".to_owned(), imports.concat()),
        ("base.ts".to_owned(), "export const base = 1;\n".to_owned()),
        ("asks.ts".to_owned(), exports_base("asks")),
        ("asks-too.ts".to_owned(), exports_base("too")),
        (
            "ring.cjs".to_owned(),
            "exports.name = 1;\nmodule.exports = exports.default;\n".to_owned(),
        ),
    ];
    sources.extend(
        names
            .iter()
            .map(|name| (format!("{name}.ts"), exports_base(name))),
    );
    let files: Vec<(&str, &str)> = sources.iter().map(|it| (&it.0[..], &it.1[..])).collect();
    with_program(&files, &["./main.ts"], 2, |program| {
        let asking = ["asks.ts", "asks-too.ts"].map(|path| program.file(path));
        let searches = Guarded::new(Vec::new());
        check_all_files(program, LOWERING_PASS, &|checker, file| {
            if !asking.contains(&file) {
                return;
            }
            let mut searches = searches.lock();
            if searches.len() < asking.len() {
                checker.set_precedence(Precedence::Behind);
            }
            let searched = checker.search_exports_of_every_module();
            searches.push((searched, checker.was_discarded()));
        });
        let searches: Vec<(usize, bool)> = searches.lock().clone();
        let [(first, true), rest @ .., (_, false)] = &searches[..] else {
            panic!("{searches:?}");
        };
        assert!(*first > MODULES, "{searches:?}");
        let discarded: Vec<usize> = (searches.iter().zip(&searches[1..]))
            .filter(|(_, next)| next.1)
            .map(|(before, next)| next.0 - before.0)
            .collect();
        assert!(!rest.is_empty() && !discarded.is_empty(), "{searches:?}");
        assert!(
            discarded.iter().all(|&searched| searched == 1),
            "{searches:?}"
        );
    });
}

const TYPE_THAT_ITS_READER_DOES_NOT_IMPORT: [(&str, &str); 3] = [
    ("hidden.ts", "export interface Hidden { h: number }\n"),
    ("again.ts", "export type { Hidden } from \"./hidden\";\n"),
    (
        "maker.ts",
        "import type { Hidden } from \"./hidden\";\n\
         export function make(): Hidden { return { h: 1 }; }\n",
    ),
];

const MESSAGE_ABOUT_THAT_TYPE: &str = "import { make } from \"./maker\";\n\
     function take(count: number) { return count; }\ntake({ a: make() });\n";

#[test]
fn a_message_of_a_build_searches_no_module() {
    let main = format!("import \"./other\";\n{MESSAGE_ABOUT_THAT_TYPE}");
    let mut files = TYPE_THAT_ITS_READER_DOES_NOT_IMPORT.to_vec();
    files.push(("other.ts", "import \"./again\";\nexport {};\n"));
    files.push(("main.ts", &main[..]));
    with_program(&files, &["./main.ts"], 1, |program| {
        let searched = AtomicUsize::new(0);
        let report = check_all_files(program, LOWERING_PASS, &|checker, _| {
            searched.store(checker.modules_searched_for_exports(), Ordering::Relaxed);
        });
        assert_eq!(searched.load(Ordering::Relaxed), 0);
        assert_eq!(codes_reported(&report, program.file("main.ts")), [2345]);
    });
}

fn codes_reported_about_a_type_that_a_gone_module_exports_again() -> Option<Vec<u32>> {
    let mut files = TYPE_THAT_ITS_READER_DOES_NOT_IMPORT.to_vec();
    files.extend([
        (
            "main.ts",
            "import \"./a\";\nimport \"./again\";\nimport \"./late\";\n",
        ),
        ("a.ts", "export const first = [1].join();\n"),
        ("late.ts", MESSAGE_ABOUT_THAT_TYPE),
    ]);
    with_program(&files, &["./main.ts"], 1, |program| {
        let [again, late] = ["again.ts", "late.ts"].map(|path| program.file(path));
        let files = program.files();
        let _watch = let_trees_go_behind(files, &[again, late]);
        {
            let _task = ReadingTask::begin();
            files.note_commit(again);
        }
        wait_until_tree_is_gone(files, again)?;
        let report = check_and_let_trees_go(program, vec![late], LOWERING_PASS);
        Some(codes_reported(&report, late))
    })
}

#[test]
fn a_message_about_a_type_that_its_file_does_not_import_reads_no_tree_that_is_gone() {
    let codes = ask_until_answered(codes_reported_about_a_type_that_a_gone_module_exports_again);
    assert_eq!(codes, [2345]);
}

fn codes_reported_by_a_renewed_checker() -> Option<Vec<u32>> {
    let files = [
        (
            "main.ts",
            "/// <reference path=\"./bun.d.ts\" />\n\
             import \"./a\";\nimport \"./far\";\nimport \"./late\";\n",
        ),
        (
            "bun.d.ts",
            "declare module \"bun\" { type int32 = number; }\n",
        ),
        ("a.ts", "export const first = [1].join();\n"),
        ("far.ts", "export const far = [1, 2, 3].join();\n"),
        // A contextual signature asks for `ProgramSymbols`.
        (
            "late.ts",
            "export const f: (a: number) => void = a => { const s: string = a; };\n",
        ),
    ];
    with_program(&files, &["./main.ts"], 1, |program| {
        let [far, late] = ["far.ts", "late.ts"].map(|path| program.file(path));
        let files = program.files();
        let _watch = let_trees_go_behind(files, &[far, late]);
        // SAFETY: no task has begun.
        unsafe { (program.loaded).renew_checker(&|count, each| (0..count).for_each(each)) };
        {
            let _task = ReadingTask::begin();
            files.note_commit(far);
        }
        wait_until_tree_is_gone(files, far)?;
        let report = check_and_let_trees_go(program, vec![late], LOWERING_PASS);
        Some(codes_reported(&report, late))
    })
}

#[test]
fn a_renewed_checker_reads_no_tree_that_is_gone() {
    let codes = ask_until_answered(codes_reported_by_a_renewed_checker);
    assert_eq!(codes, [2322]);
}

#[test]
fn last_call_counts() {
    let files = [
        (
            "a.ts",
            r#"import type { B } from "./b";
            export interface A<T> { b: B<T>; f(x: T): void }"#,
        ),
        (
            "b.ts",
            r#"import type { A } from "./a";
            export interface B<T> { a: A<T>; g(): T }"#,
        ),
        (
            "assigns-a.ts",
            r#"import type { A } from "./a";
            declare const source: A<string>;
            export const target: A<unknown> = source;"#,
        ),
        (
            "assigns-b.ts",
            r#"import type { B } from "./b";
            declare const source: B<string>;
            export const target: B<unknown> = source;"#,
        ),
    ];
    with_program(
        &files,
        &["./assigns-a.ts", "./assigns-b.ts"],
        4,
        |program| {
            let modules = program.files().modules.iter();
            let calls: Vec<AtomicUsize> = modules.map(|_| AtomicUsize::new(0)).collect();
            let build = check(program, &|_, file| {
                calls[file.idx()].fetch_add(1, Ordering::Relaxed) + 1
            });
            let mut expected = ["assigns-a.ts", "assigns-b.ts"].map(|path| {
                let file = program.file(path);
                (file, calls[file.idx()].load(Ordering::Relaxed))
            });
            expected.shared_sort_unstable();
            assert!(expected.iter().all(|&(_, count)| count != 0));
            assert_eq!(build.program.lowered, expected);
        },
    );
}

#[test]
fn requested_diagnostics_are_per_file() {
    let type_error = "export const wrong: string = 1;\n";
    let files = [
        ("main.ts", "import \"./all.ts\";\nimport \"./types.ts\";\n"),
        ("all.ts", type_error),
        ("types.ts", type_error),
    ];
    with_program(&files, &["./main.ts"], 1, |program| {
        let (all, types) = (program.file("all.ts"), program.file("types.ts"));
        let requested = |file: FileId| match file == types {
            true => Requested::Types,
            false => Requested::All,
        };
        let report = run_pass(program, LOWERING_PASS, &requested, &|_, _| {});
        assert_eq!(count_reported(&report, all, 2322), 1);
        assert_eq!(count_reported(&report, types, 2322), 0);
    });
}

fn overflow_stack(checker: &mut Checker<'_, '_>, file: FileId) {
    checker.set_stack_limit(0);
    checker.set_requested(Requested::All);
    checker.check_file(file);
    checker.begin_stack_budget();
}

#[test]
fn stack_overflow_in_after_file_is_not_incomplete() {
    let (open, close) = ("(".repeat(50), ")".repeat(50));
    let deep_text = format!("export const deep = {open}1{close};");
    let next_text = format!(
        "import {{ deep }} from \"./deep\";\n\
         export const next = {open}deep{close};"
    );
    let files = [("deep.ts", &deep_text[..]), ("next.ts", &next_text[..])];
    with_program(&files, &["./next.ts"], 1, |program| {
        let (deep, next) = (program.file("deep.ts"), program.file("next.ts"));
        let rank_of = |file: FileId| program.files().rank_of_file(file);
        assert!(rank_of(deep) < rank_of(next));
        let overflows = AtomicUsize::new(0);
        let report = check_all_files(program, LOWERING_PASS, &|checker, file| {
            if file == deep || file == next {
                overflow_stack(checker, file);
                let has_overflowed = checker.take_ran_out_of_stack();
                overflows.fetch_add(usize::from(has_overflowed), Ordering::Relaxed);
                overflow_stack(checker, file);
            }
        });
        let last_round = report.rounds.last().expect("the queue has run");
        assert_eq!(report.rounds.len(), 2);
        assert_eq!((last_round.tasks, last_round.files), (1, 2));
        assert_eq!(overflows.load(Ordering::Relaxed), 4);
        assert!(report.incomplete.is_empty());
    });
}

fn is_tree_freed(frees_trees: bool) -> bool {
    let text = "export const a = 1;";
    with_program(&[("main.ts", text)], &["./main.ts"], 1, |program| {
        let (files, main) = (program.files(), program.file("main.ts"));
        assert!(files.module(main).is_leaf());
        assert!(!files.hir(main).stmts.is_empty());
        let options = PassOptions {
            frees_trees,
            ..LOWERING_PASS
        };
        check_all_files(program, options, &|_, _| {});
        assert_eq!(&*files.hir(main).text, text.as_bytes());
        files.hir(main).stmts.is_empty()
    })
}

#[test]
fn trees_stay_without_frees_trees() {
    assert!(!is_tree_freed(false));
    assert!(is_tree_freed(true));
}

#[test]
fn a_tree_stays_for_a_file_that_refers_to_it_beside_its_imports() {
    let sources = [
        ("main.ts", "import \"./other\";\nclass Main {}\n"),
        ("other.ts", "export const other = 1;\n"),
    ];
    with_program(&sources, &["./main.ts"], 1, |program| {
        let (files, main) = (program.files(), program.file("main.ts"));
        assert!(files.module(main).is_leaf());
        let other = program.file("other.ts");
        files.refer_to_files_beside_imports(FxHashMap::from_iter([(other, vec![main])]));
        assert!(!files.module(main).is_leaf());
        let options = PassOptions {
            frees_trees: true,
            ..LOWERING_PASS
        };
        check_all_files(program, options, &|_, _| {});
        assert!(!files.hir(main).stmts.is_empty());
    });
}

#[test]
fn aliases_of_an_export_table_are_listed_once() {
    const NAMESPACES: usize = 6;
    const ERRORS: usize = 5;
    let lines = |count: usize, line: &dyn Fn(usize) -> String| -> String {
        (0..count).map(line).collect::<Vec<String>>().join("\n")
    };
    let mut sources = vec![
        (
            "hidden.ts".to_owned(),
            lines(ERRORS, &|i| {
                format!("export interface H{i} {{ h{i}: number }}")
            }),
        ),
        (
            "makers.ts".to_owned(),
            format!(
                "import type * as hidden from \"./hidden\";\n{}",
                lines(ERRORS, &|i| format!(
                    "export function make{i}(): hidden.H{i} {{ return {{ h{i}: {i} }}; }}"
                ))
            ),
        ),
        (
            "main.ts".to_owned(),
            format!(
                "{}\nimport * as makers from \"./makers\";\nexport type Uses = [{}];\n{}\n",
                lines(NAMESPACES, &|k| format!(
                    "import * as X{k} from \"./n{k}\";"
                )),
                (0..NAMESPACES)
                    .map(|k| format!("X{k}.N{k}"))
                    .collect::<Vec<String>>()
                    .join(", "),
                lines(ERRORS, &|i| format!(
                    "export const c{i}: number = {{ a: makers.make{i}() }};"
                )),
            ),
        ),
    ];
    sources.extend((0..NAMESPACES).map(|k| {
        (
            format!("n{k}.ts"),
            format!("export interface N{k} {{ p: number }}\n"),
        )
    }));
    let files: Vec<(&str, &str)> = sources.iter().map(|it| (&it.0[..], &it.1[..])).collect();
    with_program(&files, &["./main.ts"], 1, |program| {
        let main = program.file("main.ts");
        let read = AtomicUsize::new(0);
        let report = check_all_files(program, LOWERING_PASS, &|checker, file| {
            if file == main {
                read.store(checker.tables_read_for_aliases(), Ordering::Relaxed);
            }
        });
        assert_eq!(count_reported(&report, main, 2322), ERRORS);
        let read = read.load(Ordering::Relaxed);
        assert!(
            (NAMESPACES..=NAMESPACES + 3).contains(&read),
            "{read} tables"
        );
    });
}

#[test]
fn task_numbers_differ_between_passes() {
    let files = [
        ("f.ts", "export function f() {\n  return 1;\n}\n"),
        (
            "main.ts",
            "import { f } from \"./f.ts\";\nexport const a: string = f();\n",
        ),
    ];
    for threads in [1, 4] {
        with_program(&files, &["./main.ts"], threads, |program| {
            let main = program.file("main.ts");
            let first = check_all_files(program, ROLE_PASS, &|_, _| {});
            let second = check_all_files(program, LOWERING_PASS, &|_, _| {});
            assert_eq!(count_reported(&first, main, 2322), 1, "{threads} threads");
            assert_eq!(count_reported(&second, main, 2322), 1, "{threads} threads");
            assert_eq!(first.diagnostics.len(), second.diagnostics.len());
        });
    }
}

struct NoNamedValues;

impl NamedValues for NoNamedValues {
    fn find_named_value(&self, _: FileId, _: ExprId) -> Option<NamedValue> {
        None
    }
}

/// A pass that checks the files for which `is_checked` returns true and asks for the type of every expression of each
/// file, as lowering does.
fn ask_for_every_type<'s>(
    program: &TestProgram<'_, 's>,
    is_checked: &(dyn Fn(FileId) -> bool + Sync),
) -> Report {
    let all = program.files();
    let roles = vec![FileRole::Checked; all.modules.len()];
    let inputs = QueryInputs {
        roles: &roles,
        checked_elsewhere: &[],
        builtin_types: &BuiltinTypeSymbols::compute(all, &[], Box::new(|| &[])),
        named_values: &NoNamedValues,
        alias_mentions: None,
        max_inference_nodes: 0,
        limits: Default::default(),
    };
    let requested = |file: FileId| match is_checked(file) {
        true => Requested::All,
        false => Requested::EarlyErrors,
    };
    run_pass(program, LOWERING_PASS, &requested, &|checker, file| {
        checker.with_queries(file, &inputs, |queries| {
            for index in 0..queries.hir().exprs.len() {
                let _ = queries.expression_type(ExprId(index as u32));
            }
        })
    })
}

#[test]
fn a_discarded_visit_answers_no_more_questions() {
    let files = [(
        "main.ts",
        "export function one() { return 1; }\nexport function two() { return [2]; }\nexport function three() { return two(); }\n",
    )];
    with_program(&files, &["./main.ts"], 2, |program| {
        let (all, main) = (program.files(), program.file("main.ts"));
        let roles = vec![FileRole::Checked; all.modules.len()];
        let inputs = QueryInputs {
            roles: &roles,
            checked_elsewhere: &[],
            builtin_types: &BuiltinTypeSymbols::compute(all, &[], Box::new(|| &[])),
            named_values: &NoNamedValues,
            alias_mentions: None,
            max_inference_nodes: 0,
            limits: Default::default(),
        };
        let visits = Guarded::new(Vec::new());
        run_pass(
            program,
            LOWERING_PASS,
            &|_| Requested::EarlyErrors,
            &|checker, file| {
                if file != main {
                    return;
                }
                let mut visits = visits.lock();
                let is_first = visits.is_empty();
                visits.push(checker.with_queries(file, &inputs, |queries| {
                    let mut answered = [false; 3];
                    for (function, answered) in (0..).map(FnId).zip(&mut answered) {
                        *answered = queries.return_type(function).is_ok();
                        if is_first && function == FnId(0) {
                            queries.discard();
                        }
                    }
                    answered
                }));
            },
        );
        let visits: Vec<[bool; 3]> = visits.lock().clone();
        assert_eq!(visits, [[true, false, false], [true, true, true]]);
    });
}

const MISSING_PROPERTY: (&str, u32) = ("o.missing", 2339);
const NOT_ITERABLE: (&str, u32) = ("[...o]", 2488);

/// `count` files, each of which exports the `level` of the file below it. The lowest has `wrong`, the error of which
/// is deferred to the end of a file's check. With `is_lowest_last` that file imports the others, so it is the last in
/// program order.
fn levels_above_a_deferred_error(
    count: usize,
    wrong: &str,
    is_lowest_last: bool,
) -> Vec<(String, String)> {
    let highest = count - 1;
    let others = match is_lowest_last {
        true => format!("import \"./level{highest}\";\n"),
        false => String::new(),
    };
    let lowest =
        format!("{others}declare const o: {{ x: number }};\nexport const level = {wrong};\n");
    let level = |index: usize| {
        let below = index - 1;
        format!(
            "import {{ level as below }} from \"./level{below}\";\nexport const level = below;\n"
        )
    };
    let above = (1..count).map(|index| (format!("level{index}.ts"), level(index)));
    // With no `Iterable` a spread of what is no array is not a deferred error.
    let iterable = "interface Iterable<T, TReturn = any, TNext = any> {}\n".to_owned();
    [
        ("iterable.d.ts".to_owned(), iterable),
        ("level0.ts".to_owned(), lowest),
    ]
    .into_iter()
    .chain(above)
    .collect()
}

fn queries_to_lower_levels(count: usize, wrong: &str, is_lowest_last: bool) -> usize {
    let levels = levels_above_a_deferred_error(count, wrong, is_lowest_last);
    let files: Vec<(&str, &str)> = levels.iter().map(|it| (&it.0[..], &it.1[..])).collect();
    let entry = match is_lowest_last {
        true => "./level0.ts".to_owned(),
        false => format!("./level{}.ts", count - 1),
    };
    with_program(&files, &[&entry[..]], 1, |program| {
        let files = program.files();
        let rank_of = |path: &str| files.rank_of_file(program.file(path));
        let is_last = rank_of("level0.ts") > rank_of("level1.ts");
        assert_eq!(is_last, is_lowest_last);
        let report = ask_for_every_type(program, &|_| false);
        assert!(report.diagnostics.is_empty());
        report.queries
    })
}

/// The error is in a file that no task checks, so nobody calls its callback. Each file above it asks about the one
/// below, and finds what the lowering of that file stored.
#[test]
fn a_deferred_error_that_nobody_reports_is_evaluated_once() {
    for (wrong, _) in [MISSING_PROPERTY, NOT_ITERABLE] {
        for is_lowest_last in [false, true] {
            let [few, many] =
                [20, 40].map(|count| queries_to_lower_levels(count, wrong, is_lowest_last));
            assert!(
                many * 2 < few * 5,
                "{wrong}, lowest last: {is_lowest_last}: {few} queries for 20 levels, {many} for 40"
            );
        }
    }
}

/// Returns what the check with little stack says about the stack, and the codes that the check of the whole program reports.
fn check_chain_with_small_stack(step: &str) -> (bool, Vec<u32>) {
    use std::fmt::Write;
    let length = 400;
    let mut chain = "import { run } from \"./run\";\n".to_owned();
    for index in 0..length {
        let call = step.replace("next", &format!("step{}", index + 1));
        writeln!(chain, "export function step{index}(x: number) {{ {call} }}").unwrap();
    }
    writeln!(
        chain,
        "export function step{length}(x: number) {{ return {{ end: x }}; }}\n\
         export const last: {{ end: string }} = step0(0);"
    )
    .unwrap();
    let run = "export declare function run<T, U>(x: T, get: (y: T) => U): U;";
    let files = [("run.ts", run), ("chain.ts", &chain[..])];
    with_program(&files, &["./chain.ts"], 1, |program| {
        let (run, chain) = (program.file("run.ts"), program.file("chain.ts"));
        let rank_of = |file: FileId| program.files().rank_of_file(file);
        assert!(rank_of(run) < rank_of(chain));
        let overflows = AtomicUsize::new(0);
        let report = check_all_files(program, LOWERING_PASS, &|checker, file| {
            if file == run {
                checker.set_stack_limit(1 << 20);
                checker.set_requested(Requested::All);
                checker.check_file(chain);
                let has_overflowed = checker.take_ran_out_of_stack();
                overflows.fetch_add(usize::from(has_overflowed), Ordering::Relaxed);
                checker.begin_stack_budget();
            }
        });
        let of_chain = report
            .diagnostics
            .iter()
            .filter(|it| it.file == Some(chain));
        let codes = of_chain.map(|it| it.code).collect();
        (overflows.load(Ordering::Relaxed) != 0, codes)
    })
}

#[test]
fn deep_call_chain_in_arguments_fits_small_stack() {
    for step in [
        "return run(x, (y) => next(y));",
        "return run(x, (y) => { const result = next(y); return result; });",
        "return run(x, () => run(x, (y) => next(y)));",
        "return run(next(x), (y) => y);",
    ] {
        let checked = check_chain_with_small_stack(step);
        assert_eq!(checked, (false, vec![2322]), "{step}");
    }
}

#[test]
fn unwinding_a_cycle_in_javascript_stores_no_unresolved_type() {
    use std::fmt::Write;
    for returned in ["next(x)", "{ value: next(x) }.value"] {
        let length = 400;
        let mut chain = String::new();
        for index in 0..length {
            let returned = returned.replace("next", &format!("step{}", index + 1));
            let previous = usize::saturating_sub(index, 1);
            writeln!(
                chain,
                "export function step{index}(x) {{ if (x) return step{previous}(x); return {returned}; }}"
            )
            .unwrap();
        }
        writeln!(chain, "export function step{length}(x) {{ return x; }}").unwrap();
        with_program(&[("chain.js", &chain[..])], &["./chain.js"], 1, |program| {
            let (all, chain) = (program.files(), program.file("chain.js"));
            let inputs = QueryInputs {
                roles: &[],
                checked_elsewhere: &[],
                builtin_types: &BuiltinTypeSymbols::compute(all, &[], Box::new(|| &[])),
                named_values: &NoNamedValues,
                alias_mentions: None,
                max_inference_nodes: 0,
                limits: Default::default(),
            };
            let unresolved = AtomicUsize::new(usize::MAX);
            let (limit, deepest) = (256 << 10, AtomicUsize::new(0));
            check(program, &|checker, file| {
                if file != chain {
                    return;
                }
                checker.set_stack_limit(limit);
                let count = checker.with_queries(file, &inputs, |queries| {
                    (0..queries.hir().exprs.len() as u32)
                        .map(|e| queries.expression_type(ExprId(e)))
                        .filter(|ty| matches!(ty, Err(GaveUp::Unresolved | GaveUp::OutOfStack)))
                        .count()
                });
                unresolved.store(count, Ordering::Relaxed);
                deepest.fetch_max(checker.deepest_stack(), Ordering::Relaxed);
                checker.begin_stack_budget();
            });
            assert!(
                deepest.into_inner() > limit / 4 * 3,
                "{returned}: nothing was unwound"
            );
            assert_eq!(unresolved.into_inner(), 0, "{returned}");
        });
    }
}

#[test]
fn deep_call_chain_in_loops_fits_small_stack() {
    for step in [
        "let result; for (;;) { if (result) return result; result = next(x); }",
        "let result; while (!result) { result = run(x, (y) => next(y)); } return result;",
    ] {
        let checked = check_chain_with_small_stack(step);
        assert_eq!(checked, (false, vec![2322]), "{step}");
    }
}

#[test]
fn variances_measured_around_a_type_that_asks_for_them_are_not_shared_before_the_commit() {
    let files = [
        (
            "main.ts",
            "import \"./ring\";\nimport \"./alias\";\nimport \"./member\";\nimport \"./assigned\";\n",
        ),
        (
            "ring.ts",
            "export type Is<X> = X extends Crate<number> ? { yes: 1 } : { no: 2 };\n\
             export interface Crate<T> { put: (x: T) => void; kind: Is<Crate<string>>; }\n",
        ),
        (
            "alias.ts",
            "import type { Is, Crate } from \"./ring\";\n\
             export const alias: { no: 2 } | null = null as unknown as Is<Crate<string>>;\n",
        ),
        (
            "member.ts",
            "import type { Crate } from \"./ring\";\n\
             export const member: { yes: 1 } = null! as Crate<string>[\"kind\"];\n",
        ),
        (
            "assigned.ts",
            "import type { Crate } from \"./ring\";\n\
             export function assigned(wide: Crate<string | number>): Crate<string> { return wide; }\n",
        ),
    ];
    with_program(&files, &["./main.ts"], 4, |program| {
        let ring = program.file("ring.ts");
        let readers =
            ["alias.ts", "member.ts", "assigned.ts"].map(|path| (path, program.file(path)));
        let found = Guarded::new(Vec::new());
        let mut to_check: Vec<FileId> = (0..program.files().modules.len() as u32)
            .map(FileId)
            .collect();
        to_check.shared_sort_by_key(|&file| program.files().rank_of_file(file));
        let report = run_queue(
            program.loaded,
            program.host,
            program.request,
            to_check,
            &FileWork {
                requested: &|_| Requested::All,
                questions: Some(Questions {
                    after_file: &|_, file, parts| {
                        if file != ring {
                            return;
                        }
                        let check_reader = |checker: &mut Checker<'_, '_>, part: usize| {
                            let (path, reader) = readers[part];
                            checker.set_precedence(Precedence::Behind);
                            checker.set_requested(Requested::All);
                            drop(checker.check_file(reader));
                            found.lock().push((path, checker.was_discarded()));
                        };
                        parts.run(readers.len(), &check_reader, &mut || {});
                    },
                    note_cycles_entered: None,
                }),
                after_commit: &|_| {},
                frees_tree: &|_| false,
                is_last_pass: &|| false,
                cycles_entered_before: &Default::default,
                first_round: LOWERING_ROUNDS,
                left_out_bodies: None,
            },
        );
        let mut found: Vec<(&str, bool)> = found.lock().clone();
        found.shared_sort_unstable();
        let expected = ["alias.ts", "assigned.ts", "member.ts"].map(|path| (path, true));
        assert_eq!(found, expected);
        for (path, reader) in readers {
            assert_eq!(codes_reported(&report, reader), [0; 0], "{path}");
        }
        assert_eq!(codes_reported(&report, ring), [0; 0]);
    });
}

#[test]
fn measuring_cyclic_variances_returns_unused_ids() {
    let rings = [
        "export interface N0<T> { m0(x: N1<T>): N1<T>; m3: T }\n\
         export interface N1<T> { m1: (x: N0<() => T>) => void }\n",
        "export interface N0<T> { m0: <U extends T>(x: U) => N1<T[]>; m1: N2<T> }\n\
         export interface N1<T> { m0: N1<() => T>; m1: <U extends T>(x: U) => N2<T>; m2: (x: T) => void }\n\
         export interface N2<T> { m0: T[]; m1: N0<{ a: T }>; m2: <U extends T>(x: U) => N2<() => T> }\n",
        "export interface N0<T> { m0: (x: N1<T>) => N1<T>; m1: N2<T | string> }\n\
         export interface N1<T> { m0: N2<{ a: T; b(x: T): T }>; m1: T }\n\
         export interface N2<T> { m0: () => N0<[T, { a: T }]>; m1: N1<(x: T) => T> }\n",
        "export interface N0<T> { m0(x: N1<string>): N1<string>; m1(x: N1<T[]>): N1<T[]> }\n\
         export interface N1<T> { m0: N2<T>; m1(x: N2<N0<T>>): N2<N0<T>>; m2: (x: N2<T[]>) => void }\n\
         export interface N2<T> { readonly m0: T; readonly m1: N0<T>; m2: (x: N1<string>) => void; m3: (x: T) => void }\n",
        "export interface N0<T> { m0: N1<{ a: T }>; m1: (x: T) => void }\n\
         export interface N1<T> { m0: N0<{ b: () => T }>; m1: () => T }\n",
    ];
    let names: Vec<[String; 2]> = (0..rings.len())
        .map(|ring| [format!("ring{ring}.ts"), format!("uses{ring}.ts")])
        .collect();
    let uses: Vec<String> = (0..rings.len())
        .map(|ring| {
            format!(
                "import type {{ N0 }} from \"./ring{ring}\";\n\
                 export const v: N0<{{ a: string }}> = null! as N0<{{ a: \"x\"; b: number }}>;\n"
            )
        })
        .collect();
    let imports: String = (0..rings.len())
        .map(|ring| format!("import \"./uses{ring}\";\n"))
        .collect();
    let main = format!("import \"./first\";\n{imports}");
    let mut files = vec![
        ("main.ts", &main[..]),
        ("first.ts", "export const first = 1;\n"),
    ];
    for ((names, ring), uses) in names.iter().zip(rings).zip(&uses) {
        files.extend([(&names[0][..], ring), (&names[1][..], &uses[..])]);
    }
    with_program(&files, &["./main.ts"], 1, |program| {
        let first = program.file("first.ts");
        let readers: Vec<FileId> = names.iter().map(|it| program.file(&it[1])).collect();
        let visits = AtomicUsize::new(0);
        let mut to_check: Vec<FileId> = (0..program.files().modules.len() as u32)
            .map(FileId)
            .collect();
        to_check.shared_sort_by_key(|&file| program.files().rank_of_file(file));
        let report = run_queue(
            program.loaded,
            program.host,
            program.request,
            to_check,
            &FileWork {
                requested: &|_| Requested::All,
                questions: Some(Questions {
                    after_file: &|checker, file, parts| {
                        if file != first {
                            return;
                        }
                        let check_reader = |checker: &mut Checker<'_, '_>, part: usize| {
                            checker.set_precedence(Precedence::Behind);
                            checker.set_first_in_round(false);
                            checker.set_requested(Requested::All);
                            drop(checker.check_file(readers[part]));
                            visits.fetch_add(1, Ordering::Relaxed);
                        };
                        let types = &checker.p.types;
                        let before = types.count_unreturned_ids();
                        parts.run(readers.len(), &check_reader, &mut || {});
                        assert_eq!(types.count_unreturned_ids(), before);
                    },
                    note_cycles_entered: None,
                }),
                after_commit: &|_| {},
                frees_tree: &|_| false,
                is_last_pass: &|| false,
                cycles_entered_before: &Default::default,
                first_round: LOWERING_ROUNDS,
                left_out_bodies: None,
            },
        );
        assert_eq!(visits.into_inner(), readers.len());
        drop(report);
    });
}

fn check_file_at_limits(limited: &str, discards_first_visits: bool) -> (usize, [usize; 2]) {
    let letters = ('a'..='z').chain('A'..='Z');
    let letters: Vec<String> = letters.map(|it| format!("\"{it}\"")).collect();
    let types = format!(
        "type Letter = {};\n\
         type Triple = `${{Letter}}${{Letter}}${{Letter}}`;\n\
         type Triples<A extends string> = {{ [K in A]: `${{K}}${{Triple}}` }};\n",
        letters.join(" | ")
    );
    let limited = format!("import type {{ Count }} from \"./count\";\n{limited}\n");
    let files = [
        (
            "main.ts",
            "import \"./limited\";\nimport \"./types\";\nexport const last: string = 1;\n",
        ),
        ("limited.ts", &limited[..]),
        (
            "count.ts",
            "export type Count<N, A extends 0[] = []> = A[\"length\"] extends N ? A : Count<N, [...A, 0]>;\n",
        ),
        ("types.ts", &types[..]),
    ];
    with_program(&files, &["./main.ts"], 1, |program| {
        let request = CompileRequest {
            discards_first_visits,
            ..*program.request
        };
        let mut to_check: Vec<FileId> = (0..program.files().modules.len() as u32)
            .map(FileId)
            .collect();
        to_check.shared_sort_by_key(|&file| program.files().rank_of_file(file));
        let report = run_queue(
            program.loaded,
            program.host,
            &request,
            to_check,
            &FileWork {
                requested: &|_| Requested::All,
                questions: None,
                after_commit: &|_| {},
                frees_tree: &|_| false,
                is_last_pass: &|| false,
                cycles_entered_before: &Default::default,
                first_round: LOWERING_ROUNDS,
                left_out_bodies: None,
            },
        );
        let (limited, main) = (program.file("limited.ts"), program.file("main.ts"));
        assert_eq!(count_reported(&report, main, 2322), 1);
        let reported = [2589, 2590].map(|code| count_reported(&report, limited, code));
        (report.rounds.len(), reported)
    })
}

const COUNT: &str = "export const count: { k: number } = null! as Count<1001>;";
const TRIPLE: &str = "export function triple(): Triples<\"x\" | \"y\">[\"x\"] { return null!; }";

#[test]
fn a_limit_that_every_evaluation_reaches_does_not_wait_for_the_last_round() {
    assert_eq!(check_file_at_limits(COUNT, false), (1, [1, 0]));
    assert_eq!(check_file_at_limits(TRIPLE, false), (1, [0, 1]));
}

#[test]
fn a_limit_is_reported_again_after_its_visit_is_thrown_away() {
    let both = format!("{TRIPLE}\n{COUNT}");
    let (_, reported) = check_file_at_limits(&both, true);
    assert_eq!(reported, [1, 1]);
}
