use super::support::{check, with_look_for_type_errors};
use bun_sema::check::aot::{BuiltinTypeSymbols, NamedValue, NamedValues, QueryInputs};
use bun_sema::hir::{ExprId, ExprKind};
use bun_sema::program::{FileId, FileRole};
use std::fmt::Write;
use std::sync::Mutex;

struct NoNamedValues;

impl NamedValues for NoNamedValues {
    fn find_named_value(&self, _: FileId, _: ExprId) -> Option<NamedValue> {
        None
    }
}

const LEVELS: usize = 26;
const EXCESSIVELY_DEEP: u32 = 2589;

fn types() -> String {
    let mut text = String::new();
    for level in 0..LEVELS {
        let next = level + 1;
        writeln!(text, "interface Level{level} {{ next: Level{next}; }}").unwrap();
    }
    writeln!(text, "interface Level{LEVELS} {{ last: true; }}").unwrap();
    text.push_str(
        "type Tree<T, N> = T extends unknown ? N extends { next: infer M } ? Tree<[T, 0], M> | Tree<[T, 1], M> : never : never;
interface Leaf<T> { value: T; read(): T }
export declare function grow<T>(value: T): Tree<T, Level0> extends never ? Leaf<T> : never;
export declare const nothing: never;
",
    );
    text
}

fn calls(file: &str, grown: usize) -> String {
    let mut text = String::from("import { grow, nothing } from \"./types\";\n");
    for index in 0..grown {
        writeln!(text, "grow({{ {file}{index}: {index} }});").unwrap();
    }
    text.push_str("grow(nothing);\n");
    text
}

#[test]
fn the_statements_that_use_up_their_instantiations_cost_a_build_about_as_much_as_two() {
    let (types, first, second) = (types(), calls("first", 6), calls("second", 1));
    let files = [
        ("types.ts", &types[..]),
        ("first.ts", &first[..]),
        ("second.ts", &second[..]),
    ];
    with_look_for_type_errors(&files, &["./first.ts", "./second.ts"], |program| {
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
            max_inference_nodes: 4096,
            limits: Default::default(),
        };
        let computed = Mutex::new(0);
        let build = check(program, &|checker, file| {
            checker.with_queries(file, &inputs, |queries| {
                let calls: Vec<ExprId> = (queries.hir().exprs.iter().enumerate())
                    .filter(|(_, expression)| matches!(expression.kind, ExprKind::Call(_)))
                    .map(|(index, _)| ExprId(index as u32))
                    .collect();
                for call in calls {
                    queries.only_declaration_called(call);
                }
                *computed.lock().unwrap() = queries.instantiations_computed();
            });
        });
        // The first statement of each file computes about 3,460,000. All seven would be over 24,000,000.
        let computed = computed.into_inner().unwrap();
        assert!((7_000_000..12_000_000).contains(&computed), "{computed}");
        for name in ["first.ts", "second.ts"] {
            let reported = build.reported(program.file(name), EXCESSIVELY_DEEP);
            assert_eq!(reported.len(), 1, "{name}");
        }
    });
}
