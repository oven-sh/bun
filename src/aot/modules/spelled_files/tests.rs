use super::find_files_that_unknown_names_may_require;
use crate::modules::testing::{file_named, with_graph};

fn files_an_unknown_name_may_load(main: &str) -> Vec<&'static str> {
    let files = [
        ("main.cjs", main),
        ("first.cjs", "exports.value = 1;"),
        ("second.cjs", "exports.value = 2;"),
    ];
    with_graph(&files, |_, input| {
        let found = find_files_that_unknown_names_may_require(input.files);
        let names = ["first.cjs", "second.cjs"].into_iter();
        names
            .filter(|name| found.contains(&file_named(input, name)))
            .collect()
    })
}

#[test]
fn a_replaced_module_require_may_load_a_file_by_its_name() {
    let unknown = "globalThis.load = (name) => require(name);";
    let choice = "require(globalThis.first ? './first.cjs' : './second.cjs');";
    let one = "module.require('./first.cjs');\nrequire('./second.cjs');";
    for declaration in ["var module;", "var module = module || {};"] {
        let main = format!("{declaration}\n{unknown}\nmodule.{choice}");
        let found = files_an_unknown_name_may_load(&main);
        assert_eq!(found, ["first.cjs", "second.cjs"], "{main}");
        let main = format!("{declaration}\n{unknown}\n{one}");
        let found = files_an_unknown_name_may_load(&main);
        assert_eq!(found, ["first.cjs"], "{main}");
        let main = format!("{declaration}\n{unknown}\n{choice}");
        assert!(files_an_unknown_name_may_load(&main).is_empty(), "{main}");
    }
    for loads in [format!("module.{choice}").as_str(), one] {
        let main = format!("{unknown}\n{loads}");
        assert!(files_an_unknown_name_may_load(&main).is_empty(), "{main}");
    }
}
