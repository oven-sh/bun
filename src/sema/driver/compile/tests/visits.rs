use super::support::visits_of_bun_check;

const FILES: [(&str, &str); 4] = [
    (
        "tsconfig.json",
        r#"{ "compilerOptions": { "noLib": true, "types": [], "skipLibCheck": true } }"#,
    ),
    ("main.ts", "export type { T } from 'p';\n"),
    (
        "node_modules/p/package.json",
        r#"{ "types": "index.d.ts" }"#,
    ),
    ("node_modules/p/index.d.ts", "export type T = number;\n"),
];

fn on_the_pool(paths: &[&str]) -> Vec<(Vec<u8>, bool)> {
    let visits = paths.iter().map(|path| (path.as_bytes().to_vec(), true));
    visits.collect()
}

#[test]
fn only_the_files_of_the_project_are_visited() {
    assert_eq!(
        visits_of_bun_check(&FILES, false),
        on_the_pool(&["/project/globals.d.ts", "/project/main.ts"])
    );
}

#[test]
fn files_that_are_not_checked_are_visited_on_the_pool_too() {
    assert_eq!(
        visits_of_bun_check(&FILES, true),
        on_the_pool(&[
            "/project/globals.d.ts",
            "/project/main.ts",
            "/project/node_modules/p/index.d.ts",
        ])
    );
}
