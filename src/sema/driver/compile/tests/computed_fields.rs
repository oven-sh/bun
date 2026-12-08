use super::support::{check, with_program};
use bun_sema::check::aot::{
    BuiltinTypeSymbols, ClassRef, MemberName, NamedValue, NamedValues, Queries, QueryInputs,
};
use bun_sema::hir::{ClassId, ExprId};
use bun_sema::program::{FileId, FileRole};

struct NoNamedValues;

impl NamedValues for NoNamedValues {
    fn find_named_value(&self, _: FileId, _: ExprId) -> Option<NamedValue> {
        None
    }
}

fn ask_main<T: Send>(
    files: &[(&str, &str)],
    ask: impl Fn(&mut Queries<'_, '_, '_>, FileId) -> T + Sync,
) -> T {
    with_program(files, &["./main.ts"], 1, |program| {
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
        let main = program.file("main.ts");
        let build = check(program, &|checker, file| {
            (file == main)
                .then(|| checker.with_queries(file, &inputs, |queries| ask(queries, file)))
        });
        let mut answers = build.program.lowered.into_iter();
        answers.find_map(|file| file.1).unwrap()
    })
}

fn names_of_first_class(files: &[(&str, &str)]) -> Vec<&'static str> {
    ask_main(files, |queries, file| {
        let class = ClassId(0);
        let members = queries.class_shape(ClassRef { file, class }).members;
        let names = members.iter().map(|member| match member.name {
            MemberName::Symbol(_) => "symbol",
            MemberName::Private(_) => "private",
            MemberName::String(_) => "string",
        });
        names.collect::<Vec<_>>()
    })
}

#[test]
fn a_computed_field_is_listed_if_its_key_names_the_symbol() {
    let main = "import { away } from \"./away\";
import { foreign } from \"./declared\";
declare const own: unique symbol;
export declare const shown: unique symbol;
export declare const other: unique symbol;
export function make(handed: typeof other) {
    return class { [own] = 1; [shown] = 2; [away] = 3; [foreign] = 4; [handed] = 5; last = 6; };
}
";
    let files = [
        ("main.ts", main),
        ("away.ts", "export declare const away: unique symbol;\n"),
        ("declared.d.ts", "export const foreign: unique symbol;\n"),
    ];
    let names = names_of_first_class(&files);
    assert_eq!(names, ["symbol", "symbol", "symbol", "symbol", "string"]);
}

#[test]
fn a_computed_field_is_listed_if_its_key_is_a_constant_with_a_written_type() {
    let main = "import { foreign } from \"./away\";
declare const one: unique symbol;
declare const two: unique symbol;
declare const three: unique symbol;
declare const all: { one: typeof one; two: typeof two };
const copy: typeof all.one = all.one;
const inferred = all.two;
export function make(handed: typeof three) {
    return class { [copy] = 1; [foreign] = 2; [inferred] = 3; [handed] = 4; last = 5; };
}
";
    let away = "declare const it: unique symbol;\nexport const foreign: typeof it = it;\n";
    let names = names_of_first_class(&[("main.ts", main), ("away.ts", away)]);
    assert_eq!(names, ["symbol", "symbol", "string"]);
}
