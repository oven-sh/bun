use super::*;
use crate::ir::run_serially;
use crate::modules::referents::tests::with_program;
use crate::modules::testing::file_named;

fn passed(main: &str, mixin: &str) -> Option<String> {
    let files = [
        ("main.js", main),
        ("mixin.js", mixin),
        (
            "base.js",
            "export class Base {}\nexport class Other {}\nexport function Old() {}\n",
        ),
    ];
    let mut answer = None;
    with_program(&files, |program| {
        let project = program.project();
        let found = ClassesPassedToMixins::find(&project, &run_serially);
        let file = file_named(program.input, "mixin.js");
        let parameter = find_parameters_extended(program.input.files, file)[0];
        let class = found.only_class_passed(parameter.0, parameter.1);
        let base = file_named(program.input, "base.js");
        let refers_to_base = found
            .files_referred_to
            .get(&file)
            .is_some_and(|files| files.contains(&base));
        answer = class.map(|class| match class {
            ClassDeclaration::Class(class) if class.file == base => {
                assert!(refers_to_base);
                format!("class {}", class.class.0)
            }
            ClassDeclaration::Class(class) => {
                format!("class {} of another file", class.class.0)
            }
            ClassDeclaration::Function(_) => "function".to_owned(),
        });
    });
    answer
}

const MIXIN: &str = "export const mixin = Base => class extends Base {};\n";
const IMPORTS: &str =
    "import { mixin } from './mixin.js';\nimport { Base, Other, Old } from './base.js';\n";

#[test]
fn a_class_that_another_file_passes_is_found() {
    let found = |calls: &str| passed(&format!("{IMPORTS}{calls}"), MIXIN);
    assert_eq!(found("console.log(mixin(Base));"), Some("class 0".into()));
    assert_eq!(
        found("console.log(mixin(Other), mixin(Other));"),
        Some("class 1".into())
    );
    assert_eq!(found("console.log(mixin(Old));"), Some("function".into()));
    assert_eq!(
        found("class Own {}\nconsole.log(mixin(Own));"),
        Some("class 0 of another file".into())
    );
    assert_eq!(
        found("class Heir extends mixin(Base) {}\nconsole.log(Heir);"),
        Some("class 0".into())
    );
}

#[test]
fn classes_that_differ_or_are_unknown_are_not_found() {
    let found = |calls: &str| passed(&format!("{IMPORTS}{calls}"), MIXIN);
    assert_eq!(found("console.log(mixin(Base), mixin(Other));"), None);
    assert_eq!(
        found("console.log(mixin(Base), mixin(globalThis.any));"),
        None
    );
    assert_eq!(found("console.log(mixin(...[Base]));"), None);
    assert_eq!(found("console.log(mixin());"), None);
    assert_eq!(
        found("if (false) mixin(Other);\nconsole.log(mixin(Base));"),
        Some("class 0".into())
    );
}

#[test]
fn a_mixin_that_a_function_returns_is_found() {
    let mixin = "export const mixin = options => Base => class extends Base {};\n";
    let found = |calls: &str| passed(&format!("{IMPORTS}{calls}"), mixin);
    assert_eq!(found("console.log(mixin()(Base));"), Some("class 0".into()));
    assert_eq!(
        found("const made = mixin();\nconsole.log(made(Base));"),
        None
    );
    let block = "export function mixin(options) { return function (Base) { return class extends Base {}; }; }\n";
    let found = |calls: &str| passed(&format!("{IMPORTS}{calls}"), block);
    assert_eq!(
        found("console.log(mixin(1)(Base));"),
        Some("class 0".into())
    );
    let endless =
        "export function mixin(Base) { class Heir extends Base {} return mixin(Heir); }\n";
    let found = |calls: &str| passed(&format!("{IMPORTS}{calls}"), endless);
    assert_eq!(found("console.log(mixin(mixin(Base)), mixin()());"), None);
    let nested = "export const mixin = Base => class Heir extends Base {};\nexport const marked = Base => class extends Base {};\n";
    let found = |calls: &str| {
        passed(
            &format!("import {{ marked }} from './mixin.js';\n{IMPORTS}{calls}"),
            nested,
        )
    };
    assert_eq!(
        found("console.log(marked(mixin(Base)));"),
        Some("class 0".into())
    );
}

#[test]
fn calls_that_pass_no_class_do_not_count() {
    let found = |calls: &str| passed(&format!("{IMPORTS}{calls}"), MIXIN);
    assert_eq!(
        found("console.log(mixin(Base), mixin(null), mixin({}));"),
        Some("class 0".into())
    );
    assert_eq!(
        found("console.log(Base.of().mixin(Other), mixin(Base));"),
        Some("class 0".into())
    );
}
