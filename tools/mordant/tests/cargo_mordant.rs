//! `cargo mordant` end to end: the binaries `cargo test` builds, run the way
//! a user runs them, over a one-package workspace each test writes afresh.

use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Output};

use mordant_world::calls::{Edge, Instance};
use mordant_world::ir::{Def, Term};
use mordant_world::reentry::Reentry;
use mordant_world::{Config, Patterns, World};

const CARGO_MORDANT: &str = env!("CARGO_BIN_EXE_cargo-mordant");

const MAIN: &str = "fn fallible() -> Result<u32, u32> {\n    Err(1)\n}\n\n\
                    fn main() {\n    fallible().ok();\n}\n";

const MAIN_TWO_TO_FIX: &str = r#"fn main() {
    "1".parse::<u32>().ok();
    let _ = "1".parse::<u32>().map_err(|e| e.to_string());
}
"#;

/// A package `demo` holding `files`, its own workspace.
fn workspace(name: &str, files: &[(&str, &str)]) -> PathBuf {
    let root = Path::new(env!("CARGO_TARGET_TMPDIR")).join(name);
    let _ = fs::remove_dir_all(&root);
    fs::create_dir_all(root.join("src")).expect("create the workspace");
    fs::create_dir_all(root.join("tests")).expect("create the workspace");
    fs::write(
        root.join("Cargo.toml"),
        "[package]\nname = \"demo\"\nversion = \"0.1.0\"\nedition = \"2021\"\n\n[workspace]\n",
    )
    .expect("write Cargo.toml");
    for (path, text) in files {
        fs::write(root.join(path), text).expect("write a source file");
    }
    root
}

fn cargo_mordant(root: &Path) -> Output {
    cargo_mordant_with(root, &[], &[])
}

/// `cargo mordant <args>` in `root`, with `env` added.
fn cargo_mordant_with(root: &Path, args: &[&str], env: &[(&str, &str)]) -> Output {
    Command::new(CARGO_MORDANT)
        .arg("mordant")
        .args(args)
        .current_dir(root)
        .env("CARGO_TARGET_DIR", root.join("target"))
        .env_remove("MORDANT_TOML")
        .env_remove("MORDANT_RUSTFLAGS")
        .envs(env.iter().copied())
        .output()
        .expect("run cargo-mordant")
}

fn stderr(out: &Output) -> String {
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    String::from_utf8_lossy(&out.stderr).into_owned()
}

/// The stderr of a run where a crate went over its baseline count: it
/// exits with status 101 and prints one closing `error: mordant:` line.
fn stderr_over(out: &Output) -> String {
    let stderr = String::from_utf8_lossy(&out.stderr).into_owned();
    assert_eq!(out.status.code(), Some(101), "{stderr}");
    assert!(
        stderr
            .lines()
            .any(|line| line.starts_with("error: mordant: ")
                && line.contains(" finding(s) over the baseline in ")),
        "the run exited with 101 but printed no closing error for the findings over the baseline:\n{stderr}"
    );
    stderr
}

/// A `mordant.toml` that names `mordant-baseline.toml` as the baseline file.
const MORDANT_TOML: &str = "[mordant]\nbaseline = \"mordant-baseline.toml\"\n";

/// A package `demo` holding `files`, plus `mordant.toml` naming
/// `mordant-baseline.toml` as the baseline file and an empty
/// `mordant-baseline.toml`. The empty file gives every lint in every file a
/// baseline count of zero, the number of findings the baseline allows.
fn baseline_workspace(name: &str, files: &[(&str, &str)]) -> PathBuf {
    let baseline_files = [
        ("mordant.toml", MORDANT_TOML),
        ("mordant-baseline.toml", ""),
    ];
    let files: Vec<_> = files.iter().copied().chain(baseline_files).collect();
    workspace(name, &files)
}

/// A package with `main` as `src/main.rs`, whose `discarded_error` findings are
/// over a baseline count of zero.
fn over_baseline_workspace(name: &str, main: &str) -> PathBuf {
    baseline_workspace(name, &[("src/main.rs", main)])
}

/// The `<section> <count>` lines of `over-baseline.txt` for the
/// `warning: mordant: <count> finding(s) over the baseline in <section>`
/// lines in `stderr`, sorted as `over-baseline.txt` sorts them: by section,
/// then by count.
fn over_baseline_from_warnings(stderr: &str) -> String {
    let mut pairs: Vec<(&str, usize)> = stderr
        .lines()
        .filter_map(|line| {
            let rest = line.strip_prefix("warning: mordant: ")?;
            let (count, section) = rest.split_once(" finding(s) over the baseline in ")?;
            Some((section, count.parse().ok()?))
        })
        .collect();
    pairs.sort();
    pairs
        .iter()
        .map(|(section, count)| format!("{section} {count}\n"))
        .collect()
}

/// A workspace holding `files`, each at its own path from the root, with the
/// directories made as needed.
fn layout(name: &str, files: &[(&str, &str)]) -> PathBuf {
    let root = Path::new(env!("CARGO_TARGET_TMPDIR")).join(name);
    let _ = fs::remove_dir_all(&root);
    for (path, text) in files {
        let path = root.join(path);
        fs::create_dir_all(path.parent().expect("a file in the workspace"))
            .expect("create the directory");
        fs::write(path, text).expect("write a workspace file");
    }
    root
}

/// The manifest of a package with this name, and no dependencies.
fn manifest(name: &str) -> String {
    format!("[package]\nname = \"{name}\"\nversion = \"0.1.0\"\nedition = \"2021\"\n")
}

/// The configuration reaches the lints, and a change to it reruns them on a
/// crate cargo would otherwise have left alone.
#[test]
fn mordant_toml_is_read_and_a_change_to_it_rechecks() {
    let root = workspace("config", &[("src/main.rs", MAIN)]);
    let first = stderr(&cargo_mordant(&root));
    assert!(first.contains("#[warn(discarded_error)]"), "{first}");

    fs::write(
        root.join("mordant.toml"),
        "[mordant]\ndisabled = [\"discarded_error\"]\n",
    )
    .expect("write mordant.toml");
    let disabled = stderr(&cargo_mordant(&root));
    assert!(disabled.contains("Checking demo"), "{disabled}");
    assert!(!disabled.contains("discarded_error"), "{disabled}");

    fs::remove_file(root.join("mordant.toml")).expect("remove mordant.toml");
    let removed = stderr(&cargo_mordant(&root));
    assert!(removed.contains("#[warn(discarded_error)]"), "{removed}");
}

/// The baseline is an input of every compilation too. A run that writes it
/// reruns the lints on a crate cargo would otherwise have left alone, and so
/// does a change to the file.
#[test]
fn a_baseline_write_and_a_change_to_the_baseline_recheck() {
    let root = workspace(
        "baseline_inputs",
        &[
            ("src/main.rs", MAIN),
            (
                "mordant.toml",
                "[mordant]\nbaseline = \"mordant-baseline.toml\"\n",
            ),
        ],
    );
    let unheld = stderr(&cargo_mordant(&root));
    assert!(unheld.contains("#[warn(discarded_error)]"), "{unheld}");

    stderr(&cargo_mordant_with(
        &root,
        &[],
        &[("MORDANT_BASELINE_WRITE", "1")],
    ));
    let baseline =
        fs::read_to_string(root.join("mordant-baseline.toml")).expect("baseline written");
    assert!(
        baseline.contains("\"discarded_error:src/main.rs\" = 1"),
        "{baseline}"
    );
    let held = stderr(&cargo_mordant(&root));
    assert!(!held.contains("discarded_error"), "{held}");

    fs::write(root.join("mordant-baseline.toml"), "").expect("empty the baseline");
    let over = stderr_over(&cargo_mordant(&root));
    assert!(
        over.contains("`discarded_error` over the mordant baseline (0 recorded for src/main.rs)"),
        "{over}"
    );
}

const TWO_DISCARDS: &str = "fn fallible() -> Result<u32, u32> {\n    Err(1)\n}\n\n\
                            fn new() {\n    fallible().ok();\n}\n\n\
                            fn old() {\n    fallible().ok();\n}\n\n\
                            fn main() {\n    new();\n    old();\n}\n";

/// The baseline holds a count for a lint and a file, not which findings. A
/// file that goes over shows every finding of that lint, and says how many
/// the baseline allows: hiding the first ones in the file would hide a new
/// finding written above the old ones, and show an old one in its place.
#[test]
fn a_file_over_the_baseline_shows_every_finding_of_the_lint() {
    let root = workspace(
        "baseline_shows_all",
        &[
            (
                "src/main.rs",
                &TWO_DISCARDS
                    .replace("fn new() {\n    fallible().ok();\n}\n\n", "")
                    .replace("    new();\n", ""),
            ),
            (
                "mordant.toml",
                "[mordant]\nbaseline = \"mordant-baseline.toml\"\n",
            ),
        ],
    );
    stderr(&cargo_mordant_with(
        &root,
        &[],
        &[("MORDANT_BASELINE_WRITE", "1")],
    ));
    let held = stderr(&cargo_mordant(&root));
    assert!(!held.contains("discarded_error"), "{held}");

    fs::write(root.join("src/main.rs"), TWO_DISCARDS).expect("add a finding above the old one");
    let over = stderr_over(&cargo_mordant(&root));
    // The new one, in `new`, and the old one, in `old`.
    for shown in ["--> src/main.rs:6:5", "--> src/main.rs:10:5"] {
        assert!(over.contains(shown), "{shown}: {over}");
    }
    assert_eq!(
        over.matches("`discarded_error` over the mordant baseline (1 recorded for src/main.rs)")
            .count(),
        2,
        "{over}"
    );
    assert!(
        over.contains("2 `discarded_error` findings in src/main.rs, and the baseline allows 1"),
        "{over}"
    );
    assert!(
        over.contains("warning: mordant: 1 finding(s) over the baseline in demo (bin demo)"),
        "{over}"
    );
    assert!(
        over.contains("error: mordant: 1 finding(s) over the baseline in `demo (bin demo)`"),
        "{over}"
    );
    let status = fs::read_to_string(root.join("target/mordant/over-baseline.txt")).expect("status");
    assert_eq!(status, "demo (bin demo) 1\n");
}

/// A second `cargo mordant` run that does not compile the crate again still
/// prints the compiler warning cargo saved from the last `mordant-driver`
/// run and `over-baseline.txt` is written even if it was deleted.
#[test]
fn over_baseline_is_rewritten_when_the_crate_is_not_compiled_again() {
    let root = over_baseline_workspace("over_baseline_cached", MAIN);
    let first = stderr_over(&cargo_mordant(&root));
    let expected = over_baseline_from_warnings(&first);
    assert!(!expected.is_empty(), "{first}");
    let over_baseline = root.join("target/mordant/over-baseline.txt");
    assert_eq!(
        fs::read_to_string(&over_baseline).unwrap_or_default(),
        expected,
        "{first}"
    );

    fs::remove_file(&over_baseline).expect("delete over-baseline.txt");
    let second = stderr_over(&cargo_mordant(&root));
    assert!(
        !second.contains("Checking demo"),
        "cargo compiled the crate again, so this run does not show that `cargo mordant` reads the counts of a crate it did not compile again:\n{second}"
    );
    let replayed = over_baseline_from_warnings(&second);
    assert_eq!(replayed, expected, "{second}");
    assert_eq!(
        fs::read_to_string(&over_baseline).unwrap_or_default(),
        replayed,
        "the compiler warning says this crate is over its baseline count, but over-baseline.txt was not written:\n{second}"
    );
}

/// The compiler warnings come before cargo's `Finished` line on stderr, on a
/// run that compiles the crate and on one that replays the saved warnings
/// alike. That is where cargo itself prints them.
#[test]
fn warnings_come_before_the_finished_line_on_a_cold_and_a_warm_run() {
    let root = over_baseline_workspace("over_baseline_ordering", MAIN);
    let first = stderr_over(&cargo_mordant(&root));
    assert!(
        first.contains("Checking demo"),
        "cargo did not compile the crate:\n{first}"
    );
    assert_warnings_before_finished("the run that compiled the crate", &first);

    let second = stderr_over(&cargo_mordant(&root));
    assert!(
        !second.contains("Checking demo"),
        "cargo compiled the crate again, so this does not show a replayed run:\n{second}"
    );
    assert_warnings_before_finished("the run that replayed the saved warnings", &second);
}

/// The first line starting `warning:` in `stderr` comes before the line
/// holding `Finished`.
fn assert_warnings_before_finished(run: &str, stderr: &str) {
    let warning = stderr
        .lines()
        .find(|line| line.starts_with("warning:"))
        .and_then(|line| stderr.find(line));
    let finished = stderr.find("Finished");
    assert!(
        warning.is_some(),
        "{run} printed no `warning:` line:\n{stderr}"
    );
    assert!(
        finished.is_some(),
        "{run} printed no `Finished` line:\n{stderr}"
    );
    assert!(
        warning < finished,
        "{run} printed `Finished` before the first `warning:` line:\n{stderr}"
    );
}

/// Fixing all findings and running `cargo mordant` again deletes
/// `over-baseline.txt`. The `<section> <count>` line from the earlier run does
/// not stay behind.
#[test]
fn over_baseline_is_removed_when_the_finding_is_fixed() {
    let root = over_baseline_workspace("over_baseline_fixed", MAIN_TWO_TO_FIX);
    let first = stderr_over(&cargo_mordant(&root));
    assert!(!over_baseline_from_warnings(&first).is_empty(), "{first}");
    let over_baseline = root.join("target/mordant/over-baseline.txt");
    assert!(
        over_baseline.is_file(),
        "the first run did not write over-baseline.txt:\n{first}"
    );

    fs::write(root.join("src/main.rs"), "fn main() {}\n").expect("fix the finding");
    let fixed = stderr(&cargo_mordant(&root));
    assert!(
        fixed.contains("Checking demo"),
        "cargo did not compile the crate again:\n{fixed}"
    );
    assert!(
        over_baseline_from_warnings(&fixed).is_empty(),
        "the fixed crate is still over its baseline count:\n{fixed}"
    );
    let left = fs::read_to_string(&over_baseline).ok();
    assert!(
        left.is_none(),
        "over-baseline.txt still holds {left:?} after the finding was fixed"
    );
}

/// Fixing one finding and running `cargo mordant` again replaces
/// `over-baseline.txt` with the crate's new `<section> <count>` line, whose
/// count is now 1.
#[test]
fn over_baseline_is_replaced_when_one_finding_is_fixed() {
    let root = over_baseline_workspace("over_baseline_one_fixed", MAIN_TWO_TO_FIX);
    let first = stderr_over(&cargo_mordant(&root));
    assert!(first.contains("2 finding(s) over the baseline"), "{first}");
    let over_baseline = root.join("target/mordant/over-baseline.txt");
    assert!(
        over_baseline.is_file(),
        "the first run did not write over-baseline.txt:\n{first}"
    );

    fs::write(root.join("src/main.rs"), MAIN).expect("fix one of two findings");
    let fixed = stderr_over(&cargo_mordant(&root));
    assert!(
        fixed.contains("Checking demo"),
        "cargo did not compile the crate again:\n{fixed}"
    );
    assert!(fixed.contains("1 finding(s) over the baseline"), "{fixed}");
    let replayed = over_baseline_from_warnings(&fixed);
    assert_eq!(
        fs::read_to_string(&over_baseline).unwrap_or_default(),
        replayed,
        "compiling again appended another line to over-baseline.txt:\n{fixed}"
    );
}

/// Compiling the crate again replaces `over-baseline.txt` with this run's
/// `<section> <count>` line. It does not append a second copy of that line.
#[test]
fn over_baseline_is_replaced_when_the_crate_is_compiled_again() {
    let root = over_baseline_workspace("over_baseline_replaced", MAIN);
    let first = stderr_over(&cargo_mordant(&root));
    let expected = over_baseline_from_warnings(&first);
    assert!(
        !expected.is_empty(),
        "no crate was reported over its baseline count, so this run does not show what over-baseline.txt holds:\n{first}"
    );
    let over_baseline = root.join("target/mordant/over-baseline.txt");
    assert_eq!(
        fs::read_to_string(&over_baseline).unwrap_or_default(),
        expected,
        "{first}"
    );

    fs::write(
        root.join("src/main.rs"),
        format!("// the finding is unchanged\n{MAIN}"),
    )
    .expect("edit the source without removing the finding");
    let second = stderr_over(&cargo_mordant(&root));
    assert!(
        second.contains("Checking demo"),
        "cargo did not compile the crate again:\n{second}"
    );
    let replayed = over_baseline_from_warnings(&second);
    assert_eq!(replayed, expected, "{second}");
    assert_eq!(
        fs::read_to_string(&over_baseline).unwrap_or_default(),
        replayed,
        "compiling again appended another line to over-baseline.txt:\n{second}"
    );
}

/// A build script over its baseline count gets a `demo (build script) <count>`
/// line in `target/mordant/over-baseline.txt`, like any other crate. That
/// happens on the run that compiles the build script, and again on a run that
/// does not compile it after `over-baseline.txt` was deleted.
#[test]
fn over_baseline_holds_a_build_script_past_its_baseline_count() {
    let root = baseline_workspace(
        "over_baseline_build_script",
        &[("src/main.rs", "fn main() {}\n"), ("build.rs", MAIN)],
    );
    let first = stderr_over(&cargo_mordant(&root));
    assert!(
        first.contains("1 finding(s) over the baseline in demo (build script)"),
        "the build script was not reported over its baseline count:\n{first}"
    );
    let expected = over_baseline_from_warnings(&first);
    let over_baseline = root.join("target/mordant/over-baseline.txt");
    assert_eq!(
        fs::read_to_string(&over_baseline).unwrap_or_default(),
        expected,
        "the build script is over its baseline count, but over-baseline.txt does not say so:\n{first}"
    );

    fs::remove_file(&over_baseline).expect("delete over-baseline.txt");
    let second = stderr_over(&cargo_mordant(&root));
    assert!(
        !second.contains("Compiling demo") && !second.contains("Checking demo"),
        "cargo compiled the package again, so this does not show a run that skips the build script:\n{second}"
    );
    assert_eq!(
        fs::read_to_string(&over_baseline).unwrap_or_default(),
        expected,
        "a run that did not compile the build script did not write its line to over-baseline.txt:\n{second}"
    );
}

/// A baseline file in a member's directory, and not at the workspace root,
/// still puts that member's `<section> <count>` line in
/// `target/mordant/over-baseline.txt` under the workspace root. The
/// compilation of `demo` finds `demo/mordant-baseline.toml` by searching
/// upward from `demo/`, and `cargo mordant` has to write the count that
/// compilation found.
#[test]
fn over_baseline_holds_a_member_whose_baseline_file_is_below_the_workspace_root() {
    let root = Path::new(env!("CARGO_TARGET_TMPDIR")).join("over_baseline_member_baseline");
    let _ = fs::remove_dir_all(&root);
    let files = [
        (
            "Cargo.toml",
            "[workspace]\nmembers = [\"demo\"]\nresolver = \"2\"\n",
        ),
        ("mordant.toml", MORDANT_TOML),
        (
            "demo/Cargo.toml",
            "[package]\nname = \"demo\"\nversion = \"0.1.0\"\nedition = \"2021\"\n",
        ),
        ("demo/src/main.rs", MAIN),
        ("demo/mordant-baseline.toml", ""),
    ];
    for (path, text) in files {
        let path = root.join(path);
        fs::create_dir_all(path.parent().expect("a file in the workspace"))
            .expect("create the member");
        fs::write(path, text).expect("write a workspace file");
    }

    let out = stderr_over(&cargo_mordant(&root));
    assert!(
        out.contains("1 finding(s) over the baseline in demo"),
        "the compilation of demo did not find demo/mordant-baseline.toml and report demo over its baseline count:\n{out}"
    );
    let expected = over_baseline_from_warnings(&out);
    assert!(
        !expected.is_empty(),
        "no crate was reported over its baseline count, so this run does not show what over-baseline.txt holds:\n{out}"
    );
    let over_baseline = root.join("target/mordant/over-baseline.txt");
    assert_eq!(
        fs::read_to_string(&over_baseline).unwrap_or_default(),
        expected,
        "demo is over its baseline count, but over-baseline.txt does not say so:\n{out}"
    );
}

/// Cargo names the crate of every build script `build_script_build`, so the
/// baseline names a build script's section for its package. Write mode then
/// records the findings of every build script in the workspace, and gives the
/// same file when it runs again. A run straight after it is over nothing.
/// Without a baseline count, `over-baseline.txt` says which package's build
/// script is over.
#[test]
fn every_build_script_has_a_baseline_section_of_its_own() {
    let root = layout(
        "baseline_build_scripts",
        &[
            (
                "Cargo.toml",
                "[workspace]\nmembers = [\"a\", \"b\"]\nresolver = \"2\"\n",
            ),
            ("mordant.toml", MORDANT_TOML),
            ("mordant-baseline.toml", ""),
            ("a/Cargo.toml", &manifest("a")),
            ("a/src/main.rs", "fn main() {}\n"),
            ("a/build.rs", MAIN),
            ("b/Cargo.toml", &manifest("b")),
            ("b/src/main.rs", "fn main() {}\n"),
            ("b/build.rs", MAIN),
        ],
    );
    let over = stderr_over(&cargo_mordant(&root));
    let over_baseline = root.join("target/mordant/over-baseline.txt");
    assert_eq!(
        fs::read_to_string(&over_baseline).unwrap_or_default(),
        "a (build script) 1\nb (build script) 1\n",
        "over-baseline.txt does not name the package of each build script:\n{over}"
    );

    stderr(&cargo_mordant_with(
        &root,
        &[],
        &[("MORDANT_BASELINE_WRITE", "1")],
    ));
    let baseline_path = root.join("mordant-baseline.toml");
    let written = fs::read_to_string(&baseline_path).expect("baseline written");
    for entry in [
        "[\"a (build script)\"]\n\"discarded_error:a/build.rs\" = 1",
        "[\"b (build script)\"]\n\"discarded_error:b/build.rs\" = 1",
    ] {
        assert!(written.contains(entry), "{entry} is not in:\n{written}");
    }

    // Both build scripts compile again, and each writes its own section.
    for build_script in ["a/build.rs", "b/build.rs"] {
        fs::write(root.join(build_script), MAIN).expect("touch the build script");
    }
    stderr(&cargo_mordant_with(
        &root,
        &[],
        &[("MORDANT_BASELINE_WRITE", "1")],
    ));
    assert_eq!(
        fs::read_to_string(&baseline_path).expect("baseline written"),
        written,
        "a second write run changed the baseline"
    );

    let held = stderr(&cargo_mordant(&root));
    assert!(!held.contains("over the baseline"), "{held}");
    assert!(!over_baseline.exists(), "over-baseline.txt is left over");
}

/// A baseline file in a member's directory holds that member's `unused_pub`
/// findings, as it holds the findings of its other lints: a run is held to
/// its count, and write mode records the findings in that file, not in a new
/// one at the workspace root.
#[test]
fn unused_pub_is_held_to_a_baseline_file_in_a_member_directory() {
    let root = layout(
        "unused_pub_member_baseline",
        &[
            (
                "Cargo.toml",
                "[workspace]\nmembers = [\"demo\"]\nresolver = \"2\"\n",
            ),
            ("mordant.toml", MORDANT_TOML),
            ("demo/Cargo.toml", &manifest("demo")),
            (
                "demo/src/lib.rs",
                "fn fallible() -> Result<u32, u32> {\n    Err(1)\n}\n\n\
                 pub fn unused() {\n    fallible().ok();\n}\n",
            ),
            ("demo/mordant-baseline.toml", ""),
        ],
    );
    let over = stderr_over(&cargo_mordant(&root));
    assert!(
        over.contains("`unused_pub` over the mordant baseline (0 recorded for demo/src/lib.rs)"),
        "the unused_pub finding in demo was not held to demo/mordant-baseline.toml:\n{over}"
    );
    assert_eq!(
        fs::read_to_string(root.join("target/mordant/over-baseline.txt")).unwrap_or_default(),
        over_baseline_from_warnings(&over),
        "over-baseline.txt does not say what the run printed:\n{over}"
    );

    stderr(&cargo_mordant_with(
        &root,
        &[],
        &[("MORDANT_BASELINE_WRITE", "1")],
    ));
    assert!(
        !root.join("mordant-baseline.toml").exists(),
        "write mode made a baseline file at the workspace root"
    );
    let written =
        fs::read_to_string(root.join("demo/mordant-baseline.toml")).expect("baseline written");
    for entry in [
        "\"discarded_error:demo/src/lib.rs\" = 1",
        "\"unused_pub:demo/src/lib.rs\" = 1",
    ] {
        assert!(written.contains(entry), "{entry} is not in:\n{written}");
    }

    let held = stderr(&cargo_mordant(&root));
    assert!(!held.contains("is public"), "{held}");
    assert!(
        !root.join("target/mordant/over-baseline.txt").exists(),
        "over-baseline.txt is left over"
    );
}

/// Under `--all-targets`, cargo compiles each test build (the library's
/// unit tests, the binary's unit tests and `tests/it.rs`) as its own unit.
/// Each of those units writes its `.over` file to
/// `target/mordant/over_baseline_counts`, as the library and the binary do,
/// so `cargo mordant` finds a `.over` file for every unit and writes
/// `target/mordant/over-baseline.txt`. With `MORDANT_BASELINE_WRITE=1`, the
/// library's unit-test build shares the `[demo]` section with the library
/// build but runs only `unused_pub`, so it leaves that section alone, and
/// `mordant-baseline.toml` keeps the library's `discarded_error` entry. A
/// write-mode run of `--lib --profile test` compiles only that unit-test
/// build, so nothing else rewrites the section after it.
#[test]
fn test_builds_write_their_over_files_and_leave_the_baseline_section_alone() {
    let root = baseline_workspace(
        "over_baseline_test_builds",
        &[
            (
                "src/lib.rs",
                "fn fallible() -> Result<u32, u32> {\n    Err(1)\n}\n\n\
                 pub fn run() {\n    fallible().ok();\n}\n\n\
                 #[cfg(test)]\nmod tests {\n    #[test]\n    fn t() {}\n}\n",
            ),
            ("src/main.rs", "fn main() {}\n"),
            ("tests/it.rs", "#[test]\nfn t() {\n    demo::run();\n}\n"),
        ],
    );
    let over_baseline = root.join("target/mordant/over-baseline.txt");

    let ratchet = cargo_mordant_with(&root, &["--all-targets"], &[]);
    let ratchet_stderr = String::from_utf8_lossy(&ratchet.stderr).into_owned();
    assert!(
        !ratchet_stderr.contains("was not written"),
        "a unit wrote no .over file, so over-baseline.txt was not written:\n{ratchet_stderr}"
    );
    let ratchet_stderr = stderr_over(&ratchet);
    assert!(
        ratchet_stderr.contains("1 finding(s) over the baseline in demo"),
        "the library was not reported over its baseline count:\n{ratchet_stderr}"
    );
    // Exactly the library's line: a test build that also reported a count
    // would print its own summary warning, so comparing with the warnings
    // would not catch it.
    assert_eq!(
        fs::read_to_string(&over_baseline).unwrap_or_default(),
        "demo 1\n",
        "over-baseline.txt should hold only the library's line, not one from a test build:\n{ratchet_stderr}"
    );
    let over_files = fs::read_dir(root.join("target/mordant/over_baseline_counts"))
        .expect("read target/mordant/over_baseline_counts")
        .filter(|entry| {
            entry
                .as_ref()
                .is_ok_and(|entry| entry.path().extension().is_some_and(|ext| ext == "over"))
        })
        .count();
    // The library and the binary, then the library's unit tests, the
    // binary's unit tests and `tests/it.rs`.
    assert!(
        over_files >= 5,
        "only {over_files} .over files for 2 non-test units and 3 test units, \
         so a test build did not write its .over file:\n{ratchet_stderr}"
    );

    let write_stderr = stderr(&cargo_mordant_with(
        &root,
        &["--all-targets"],
        &[("MORDANT_BASELINE_WRITE", "1")],
    ));
    let baseline =
        fs::read_to_string(root.join("mordant-baseline.toml")).expect("read mordant-baseline.toml");
    assert!(
        baseline.contains("[demo]") && baseline.contains("\"discarded_error:src/lib.rs\" = 1"),
        "mordant-baseline.toml lost the library's discarded_error entry, \
         so a test build replaced the [demo] section:\n{baseline}\n{write_stderr}"
    );

    let test_only_stderr = stderr(&cargo_mordant_with(
        &root,
        &["--lib", "--profile", "test"],
        &[("MORDANT_BASELINE_WRITE", "1")],
    ));
    assert!(
        test_only_stderr.contains("Checking demo"),
        "cargo did not compile the library's unit-test build:\n{test_only_stderr}"
    );
    let baseline =
        fs::read_to_string(root.join("mordant-baseline.toml")).expect("read mordant-baseline.toml");
    assert!(
        baseline.contains("[demo]") && baseline.contains("\"discarded_error:src/lib.rs\" = 1"),
        "the library's unit-test build replaced the [demo] section in \
         mordant-baseline.toml:\n{baseline}\n{test_only_stderr}"
    );

    let held_stderr = stderr(&cargo_mordant_with(&root, &["--all-targets"], &[]));
    assert!(
        !over_baseline.exists(),
        "the library is within its baseline count, but over-baseline.txt is still there:\n{held_stderr}"
    );
}

/// After a crate's diagnostics, cargo prints its per-crate count line on
/// stderr: `warning: `demo` (bin "demo") generated N warning(s)`. That line
/// is printed on a run that compiles the crate.
#[test]
fn cargo_prints_its_warning_count_line_after_the_crates_diagnostics() {
    let root = over_baseline_workspace("warning_count_line", MAIN);
    let first = stderr_over(&cargo_mordant(&root));
    assert!(
        first.contains("Checking demo"),
        "cargo did not compile the crate:\n{first}"
    );
    assert!(
        first.lines().any(|line| {
            line.starts_with("warning: `demo` (bin \"demo\") generated ")
                && line.contains(" warning")
        }),
        "cargo's `warning: `demo` (bin \"demo\") generated N warning(s)` line is missing from stderr:\n{first}"
    );
}

#[test]
fn unrelated_items_do_not_change_which_bodies_are_grouped() {
    let fixture = include_str!("../ui/duplicate_body.rs");
    for count in 0..8 {
        let unrelated = String::from_iter((0..count).map(|n| format!("struct Unrelated{n};\n")));
        let main = unrelated + fixture;
        let root = workspace(&format!("order_{count}"), &[("src/main.rs", &main)]);
        let stderr = stderr(&cargo_mordant(&root));
        assert!(stderr.contains("plus` is written 3 times"), "{stderr}");
    }
}

#[test]
fn a_copy_that_other_crates_can_call_is_not_the_one_to_delete() {
    let rest = "(x: u32) -> u32 {\n    let a = x.wrapping_mul(3) ^ 1;\n    \
                let b = a.rotate_left(5) + 1;\n    b / 7 + (a & 3)\n}\n";
    let lib = format!("fn own{rest}pub fn one{rest}pub fn two{rest}");
    let root = workspace("exported_copy", &[("src/lib.rs", &lib)]);
    let stderr = stderr(&cargo_mordant(&root));
    for (text, count) in [
        ("as `demo::one`", 2),
        ("delete this function", 1),
        ("call the other function from this one", 1),
    ] {
        assert_eq!(stderr.matches(text).count(), count, "{stderr}");
    }
}

#[test]
fn list_workspace_lints_prints_one_name_on_each_line() {
    let out = Command::new(CARGO_MORDANT)
        .arg("--list-workspace-lints")
        .output()
        .expect("run cargo-mordant --list-workspace-lints");
    assert_eq!(
        String::from_utf8_lossy(&out.stdout),
        "bare_bool_args\nbool_beside_option\nbool_cluster\nbool_named_like_variant\n\
         bool_picks_one_of_two\nbool_tags_result\nconst_param_copies_code\n\
         derived_field\ndropped_by_default\nduplicate_body\nenum_collapsed_to_bool\n\
         error_never_returned\n\
         error_taken_as_absent\n\
         error_wrapper_escapes\n\
         failed_write_let_go\n\
         failure_as_success\n\
         field_valid_only_when\n\
         forbidden_effect\n\
         forgotten_field\nfound_then_looked_up\n\
         generic_body_not_generic\nleaked_on_exit\n\
         listing_ends_on_error\n\
         made_then_dropped\n\
         never_read\nnever_set\nnot_ended\n\
         null_means_absent\nnumber_as_enum\none_sided_call\noption_bool_as_enum\n\
         options_as_enum\npending_error_dropped\npending_error_panics\n\
         promise_abandoned\nreimplemented_helper\nrepeated_condition\n\
         result_let_go\n\
         stringly_state\ntested_then_asserted\ntested_then_indexed\n\
         tested_then_unwrapped\nunhandled_variant\nvariant_never_arrives\n\
         unused_pub\n"
    );
    assert!(out.status.success());
}

/// One indented `name  level  description` line per lint under a `mordant` heading.
#[test]
fn list_prints_each_lint_with_its_level() {
    let out = Command::new(CARGO_MORDANT)
        .arg("--list")
        .output()
        .expect("run cargo-mordant --list");
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    let stdout = String::from_utf8(out.stdout).expect("the list is UTF-8");
    let mut lines = stdout.lines();
    assert_eq!(lines.next(), Some("mordant"));
    let names: Vec<&str> = lines
        .map(|line| {
            assert!(line.starts_with("    "), "{line:?}");
            let mut words = line.split_whitespace();
            let name = words.next().expect("a name");
            assert!(
                matches!(words.next(), Some("warn" | "allow" | "deny" | "forbid")),
                "{line:?}"
            );
            name
        })
        .collect();
    assert!(names.contains(&"discarded_error"), "{names:?}");
    assert!(names.contains(&"unused_pub"), "{names:?}");
}

/// `cargo new` names a package's library and binary alike, and what the
/// binary calls in the library is used.
#[test]
fn unused_pub_counts_uses_from_a_binary_named_like_its_library() {
    let root = workspace(
        "same_name",
        &[
            (
                "src/lib.rs",
                "pub fn called() {}\n\npub fn never_called() {}\n",
            ),
            ("src/main.rs", "fn main() {\n    demo::called();\n}\n"),
        ],
    );
    let out = stderr(&cargo_mordant(&root));
    assert!(out.contains("`demo::never_called` is public"), "{out}");
    assert!(!out.contains("`demo::called` is public"), "{out}");
}

const LIB: &str = "pub fn by_unit_test() {}\n\npub fn by_integration_test() {}\n\n\
                   pub fn by_nothing() {}\n\n\
                   #[cfg(test)]\nmod tests {\n    #[test]\n    fn t() {\n        \
                   super::by_unit_test();\n    }\n}\n";

const BIN: &str = "pub fn by_bin_test() {}\n\nfn main() {}\n\n\
                   #[cfg(test)]\nmod tests {\n    #[test]\n    fn t() {\n        \
                   super::by_bin_test();\n    }\n}\n";

const INTEGRATION_TEST: &str = "#[test]\nfn t() {\n    demo::by_integration_test();\n}\n";

fn tested(name: &str) -> PathBuf {
    workspace(
        name,
        &[
            ("src/lib.rs", LIB),
            ("src/main.rs", BIN),
            ("tests/it.rs", INTEGRATION_TEST),
        ],
    )
}

/// With `--all-targets` the tests are part of the run, and what they use is
/// used. Without it they are not, and the records they left in the run
/// before are not read.
#[test]
fn unused_pub_counts_what_tests_use_when_they_are_built() {
    let root = tested("tests_count");
    let all = stderr(&cargo_mordant_with(&root, &["--all-targets"], &[]));
    assert!(all.contains("`demo::by_nothing` is public"), "{all}");
    for used in ["by_unit_test", "by_integration_test", "by_bin_test"] {
        assert!(
            !all.contains(&format!("::{used}` is public")),
            "{used}: {all}"
        );
    }

    let plain = stderr(&cargo_mordant(&root));
    for unused in [
        "by_nothing",
        "by_unit_test",
        "by_integration_test",
        "by_bin_test",
    ] {
        assert!(
            plain.contains(&format!("::{unused}` is public")),
            "{unused}: {plain}"
        );
    }
}

/// A `cfg(test)` impl block gives the impl blocks after it one number in the
/// test build and another in the crate's own build. A unit test's use still
/// counts for the method it calls, and not for the method of the same name
/// in the next impl block.
#[test]
fn unused_pub_matches_a_unit_tests_use_past_a_cfg_test_impl() {
    let root = workspace(
        "cfg_test_impl",
        &[(
            "src/lib.rs",
            "pub struct A;\n\n#[cfg(test)]\nimpl A {\n    fn only_in_tests(&self) {}\n}\n\n\
             impl A {\n    pub fn get(&self) -> B {\n        B\n    }\n}\n\n\
             pub struct B;\n\nimpl B {\n    pub fn get(&self) {}\n}\n\n\
             #[cfg(test)]\nmod tests {\n    #[test]\n    fn t() {\n        \
             super::A.only_in_tests();\n        let _ = super::A.get();\n    }\n}\n",
        )],
    );
    let out = stderr(&cargo_mordant_with(&root, &["--all-targets"], &[]));
    assert!(out.contains("`demo::B::get` is public"), "{out}");
    assert!(!out.contains("`demo::A::get` is public"), "{out}");
}

/// A crate that cargo compiles more than once with can have different pub
// function usages in different builds. Adding an integration test makes
/// cargo compile with panic = "unwind" when --all-targets is used.
/// When checking for unused pub functions, we must check all builds.
#[test]
fn unused_pub_unions_uses_from_abort_and_unwind_builds() {
    let root = workspace(
        "abort_and_unwind_builds",
        &[
            (
                "Cargo.toml",
                "[package]\nname = \"demo\"\nversion = \"0.1.0\"\nedition = \"2021\"\n\n\
                 [workspace]\n\n\
                 [profile.dev]\npanic = \"abort\"\n",
            ),
            (
                "src/lib.rs",
                "pub fn by_abort() {}\n\
                 pub fn by_unwind() {}\n\
                 pub fn start() {\n    #[cfg(panic = \"abort\")]\n    by_abort();\n    \
                 #[cfg(panic = \"unwind\")]\n    by_unwind();\n}\n",
            ),
            ("tests/it.rs", "#[test]\nfn t() { demo::start(); }\n"),
        ],
    );
    let out = cargo_mordant_with(
        &root,
        &["--all-targets"],
        &[("MORDANT_RUSTFLAGS", "-D warnings")],
    );
    let stderr = String::from_utf8_lossy(&out.stderr);
    assert!(out.status.success(), "{stderr}");
    assert!(!stderr.contains("`demo::by_abort` is public"), "{stderr}");
    assert!(!stderr.contains("`demo::by_unwind` is public"), "{stderr}");
}

/// A crate that cargo compiles more than once in a run with different compile
/// time targets enabled can have different pub function usages in different
/// builds. When checking for unused pub functions, we must check all builds.
#[test]
fn unused_pub_checks_all_builds() {
    let root = workspace(
        "two_build_targets",
        &[
            (
                "Cargo.toml",
                "[package]\nname = \"demo\"\nversion = \"0.1.0\"\nedition = \"2021\"\n\n\
                 [workspace]\n\n\
                 [[test]]\nname = \"with_unix\"\npath = \"tests/start.rs\"\n",
            ),
            (
                "src/lib.rs",
                "pub fn by_unix() {}\n\
                pub fn by_windows() {}\n\
                pub fn start() {\n    #[cfg(unix)]\n    by_unix();\n    \
                #[cfg(windows)]\n    by_windows();\n}\n",
            ),
            ("tests/start.rs", "#[test]\nfn t() { demo::start(); }\n"),
        ],
    );
    let out = cargo_mordant_with(
        &root,
        &[
            "--all-targets",
            "--target",
            "x86_64-unknown-linux-gnu",
            "--target",
            "x86_64-pc-windows-msvc",
        ],
        &[("MORDANT_RUSTFLAGS", "-D warnings")],
    );
    let stderr = String::from_utf8_lossy(&out.stderr);
    assert!(out.status.success(), "{stderr}");
    assert!(!stderr.contains("`demo::by_unix` is public"), "{stderr}");
    assert!(!stderr.contains("`demo::by_windows` is public"), "{stderr}");
}

/// A `cfg(windows)` impl block gives the impl blocks after it one number on
/// Windows and another elsewhere, so one item has two keys in a run over both
/// targets. A use under either target still counts for it, and an unused
/// item is one finding.
#[test]
fn unused_pub_knows_one_item_under_the_keys_of_two_targets() {
    let root = members(
        "two_target_keys",
        "pub struct A;\n\n#[cfg(windows)]\nimpl A {\n    pub fn only_there(&self) {}\n}\n\n\
         impl A {\n    pub fn by_windows(&self) {}\n\n    pub fn by_nothing(&self) {}\n}\n",
        "fn main() {\n    let a = a::A;\n    #[cfg(windows)]\n    {\n        \
         a.only_there();\n        a.by_windows();\n    }\n    let _ = a;\n}\n",
    );
    let out = stderr(&cargo_mordant_with(
        &root,
        &[
            "--workspace",
            "--target",
            "x86_64-unknown-linux-gnu",
            "--target",
            "x86_64-pc-windows-msvc",
        ],
        &[],
    ));
    assert_eq!(
        out.matches("`a::A::by_nothing` is public").count(),
        1,
        "{out}"
    );
    assert!(!out.contains("`a::A::by_windows` is public"), "{out}");
    assert!(!out.contains("`a::A::only_there` is public"), "{out}");
}

/// A workspace of three members: the library `a`; the binary `b`, which
/// depends on it; and `c`, which depends on it too and whose only target
/// wants a feature that is off, so `--workspace` selects it and builds
/// nothing of it.
fn members(name: &str, a_lib: &str, b_main: &str) -> PathBuf {
    let root = Path::new(env!("CARGO_TARGET_TMPDIR")).join(name);
    let _ = fs::remove_dir_all(&root);
    let package = |name: &str, rest: &str| {
        format!("[package]\nname = \"{name}\"\nversion = \"0.1.0\"\nedition = \"2021\"\n\n{rest}")
    };
    let on_a = "[dependencies]\na = { path = \"../a\" }\n";
    let files = [
        (
            "Cargo.toml",
            "[workspace]\nmembers = [\"a\", \"b\", \"c\"]\nresolver = \"2\"\n".to_string(),
        ),
        ("a/Cargo.toml", package("a", "")),
        ("a/src/lib.rs", a_lib.to_string()),
        ("b/Cargo.toml", package("b", on_a)),
        ("b/src/main.rs", b_main.to_string()),
        (
            "c/Cargo.toml",
            package(
                "c",
                &format!(
                    "[features]\nextra = []\n\n[[bin]]\nname = \"c\"\npath = \"src/main.rs\"\n\
                     required-features = [\"extra\"]\n\n{on_a}"
                ),
            ),
        ),
        ("c/src/main.rs", "fn main() {}\n".to_string()),
    ];
    for (path, text) in files {
        let path = root.join(path);
        fs::create_dir_all(path.parent().expect("a file in the workspace"))
            .expect("create the member");
        fs::write(path, text).expect("write a workspace file");
    }
    root
}

/// A run of part of the workspace cannot see what the rest of it uses, so it
/// leaves alone a member that something outside the run depends on. A run
/// of the whole workspace judges it, also when it builds nothing of one of
/// its dependents.
#[test]
fn unused_pub_judges_a_member_only_with_its_dependents_in_the_run() {
    let root = members(
        "partial",
        "pub fn by_b() {}\n\npub fn by_nothing() {}\n",
        "fn main() {\n    a::by_b();\n}\n",
    );
    for run in [&["-p", "a"][..], &["--workspace", "--exclude", "b"][..]] {
        let out = stderr(&cargo_mordant_with(&root, run, &[]));
        assert!(!out.contains("is public, but"), "{run:?}: {out}");
    }

    let whole = stderr(&cargo_mordant_with(&root, &["--workspace"], &[]));
    assert!(whole.contains("`a::by_nothing` is public"), "{whole}");
    assert!(!whole.contains("`a::by_b` is public"), "{whole}");
}

#[test]
fn a_silenced_bool_lint_leaves_the_declaration_to_the_next() {
    let main = |attribute| {
        format!(
            "#[derive(PartialEq)]\nenum Side {{\n    Left,\n    Right,\n}}\n{attribute}\n\
             fn pad(is_left: bool) -> bool {{\n    is_left\n}}\n\
             fn main() {{\n    let sides = [Side::Left, Side::Right];\n    \
             let _ = pad(sides[0] == Side::Left);\n}}\n"
        )
    };
    let off = "[mordant]\ndisabled = [\"enum_collapsed_to_bool\"]\n";
    let allow = "#[allow(enum_collapsed_to_bool)]";
    for (attribute, config, is_first) in [("", "", true), ("", off, false), (allow, "", false)] {
        let files = [("src/main.rs", &*main(attribute)), ("mordant.toml", config)];
        let out = stderr(&cargo_mordant(&workspace("silenced_bool_lint", &files)));
        assert_eq!(out.contains("only ever set by telling"), is_first, "{out}");
        assert_eq!(out.contains("for what `Side` calls"), !is_first, "{out}");
    }
}

/// The calls are in another member, and the run starts in a directory below
/// the root that the names of files start from.
#[test]
fn bare_bool_args_reads_calls_in_other_members() {
    let root = members(
        "bare_bools",
        "pub fn bare(x: bool, y: bool) -> bool {\n    x && y\n}\n\n\
         pub fn named(x: bool, y: bool) -> bool {\n    x || y\n}\n",
        "fn main() {\n    let _ = a::bare(true, false) && a::named(/* x */ true, false);\n}\n",
    );
    fs::write(root.join("mordant.toml"), CLOSED).expect("write the config");
    let out = stderr(&cargo_mordant_with(&root.join("b"), &["--workspace"], &[]));
    assert!(out.contains("At `bare(true, false)` nothing says"), "{out}");
    assert!(!out.contains("`named` takes bools"), "{out}");
}

/// Asked for JSON, cargo's messages come through and the findings arrive as
/// cargo would have printed them, for the package whose file they are in.
#[test]
fn unused_pub_findings_are_compiler_messages_in_json() {
    let root = tested("json");
    let out = cargo_mordant_with(&root, &["--message-format=json"], &[]);
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    let messages: Vec<serde_json::Value> = String::from_utf8_lossy(&out.stdout)
        .lines()
        .map(|line| serde_json::from_str(line).expect("every stdout line is JSON"))
        .collect();
    assert!(messages.iter().any(|m| m["reason"] == "compiler-artifact"));
    let finding = messages
        .iter()
        .find(|m| m["reason"] == "compiler-message" && m["message"]["code"]["code"] == "unused_pub")
        .expect("an unused_pub compiler-message");
    assert!(
        finding["package_id"]
            .as_str()
            .is_some_and(|id| id.contains("demo")),
        "{finding}"
    );
    assert_eq!(finding["message"]["spans"][0]["file_name"], "src/lib.rs");
}

/// `MORDANT_RUSTFLAGS="-D warnings"` fails the run on an unused item as on
/// any other finding.
#[test]
fn unused_pub_findings_fail_the_run_under_deny_warnings() {
    let root = tested("deny");
    let out = cargo_mordant_with(
        &root,
        &["--all-targets"],
        &[("MORDANT_RUSTFLAGS", "-D warnings")],
    );
    assert!(!out.status.success());
    let stderr = String::from_utf8_lossy(&out.stderr);
    assert!(
        stderr.contains("error: function `demo::by_nothing` is public"),
        "{stderr}"
    );
}

/// A unit cargo does not rebuild is judged from what it recorded before;
/// with those records gone, `unused_pub` says so instead of calling
/// everything unused, and the run fails: it judged nothing, which is not the
/// same as finding nothing.
#[test]
fn unused_pub_names_the_units_whose_records_are_missing() {
    let root = tested("missing");
    stderr(&cargo_mordant_with(&root, &["--all-targets"], &[]));
    fs::remove_dir_all(root.join("target/mordant/unused_pub")).expect("remove the records");
    let out = cargo_mordant_with(&root, &["--all-targets"], &[]);
    let stderr = String::from_utf8_lossy(&out.stderr);
    assert!(!out.status.success(), "{stderr}");
    assert!(
        stderr.contains("error: mordant: `unused_pub` did not judge the workspace"),
        "{stderr}"
    );
    // Named once, though the run built it twice: on its own and as a test.
    assert_eq!(stderr.matches("`src/lib.rs`").count(), 1, "{stderr}");
    assert!(!stderr.contains("is public, but"), "{stderr}");
}

/// Disabling unused_pub in the config means unused pub items
/// must not fail a run and unused pub items must not be reported.
#[test]
fn unused_pub_disabled() {
    let root = workspace(
        "unused_pub_disabled",
        &[
            ("src/lib.rs", "pub fn unused() {}\n"),
            ("mordant.toml", "[mordant]\ndisabled = [\"unused_pub\"]\n"),
        ],
    );
    let out = cargo_mordant_with(&root, &[], &[("MORDANT_RUSTFLAGS", "-D warnings")]);
    let stderr = String::from_utf8_lossy(&out.stderr);
    assert!(out.status.success(), "{stderr}");
    assert!(!stderr.contains("is public"), "{stderr}");
    // when unused_pub is disabled, the "did not judge" error should not be reported
    assert!(!stderr.contains("did not judge the workspace"), "{stderr}");
}

/// Running with unused_pub enabled, then immediately disabling
/// unused_pub in the config. In this situation, unused pub items
/// must not be reported and must not fail a run.
#[test]
fn unused_pub_disabled_after_enabled() {
    let root = workspace(
        "unused_pub_disabled_after_enabled",
        &[
            ("src/lib.rs", "pub fn unused() {}\n"),
            ("mordant.toml", "[mordant]\n"),
        ],
    );
    let out = cargo_mordant_with(&root, &[], &[("MORDANT_RUSTFLAGS", "-D warnings")]);
    let stderr = String::from_utf8_lossy(&out.stderr);
    assert!(!out.status.success(), "{stderr}");
    assert!(stderr.contains("is public"), "{stderr}");
    fs::write(
        root.join("mordant.toml"),
        "[mordant]\ndisabled = [\"unused_pub\"]\n",
    )
    .expect("write the config");
    let out = cargo_mordant_with(&root, &[], &[("MORDANT_RUSTFLAGS", "-D warnings")]);
    let stderr = String::from_utf8_lossy(&out.stderr);
    assert!(out.status.success(), "{stderr}");
    assert!(!stderr.contains("is public"), "{stderr}");
    // when unused_pub is disabled, the "did not judge" error should not be reported
    assert!(!stderr.contains("did not judge the workspace"), "{stderr}");
    // If the records are removed, the "did not judge" error should still be skipped
    // unlike unused_pub_names_the_units_whose_records_are_missing
    fs::remove_dir_all(root.join("target/mordant/unused_pub")).expect("remove the records");
    let out = cargo_mordant_with(&root, &[], &[("MORDANT_RUSTFLAGS", "-D warnings")]);
    let stderr = String::from_utf8_lossy(&out.stderr);
    assert!(out.status.success(), "{stderr}");
    assert!(!stderr.contains("is public"), "{stderr}");
    assert!(!stderr.contains("did not judge the workspace"), "{stderr}");
}

/// With `unused_pub` disabled in `mordant.toml`, `cargo mordant` still writes
/// the `demo 1` line for the `discarded_error` finding over the baseline count
/// to `target/mordant/over-baseline.txt`. It writes the same line again on a
/// run that does not compile the crate, after `over-baseline.txt` was deleted.
#[test]
fn over_baseline_is_written_when_unused_pub_is_disabled() {
    let root = workspace(
        "over_baseline_unused_pub_disabled",
        &[
            ("src/main.rs", MAIN),
            (
                "mordant.toml",
                "[mordant]\nbaseline = \"mordant-baseline.toml\"\ndisabled = [\"unused_pub\"]\n",
            ),
            ("mordant-baseline.toml", ""),
        ],
    );
    let first = stderr_over(&cargo_mordant(&root));
    assert!(
        first.contains("1 finding(s) over the baseline in demo"),
        "{first}"
    );
    let expected = over_baseline_from_warnings(&first);
    assert!(!expected.is_empty(), "{first}");
    let over_baseline = root.join("target/mordant/over-baseline.txt");
    assert_eq!(
        fs::read_to_string(&over_baseline).unwrap_or_default(),
        expected,
        "{first}"
    );

    fs::remove_file(&over_baseline).expect("delete over-baseline.txt");
    let second = stderr_over(&cargo_mordant(&root));
    assert!(
        !second.contains("Checking demo"),
        "cargo compiled the crate again, so this run does not show that `cargo mordant` reads the counts of a crate it did not compile again:\n{second}"
    );
    assert_eq!(
        fs::read_to_string(&over_baseline).unwrap_or_default(),
        expected,
        "over-baseline.txt was not written again with `unused_pub` disabled:\n{second}"
    );
}

/// Each compilation writes its count of findings over the baseline count to
/// `target/mordant/over_baseline_counts`. With that directory removed and the
/// crate not compiled again, `cargo mordant` fails, prints on stderr that
/// `over-baseline.txt` was not written and which source file left no count,
/// and leaves `over-baseline.txt` as the first run wrote it.
#[test]
fn over_baseline_is_not_written_when_the_counts_are_missing() {
    let root = over_baseline_workspace("over_baseline_counts_missing", MAIN);
    let first = stderr_over(&cargo_mordant(&root));
    let over_baseline = root.join("target/mordant/over-baseline.txt");
    let written = fs::read_to_string(&over_baseline);
    assert!(
        written.is_ok(),
        "the first run did not write over-baseline.txt:\n{first}"
    );

    fs::remove_dir_all(root.join("target/mordant/over_baseline_counts"))
        .expect("remove the over-baseline counts");
    let out = cargo_mordant(&root);
    let stderr = String::from_utf8_lossy(&out.stderr);
    assert!(
        !stderr.contains("Checking demo"),
        "cargo compiled the crate again, so its count was rewritten and this does not show a missing count:\n{stderr}"
    );
    assert!(!out.status.success(), "{stderr}");
    assert!(
        stderr.contains("error: mordant: `over-baseline.txt` was not written"),
        "{stderr}"
    );
    assert!(stderr.contains("`src/main.rs`"), "{stderr}");
    assert!(
        !stderr.contains("did not judge the workspace"),
        "the unused_pub records are still there, but unused_pub said they were missing:\n{stderr}"
    );
    assert_eq!(
        fs::read_to_string(&over_baseline).ok(),
        written.ok(),
        "over-baseline.txt changed although it was not written:\n{stderr}"
    );
}

/// Each compilation writes its count of findings over the baseline count to a
/// `.over` file in `target/mordant/over_baseline_counts`. With the count in
/// that file replaced by text that is not a number, and the crate not
/// compiled again, `cargo mordant` treats the count as missing: it fails,
/// prints on stderr that `over-baseline.txt` was not written and which source
/// file left no count, and leaves `over-baseline.txt` as the first run wrote
/// it. It leaves the `.over` file as it found it, for someone to inspect.
#[test]
fn over_baseline_is_not_written_when_a_count_is_not_a_number() {
    let root = over_baseline_workspace("over_baseline_count_not_a_number", MAIN);
    let first = stderr_over(&cargo_mordant(&root));
    let over_baseline = root.join("target/mordant/over-baseline.txt");
    let written = fs::read_to_string(&over_baseline).unwrap_or_default();
    assert!(
        !written.is_empty(),
        "the first run did not write the crate into over-baseline.txt:\n{first}"
    );

    let counts: Vec<_> = fs::read_dir(root.join("target/mordant/over_baseline_counts"))
        .expect("read the over-baseline counts")
        .map(|entry| entry.expect("an over-baseline count").path())
        .filter(|path| path.extension().is_some_and(|ext| ext == "over"))
        .collect();
    assert_eq!(
        counts.len(),
        1,
        "the first run did not write exactly one .over file: {counts:?}\n{first}"
    );
    let over = &counts[0];
    let count = fs::read_to_string(over).expect("read the .over file");
    let (section, _) = count
        .split_once('\t')
        .unwrap_or_else(|| panic!("the .over file holds no section: {count:?}\n{first}"));
    let corrupt = format!("{section}\tnot a number\n");
    fs::write(over, &corrupt).expect("overwrite the .over file");

    let out = cargo_mordant(&root);
    let stderr = String::from_utf8_lossy(&out.stderr);
    assert!(
        !stderr.contains("Checking demo"),
        "cargo compiled the crate again, so its count was rewritten and this does not show a count that is not a number:\n{stderr}"
    );
    assert!(
        !out.status.success(),
        "the run succeeded, so the count that is not a number was read as nothing over the baseline:\n{stderr}"
    );
    assert!(
        stderr.contains("error: mordant: `over-baseline.txt` was not written"),
        "{stderr}"
    );
    assert!(stderr.contains("`src/main.rs`"), "{stderr}");
    assert_eq!(
        fs::read_to_string(&over_baseline).unwrap_or_default(),
        written,
        "over-baseline.txt changed although it was not written:\n{stderr}"
    );
    assert_eq!(
        fs::read_to_string(over).ok().as_deref(),
        Some(corrupt.as_str()),
        "the .over file holding a count that is not a number was changed or removed:\n{stderr}"
    );
}

/// With `--message-format json`, the error that `over-baseline.txt` was not
/// written arrives on stdout as a `compiler-message` at level `error`, like
/// `unused_pub`'s findings, and comes before cargo's closing
/// `build-finished` line, which says `"success": false`. The count is made
/// missing as in `over_baseline_is_not_written_when_the_counts_are_missing`.
#[test]
fn over_baseline_not_written_is_a_compiler_message_in_json() {
    let root = over_baseline_workspace("over_baseline_counts_missing_json", MAIN);
    let first = stderr_over(&cargo_mordant(&root));
    assert!(
        root.join("target/mordant/over-baseline.txt").exists(),
        "the first run did not write over-baseline.txt, stderr:\n{first}"
    );

    fs::remove_dir_all(root.join("target/mordant/over_baseline_counts"))
        .expect("remove the over-baseline counts");
    let out = cargo_mordant_with(&root, &["--message-format=json"], &[]);
    let stdout = String::from_utf8_lossy(&out.stdout);
    let stderr = String::from_utf8_lossy(&out.stderr);
    let messages: Vec<serde_json::Value> = stdout
        .lines()
        .map(|line| serde_json::from_str(line).expect("every stdout line is JSON"))
        .collect();
    assert!(
        !messages
            .iter()
            .any(|m| m["reason"] == "compiler-artifact" && m["fresh"] == false),
        "stdout shows cargo compiled a crate again, so its count was rewritten and this does not show a missing count:\n{stdout}"
    );
    assert!(
        !out.status.success(),
        "the run succeeded with a count missing, stderr:\n{stderr}"
    );
    let error = messages.iter().position(|m| {
        m["reason"] == "compiler-message"
            && m["message"]["level"] == "error"
            && m["message"]["message"]
                .as_str()
                .is_some_and(|text| text.contains("`over-baseline.txt` was not written"))
    });
    let finished = messages
        .iter()
        .position(|m| m["reason"] == "build-finished");
    let (Some(error), Some(finished)) = (error, finished) else {
        panic!(
            "stdout lacks an error compiler-message saying over-baseline.txt was not written, or a build-finished line:\n{stdout}\nstderr:\n{stderr}"
        );
    };
    assert_eq!(
        messages[finished]["success"], false,
        "the build-finished line on stdout does not say the run failed:\n{stdout}"
    );
    assert!(
        error < finished,
        "on stdout, the compiler-message saying over-baseline.txt was not written comes after build-finished:\n{stdout}"
    );
}

/// With `--message-format json`, when `cargo mordant` cannot write
/// `over-baseline.txt`, it prints `error: mordant: could not write ...` on
/// stderr and exits with code 1, and cargo's closing `build-finished` line
/// on stdout says `"success": false`. A directory made at
/// `target/mordant/over-baseline.txt` before the run stops the write: the
/// temporary file cannot be renamed onto it, and it cannot be deleted as a
/// file when there are no lines to write.
#[test]
fn over_baseline_that_cannot_be_written_is_a_failed_build_in_json() {
    let root = over_baseline_workspace("over_baseline_cannot_be_written_json", MAIN);
    fs::create_dir_all(root.join("target/mordant/over-baseline.txt"))
        .expect("make a directory where over-baseline.txt goes");

    let out = cargo_mordant_with(&root, &["--message-format=json"], &[]);
    let stdout = String::from_utf8_lossy(&out.stdout);
    let stderr = String::from_utf8_lossy(&out.stderr);
    assert!(
        !out.status.success(),
        "the run succeeded although over-baseline.txt could not be written, stderr:\n{stderr}"
    );
    assert!(
        stderr.contains("error: mordant: could not write"),
        "stderr does not say over-baseline.txt could not be written:\n{stderr}"
    );
    let finished = stdout
        .lines()
        .map(|line| {
            serde_json::from_str::<serde_json::Value>(line).expect("every stdout line is JSON")
        })
        .find(|m| m["reason"] == "build-finished")
        .unwrap_or_else(|| panic!("stdout has no build-finished line:\n{stdout}"));
    assert_eq!(
        finished["success"], false,
        "the build-finished line on stdout does not say the run failed:\n{stdout}"
    );
}

/// With `--message-format json`, a crate over its baseline count fails the
/// run the same way: the closing error is a `compiler-message` at level
/// `error` on stdout, before cargo's `build-finished` line, which says
/// `"success": false`, and the exit status is 101. A second run that
/// compiles nothing again fails the same way.
#[test]
fn a_crate_over_the_baseline_fails_the_run_in_json() {
    let root = over_baseline_workspace("over_baseline_fails_json", MAIN);
    for run in [
        "the run that compiled the crate",
        "the run that compiled nothing again",
    ] {
        let out = cargo_mordant_with(&root, &["--message-format=json"], &[]);
        let stdout = String::from_utf8_lossy(&out.stdout);
        let stderr = String::from_utf8_lossy(&out.stderr);
        assert_eq!(out.status.code(), Some(101), "{run}, stderr:\n{stderr}");
        let messages: Vec<serde_json::Value> = stdout
            .lines()
            .map(|line| serde_json::from_str(line).expect("every stdout line is JSON"))
            .collect();
        let error = messages.iter().position(|m| {
            m["reason"] == "compiler-message"
                && m["message"]["level"] == "error"
                && m["message"]["message"]
                    .as_str()
                    .is_some_and(|text| text.contains("finding(s) over the baseline in"))
        });
        let finished = messages
            .iter()
            .position(|m| m["reason"] == "build-finished");
        let (Some(error), Some(finished)) = (error, finished) else {
            panic!(
                "{run}: stdout lacks the closing error as a compiler-message, or a build-finished line:\n{stdout}\nstderr:\n{stderr}"
            );
        };
        assert!(
            error < finished,
            "{run}: the closing error comes after build-finished:\n{stdout}"
        );
        assert_eq!(
            messages[finished]["success"], false,
            "{run}: the build-finished line does not say the run failed:\n{stdout}"
        );
        assert_eq!(
            fs::read_to_string(root.join("target/mordant/over-baseline.txt")).unwrap_or_default(),
            "demo (bin demo) 1\n",
            "{run}, stderr:\n{stderr}"
        );
    }
}

/// Test code is where the crate is exercised, not what the lints are about:
/// a test build runs `unused_pub` alone, so a finding in a `#[cfg(test)]`
/// module or an integration test is not reported, while the same finding
/// in the crate's own code is, once.
#[test]
fn only_unused_pub_runs_on_test_code() {
    let dropped = "std::fs::read(\"x\").ok();";
    let root = workspace(
        "test_code",
        &[
            (
                "src/lib.rs",
                &format!(
                    "pub fn run() {{\n    {dropped}\n}}\n\n\
                     #[cfg(test)]\nmod tests {{\n    #[test]\n    fn t() {{\n        \
                     {dropped}\n        super::run();\n    }}\n}}\n"
                ),
            ),
            (
                "tests/it.rs",
                &format!("#[test]\nfn t() {{\n    {dropped}\n    demo::run();\n}}\n"),
            ),
        ],
    );
    let out = stderr(&cargo_mordant_with(&root, &["--all-targets"], &[]));
    assert_eq!(out.matches("`.ok();` converts").count(), 1, "{out}");
    assert!(out.contains("--> src/lib.rs:2:5"), "{out}");
}

/// Nor are rustc's own warnings in test code, which the nightly mordant
/// builds with can raise where the workspace's toolchain does not: under
/// `-D warnings` they would fail a run over code no mordant lint looked at.
#[test]
fn rustc_warnings_in_test_builds_do_not_fail_the_run() {
    let root = workspace(
        "test_warnings",
        &[
            ("src/lib.rs", "pub fn run() {}\n"),
            (
                "tests/it.rs",
                "#[test]\nfn t() {\n    let unused = 1;\n    demo::run();\n}\n",
            ),
        ],
    );
    let out = cargo_mordant_with(
        &root,
        &["--all-targets"],
        &[("MORDANT_RUSTFLAGS", "-D warnings")],
    );
    let stderr = String::from_utf8_lossy(&out.stderr);
    assert!(out.status.success(), "{stderr}");
    assert!(!stderr.contains("unused variable"), "{stderr}");
}

/// Allowing `unused_pub` in a crate hides that crate's items, not its uses:
/// what it calls elsewhere in the workspace is still used.
#[test]
fn a_crate_allowing_unused_pub_still_records_its_uses() {
    let root = workspace(
        "allowed",
        &[
            (
                "src/lib.rs",
                "pub fn called() {}\n\npub fn never_called() {}\n",
            ),
            (
                "src/main.rs",
                "#![allow(unknown_lints, unused_pub)]\n\npub fn hidden() {}\n\n\
                 fn main() {\n    demo::called();\n}\n",
            ),
        ],
    );
    let out = stderr(&cargo_mordant(&root));
    assert!(out.contains("`demo::never_called` is public"), "{out}");
    assert!(!out.contains("`demo::called` is public"), "{out}");
    assert!(!out.contains("hidden"), "{out}");
    assert!(!out.contains("did not judge"), "{out}");
}

/// With a baseline, `MORDANT_BASELINE_WRITE=1` records the unused items
/// under the section of the crate that defines them, a later run is held to
/// that count, and one past it is reported as the baseline's warning and
/// listed in `over-baseline.txt`. Every finding of the file is shown then,
/// since any of them can be the new one.
#[test]
fn unused_pub_is_held_to_the_baseline() {
    let root = workspace(
        "baseline",
        &[
            ("src/lib.rs", "pub fn old() {}\n"),
            (
                "mordant.toml",
                "[mordant]\nbaseline = \"mordant-baseline.toml\"\n",
            ),
        ],
    );
    let write = cargo_mordant_with(&root, &[], &[("MORDANT_BASELINE_WRITE", "1")]);
    let written = stderr(&write);
    assert!(!written.contains("is public"), "{written}");
    let baseline =
        fs::read_to_string(root.join("mordant-baseline.toml")).expect("baseline written");
    assert!(baseline.contains("[demo]"), "{baseline}");
    assert!(
        baseline.contains("\"unused_pub:src/lib.rs\" = 1"),
        "{baseline}"
    );

    let held = stderr(&cargo_mordant(&root));
    assert!(!held.contains("is public"), "{held}");

    // Above the recorded one: the baseline holds a count and not which
    // findings, so it cannot take the first one in the file for the old one.
    fs::write(
        root.join("src/lib.rs"),
        "pub fn new() {}\n\npub fn old() {}\n",
    )
    .expect("add an item");
    let over = stderr_over(&cargo_mordant(&root));
    assert!(
        over.contains("`unused_pub` over the mordant baseline (1 recorded for src/lib.rs)"),
        "{over}"
    );
    for shown in ["`demo::new` is public", "`demo::old` is public"] {
        assert!(over.contains(shown), "{shown}: {over}");
    }
    assert!(
        over.contains("2 `unused_pub` findings in src/lib.rs, and the baseline allows 1"),
        "{over}"
    );
    assert!(
        over.contains("1 finding(s) over the baseline in demo"),
        "{over}"
    );
    let status = fs::read_to_string(root.join("target/mordant/over-baseline.txt")).expect("status");
    assert_eq!(status, "demo 1\n");
}

/// A level set in the source is the item's, and the finding says where.
#[test]
fn unused_pub_reports_a_level_set_in_the_source() {
    let root = workspace(
        "attribute",
        &[(
            "src/lib.rs",
            "#![cfg_attr(mordant, deny(unused_pub))]\n\npub fn unused() {}\n",
        )],
    );
    let out = cargo_mordant(&root);
    let stderr = String::from_utf8_lossy(&out.stderr);
    assert!(!out.status.success(), "{stderr}");
    assert!(
        stderr.contains("error: function `demo::unused` is public"),
        "{stderr}"
    );
    assert!(
        stderr.contains("note: the lint level is defined here"),
        "{stderr}"
    );
}

/// A proc-macro another member expands is built in full, as a `.dylib` or
/// `.so` with no `.rmeta` beside it, and under `-p` cargo builds nothing
/// else of it. That build is still a unit of the run: what the macro's code
/// uses counts, and the library it uses is judged.
#[test]
fn unused_pub_counts_a_proc_macro_built_only_for_its_dependent() {
    let root = Path::new(env!("CARGO_TARGET_TMPDIR")).join("proc_macro");
    let _ = fs::remove_dir_all(&root);
    let package = |name: &str, rest: &str| {
        format!("[package]\nname = \"{name}\"\nversion = \"0.1.0\"\nedition = \"2021\"\n\n{rest}")
    };
    let files = [
        (
            "Cargo.toml",
            "[workspace]\nmembers = [\"demo\", \"demo_macros\", \"app\"]\nresolver = \"2\"\n"
                .to_string(),
        ),
        ("demo/Cargo.toml", package("demo", "")),
        (
            "demo/src/lib.rs",
            "pub fn used_by_macro() {}\n\npub fn unused() {}\n".to_string(),
        ),
        (
            "demo_macros/Cargo.toml",
            package(
                "demo_macros",
                "[lib]\nproc-macro = true\n\n[dependencies]\ndemo = { path = \"../demo\" }\n",
            ),
        ),
        (
            "demo_macros/src/lib.rs",
            "use proc_macro::TokenStream;\n\n#[proc_macro]\n\
             pub fn m(input: TokenStream) -> TokenStream {\n    demo::used_by_macro();\n    input\n}\n"
                .to_string(),
        ),
        (
            "app/Cargo.toml",
            package("app", "[dependencies]\ndemo_macros = { path = \"../demo_macros\" }\n"),
        ),
        (
            "app/src/main.rs",
            "fn main() {\n    demo_macros::m!();\n}\n".to_string(),
        ),
    ];
    for (path, text) in files {
        let path = root.join(path);
        fs::create_dir_all(path.parent().expect("a file in the workspace"))
            .expect("create the member");
        fs::write(path, text).expect("write a workspace file");
    }
    for run in [&["-p", "app", "-p", "demo"][..], &["--workspace"][..]] {
        let out = stderr(&cargo_mordant_with(&root, run, &[]));
        assert!(out.contains("`demo::unused` is public"), "{run:?}: {out}");
        assert!(
            !out.contains("`demo::used_by_macro` is public"),
            "{run:?}: {out}"
        );
    }
}

const FLAGS: &str = "pub struct Flags {\n    pub is_open: bool,\n    pub is_closed: bool,\n}\n\n\
                     pub fn open() -> Flags {\n    Flags { is_open: true, is_closed: false }\n}\n";
const CLOSES: &str = "fn main() {\n    let closed = a::Flags { is_open: false, is_closed: true };\n    \
                      #[cfg(windows)]\n    let closed = a::Flags { is_open: true, ..closed };\n    \
                      std::hint::black_box((a::open(), closed));\n}\n";
const ONE_STATE: &str = "`is_open` and `is_closed` of `Flags` hold one state";

fn flags(name: &str, config: &str) -> PathBuf {
    let root = members(name, FLAGS, CLOSES);
    let config = format!("[mordant]\ndisabled = [\"unused_pub\"]\n{config}");
    fs::write(root.join("mordant.toml"), config).expect("write the config");
    root
}

const LINUX: [&str; 3] = ["--workspace", "--target", "x86_64-unknown-linux-gnu"];

#[test]
fn workspace_lints_join_what_the_members_build() {
    let root = flags("world_closed", "closed-workspace = true\n");
    let out = stderr(&cargo_mordant_with(&root, &LINUX, &[]));
    assert_eq!(out.matches(ONE_STATE).count(), 1, "{out}");
    assert!(out.contains("--> a/src/lib.rs:2:"), "{out}");
    assert!(out.contains("--> b/src/main.rs:2:"), "{out}");
    // The same from the records alone.
    let again = stderr(&cargo_mordant_with(&root, &LINUX, &[]));
    assert_eq!(again.matches(ONE_STATE).count(), 1, "{again}");
}

#[test]
fn never_read_counts_what_a_test_of_another_member_reads() {
    let lib = "pub struct Options {\n    pub depth: usize,\n}\n";
    let main = "fn main() {\n    let _ = a::Options { depth: std::env::args().len() };\n}\n";
    let root = members("world_text", lib, main);
    fs::write(root.join("mordant.toml"), CLOSED).expect("write the config");
    let out = stderr(&cargo_mordant_with(&root, &LINUX, &[]));
    assert!(out.contains("`Options.depth` is set"), "{out}");
    // Of `b` the run builds all but this file, and of `c` nothing.
    let test = "fn depth(it: a::Options) -> usize {\n    it.depth\n}\n";
    for member in ["b", "c"] {
        let tests = root.join(member).join("tests");
        fs::create_dir(&tests).expect("create the directory");
        fs::write(tests.join("depth.rs"), test).expect("write the test");
        let out = stderr(&cargo_mordant_with(&root, &LINUX, &[]));
        assert!(!out.contains("`Options.depth` is set"), "{out}");
        fs::remove_dir_all(tests).expect("remove the test");
    }
}

#[test]
fn workspace_lints_leave_what_a_published_library_exports() {
    let root = flags("world_open", "");
    let out = stderr(&cargo_mordant_with(&root, &LINUX, &[]));
    assert!(!out.contains(ONE_STATE), "{out}");
    let manifest = root.join("a/Cargo.toml");
    let text = fs::read_to_string(&manifest).expect("read the manifest");
    let text = text.replace("[package]\n", "[package]\npublish = false\n");
    fs::write(&manifest, text).expect("write the manifest");
    let out = stderr(&cargo_mordant_with(&root, &LINUX, &[]));
    assert!(out.contains(ONE_STATE), "{out}");
}

#[test]
fn workspace_lints_count_a_state_that_one_target_builds() {
    let root = flags("world_targets", "closed-workspace = true\n");
    let both = [&LINUX[..], &["--target", "x86_64-pc-windows-msvc"]].concat();
    let out = stderr(&cargo_mordant_with(&root, &both, &[]));
    assert!(
        out.contains("`is_open` or `is_closed` is always `true`"),
        "{out}"
    );
}

#[test]
fn workspace_lints_join_the_implementations_of_each_target() {
    let main = "trait T {\n    fn m(&self, is_a: bool, is_b: bool);\n}\n\
                #[cfg(unix)]\nimpl T for u8 {\n    fn m(&self, is_a: bool, is_b: bool) {}\n}\n\
                #[cfg(windows)]\nimpl T for u8 {\n    fn m(&self, is_x: bool, _: bool) {}\n}\n\
                fn main() {\n    0.m(true, false);\n    0.m(false, true);\n    \
                0.m(false, false);\n    #[cfg(windows)]\n    0.m(true, true);\n}\n";
    let root = workspace("world_impls", &[("src/main.rs", main)]);
    let out = stderr(&cargo_mordant_with(&root, &LINUX, &[]));
    assert!(out.contains("hold one state"), "{out}");
    let both = [&LINUX[..], &["--target", "x86_64-pc-windows-msvc"]].concat();
    let out = stderr(&cargo_mordant_with(&root, &both, &[]));
    assert!(!out.contains("hold one state"), "{out}");
}

#[test]
fn workspace_lints_leave_a_member_whose_users_are_left_out() {
    let root = flags("world_partial", "closed-workspace = true\n");
    let out = stderr(&cargo_mordant_with(&root, &["-p", "a"], &[]));
    assert!(!out.contains("hold one state"), "{out}");
}

#[test]
fn workspace_lints_are_held_to_the_baseline() {
    let config = "closed-workspace = true\nbaseline = \"mordant-baseline.toml\"\n";
    let root = flags("world_baseline", config);
    let baseline = root.join("mordant-baseline.toml");
    fs::write(&baseline, "").expect("write the baseline");
    let over = cargo_mordant_with(&root, &LINUX, &[]);
    assert_eq!(over.status.code(), Some(101));
    stderr(&cargo_mordant_with(
        &root,
        &LINUX,
        &[("MORDANT_BASELINE_WRITE", "1")],
    ));
    let written = fs::read_to_string(&baseline).expect("read the baseline");
    assert!(
        written.contains("\"bool_cluster:a/src/lib.rs\" = 1"),
        "{written}"
    );
    let out = stderr(&cargo_mordant_with(&root, &LINUX, &[]));
    assert!(!out.contains(ONE_STATE), "{out}");
}

#[test]
fn workspace_lints_obey_allow_and_the_old_name() {
    for lint in ["bool_cluster", "mordant_state", "parallel_bools"] {
        let root = flags("world_allow", "closed-workspace = true\n");
        let text = format!("#[allow({lint})]\n{FLAGS}");
        fs::write(root.join("a/src/lib.rs"), text).expect("write the library");
        let out = stderr(&cargo_mordant_with(&root, &LINUX, &[]));
        assert!(!out.contains(ONE_STATE), "{lint}: {out}");
    }
}

#[test]
fn workspace_lints_name_the_units_whose_records_are_missing() {
    let root = flags("world_missing", "");
    stderr(&cargo_mordant_with(&root, &LINUX, &[]));
    fs::remove_dir_all(root.join("target/mordant/world")).expect("remove the records");
    let out = cargo_mordant_with(&root, &LINUX, &[]);
    let stderr = String::from_utf8_lossy(&out.stderr);
    assert!(!out.status.success(), "{stderr}");
    assert!(
        stderr.contains("the workspace lints did not judge the workspace"),
        "{stderr}"
    );
}

const EITHER: &str = "pub struct Either {\n    pub a: Option<u8>,\n    pub b: Option<u8>,\n}\n\n\
                      pub fn each() -> [Either; 2] {\n    \
                      [Either { a: Some(1), b: None }, Either { a: None, b: Some(1) }]\n}\n";
const EITHER_FOUND: &str = "`a` and `b` of `Either` hold one state";
const CLOSED: &str = "[mordant]\ndisabled = [\"unused_pub\"]\nclosed-workspace = true\n";
const DENY: &str = "#![deny(options_as_enum)]\n";
const WRITE: [(&str, &str); 1] = [("MORDANT_BASELINE_WRITE", "1")];

fn failure(out: &Output) -> String {
    let stderr = String::from_utf8_lossy(&out.stderr).into_owned();
    assert_eq!(out.status.code(), Some(101), "{stderr}");
    stderr
}

/// Members `a` and `b` under `crates`, which hold `files`.
fn crates(name: &str, config: &str, files: &[(&str, &str)]) -> PathBuf {
    let (a, b) = (manifest("a"), manifest("b"));
    let root = "[workspace]\nmembers = [\"crates/*\"]\nresolver = \"2\"\n";
    let manifests = [
        ("Cargo.toml", root),
        ("mordant.toml", config),
        ("crates/a/Cargo.toml", &a),
        ("crates/b/Cargo.toml", &b),
    ];
    layout(name, &[&manifests[..], files].concat())
}

#[test]
fn facts_leave_constants_that_are_costly_or_never_evaluated() {
    let lib = "const UNITS: [(); 1 << 40] = [(); 1 << 40];\n\
               pub fn len() -> usize {\n    UNITS.len()\n}\n\
               pub trait Id {\n    const ID: u8 = panic!();\n}\nimpl Id for u8 {}\n\
               pub async fn id<T>() -> u8 {\n    <u8 as Id>::ID\n}\n\
               pub struct Never\nwhere\n    for<'a> str: Sized,\n{\n    pub a: str,\n    pub b: u8,\n}\n";
    let root = workspace("world_constants", &[("src/lib.rs", lib)]);
    stderr(&cargo_mordant(&root));
}

#[test]
fn error_never_returned_leaves_a_module_that_a_feature_replaces() {
    let lax = "pub fn check(n: u8) -> Result<u8, u8> { Ok(n) }\n";
    let main = "#[cfg(not(feature = \"strict\"))]\nmod lax;\n#[cfg(feature = \"strict\")]\nmod strict;\n\
        mod always;\n#[cfg(not(feature = \"strict\"))]\nuse lax::*;\n#[cfg(feature = \"strict\")]\nuse strict::*;\n\
        fn main() { let _ = (check(1), inner::check(2), always::check(3)); }\n";
    let files = [
        (
            "Cargo.toml",
            &*(manifest("twins") + "[features]\nstrict = []\n"),
        ),
        ("src/main.rs", main),
        ("src/lax.rs", &*format!("pub mod inner;\n{lax}")),
        ("src/lax/inner.rs", lax),
        ("src/always.rs", lax),
    ];
    let stderr = stderr(&cargo_mordant(&layout("module_twins", &files)));
    let found = stderr.matches("`check` never returns `Err`").count();
    assert!(found == 1 && stderr.contains("src/always.rs:1"), "{stderr}");
}

#[test]
fn closed_sets_join_the_values_of_each_target() {
    let main = "#[cfg(unix)]\nconst SEP: &str = \"/\";\n#[cfg(windows)]\nconst SEP: &str = \"|\";\n\
        #[cfg(unix)]\nconst BUSY: u8 = 1;\n#[cfg(windows)]\nconst BUSY: u8 = 2;\n\
        fn by_item(sep: &str, code: u8) -> bool { sep == \"/\" || code == 1 }\n\
        fn by_caller(os: &str) -> bool { os == \"unix\" }\n\
        fn on_one(mode: &str) -> bool { mode == \"a\" || mode.len() > 1 }\n\
        fn main() {\n    by_item(SEP, BUSY);\n    #[cfg(unix)]\n    by_caller(\"unix\");\n    \
        #[cfg(windows)]\n    let _ = (by_caller(\"nt\"), on_one(\"a\"), on_one(\"b\"));\n}\n";
    let root = workspace("closed_sets_targets", &[("src/main.rs", main)]);
    let both = [&LINUX[..], &["--target", "x86_64-pc-windows-msvc"]].concat();
    let out = stderr(&cargo_mordant_with(&root, &both, &[]));
    let found = ["sep", "code", "os", "mode"].map(|it| out.contains(&format!("`{it}` is only")));
    assert_eq!(found, [false, false, true, true], "{out}");
}

#[test]
fn closed_sets_leave_a_static_that_a_published_library_exports() {
    let lib = "use std::sync::atomic::{AtomicU8, Ordering::Relaxed};\n\
        pub static SHARED: AtomicU8 = AtomicU8::new(0);\nstatic OWN: AtomicU8 = AtomicU8::new(0);\n\
        pub fn set() -> bool {\n    SHARED.store(1, Relaxed);\n    OWN.store(1, Relaxed);\n    \
        SHARED.load(Relaxed) == 1 && OWN.load(Relaxed) == 1\n}\n";
    let root = workspace("closed_sets_static", &[("src/lib.rs", lib)]);
    let out = stderr(&cargo_mordant(&root));
    let found = ["SHARED", "OWN"].map(|it| out.contains(&format!("`{it}` is only")));
    assert_eq!(found, [false, true], "{out}");
}

#[test]
fn error_never_returned_leaves_what_a_feature_picks_in_another_crate() {
    let root = members(
        "picked_elsewhere",
        "pub fn lax() -> Result<u8, u8> { Ok(1) }\npub fn own() -> Result<u8, u8> { Ok(1) }\n",
        "#[cfg(not(feature = \"strict\"))]\nuse a::lax as check;\n\
         #[cfg(feature = \"strict\")]\nuse a::strict as check;\n\
         fn main() { let _ = (self::check(), a::own()); }\n",
    );
    fs::write(
        root.join("mordant.toml"),
        "[mordant]\nclosed-workspace = true\n",
    )
    .expect("config");
    let out = stderr(&cargo_mordant_with(&root, &LINUX, &[]));
    let found = ["lax", "own"].map(|it| out.contains(&format!("`{it}` never returns")));
    assert_eq!(found, [false, true], "{out}");
}

#[test]
fn workspace_lints_take_the_level_from_the_target_that_has_the_item() {
    let main = format!(
        "{DENY}#[cfg(unix)]\n#[allow(options_as_enum)]\nmod m {{\n{EITHER}}}\n\
         fn main() {{\n    #[cfg(unix)]\n    m::each();\n}}\n"
    );
    let root = workspace("world_cfg_allow", &[("src/main.rs", &main)]);
    let both = [&LINUX[..], &["--target", "x86_64-pc-windows-msvc"]].concat();
    let out = stderr(&cargo_mordant_with(&root, &both, &[]));
    assert!(!out.contains(EITHER_FOUND), "{out}");
}

#[test]
fn workspace_lints_obey_the_innermost_attribute() {
    for (outer, item, is_found) in [
        ("deny", "", true),
        ("allow", "", true),
        ("warn", "#[allow(warnings)]", false),
    ] {
        let main = format!(
            "#[{outer}(options_as_enum)]\nmod a {{\n#[warn(options_as_enum)]\npub mod b {{\n\
             {item}\n{EITHER}}}\n}}\nfn main() {{\n    a::b::each();\n}}\n"
        );
        let root = workspace("world_nested", &[("src/main.rs", &main)]);
        let out = stderr(&cargo_mordant(&root));
        assert_eq!(out.contains(EITHER_FOUND), is_found, "{main}\n{out}");
        assert_eq!(out.contains("reported by `options_as_enum`"), is_found);
    }
}

#[test]
fn a_file_of_two_crates_has_the_strictest_level_and_one_count() {
    let main = |level: &str| {
        format!(
            "#![{level}(options_as_enum)]\n#[path = \"../../../shared.rs\"]\nmod m;\n\
             fn main() {{\n    m::each();\n}}\n"
        )
    };
    let shared = |name, config, a: &str, b: &str| {
        let files = [
            ("shared.rs", EITHER),
            ("crates/a/src/main.rs", a),
            ("crates/b/src/main.rs", b),
        ];
        crates(name, config, &files)
    };
    let root = shared("world_shared", CLOSED, &main("allow"), &main("deny"));
    assert!(failure(&cargo_mordant(&root)).contains(EITHER_FOUND));
    let root = shared("world_once", MORDANT_TOML, &main("warn"), &main("warn"));
    stderr(&cargo_mordant_with(&root, &[], &WRITE));
    stderr(&cargo_mordant_with(&root, &["-p", "b"], &WRITE));
    let written = fs::read_to_string(root.join("mordant-baseline.toml")).expect("read it");
    assert_eq!(written.matches("options_as_enum").count(), 1, "{written}");
}

#[test]
fn a_baseline_write_replaces_the_count_of_a_build_script() {
    let build = format!("{EITHER}fn main() {{\n    each();\n}}\n");
    let old = "[\"demo (build script)\"]\n\"options_as_enum:build.rs\" = 5\n";
    let root = baseline_workspace("world_build", &[("src/lib.rs", ""), ("build.rs", &build)]);
    fs::write(root.join("mordant-baseline.toml"), old).expect("write the baseline");
    stderr(&cargo_mordant_with(&root, &[], &WRITE));
    let written = fs::read_to_string(root.join("mordant-baseline.toml")).expect("read it");
    assert_eq!(written, old.replace('5', "1"));
}

#[test]
fn workspace_lints_leave_what_unseen_code_can_build() {
    let both = |of: &str| format!("drop({of}::Either {{ a: Some(1), b: Some(1) }});");
    let main = |of: &str| format!("fn main() {{\n    {}\n}}\n", both(of));
    let lib = format!("{EITHER}#[unsafe(no_mangle)]\npub fn run() {{\n    each();\n}}\n");
    let files = [
        ("src/lib.rs", lib.as_str()),
        ("src/main.rs", &main("demo")),
        ("mordant.toml", CLOSED),
    ];
    let root = workspace("world_lib_only", &files);
    let out = stderr(&cargo_mordant_with(&root, &["--lib"], &[]));
    assert!(!out.contains(EITHER_FOUND), "{out}");

    let b = manifest("b") + "[build-dependencies]\na = { path = \"../a\" }\n";
    let files = [
        ("crates/a/src/lib.rs", lib.as_str()),
        ("crates/b/Cargo.toml", &b),
        ("crates/b/src/lib.rs", ""),
        ("crates/b/build.rs", &main("a")),
    ];
    let out = stderr(&cargo_mordant(&crates("world_build_dep", CLOSED, &files)));
    assert!(!out.contains(EITHER_FOUND), "{out}");

    for (predicate, is_found) in [
        ("cfg!(not(debug_assertions))", false),
        ("cfg!(windows)", true),
        ("cfg!(hardened)", false),
        ("HARDENED", false),
        ("HARDENED || WINDOWS", false),
        ("EITHER", false),
        ("WINDOWS", true),
        ("<u8 as Never>::EVER", true),
        ("<u8 as Never>::EITHER", true),
        ("<u16 as Never>::EVER", false),
        ("<u16 as Never>::EITHER", false),
        ("ever::<u8>()", false),
    ] {
        let main = format!(
            "{EITHER}const HARDENED: bool = cfg!(hardened);\nconst WINDOWS: bool = cfg!(windows);\n\
             const EITHER: bool = HARDENED || WINDOWS;\n\
             trait Never {{\n    const EVER: bool;\n    const EITHER: bool = Self::EVER;\n}}\n\
             impl Never for u16 {{\n    const EVER: bool = cfg!(hardened);\n}}\n\
             fn ever<T: Never>() -> bool {{\n    T::EVER || T::EITHER\n}}\n\
             impl Never for u8 {{\n    const EVER: bool = false;\n}}\n\
             fn main() {{\n    each();\n    if {predicate} {{\n        {}\n    }}\n}}\n",
            both("crate")
        );
        let root = workspace("world_cfg", &[("src/main.rs", &main)]);
        let out = stderr(&cargo_mordant_with(&root, &LINUX, &[]));
        assert_eq!(out.contains(EITHER_FOUND), is_found, "{predicate}: {out}");
    }
}

#[test]
fn workspace_lints_keep_an_enum_under_remapped_paths() {
    let lib = "pub enum E {\n    V { a: Option<u8>, b: Option<u8> },\n    W,\n}\n";
    let main = "fn main() {\n    drop(a::E::V { a: Some(1), b: None });\n    \
                drop(a::E::V { a: None, b: Some(1) });\n    drop(a::E::W);\n}\n";
    let root = members("world_remap", lib, main);
    fs::write(root.join("mordant.toml"), CLOSED).expect("write the config");
    let flags = [("RUSTFLAGS", "--remap-path-prefix=a=elsewhere")];
    let out = stderr(&cargo_mordant_with(&root, &["--workspace"], &flags));
    assert!(out.contains("of `E::V` hold one state"), "{out}");
}

#[test]
fn facts_that_are_cut_short_are_an_error() {
    let root = workspace("world_cut", &[("src/main.rs", MAIN)]);
    stderr(&cargo_mordant(&root));
    for file in fs::read_dir(root.join("target/mordant/world")).expect("list the facts") {
        let path = file.expect("a file of facts").path();
        let bytes = fs::read(&path).expect("read the facts");
        fs::write(&path, &bytes[..bytes.len() / 2]).expect("cut the facts");
    }
    let out = failure(&cargo_mordant(&root));
    assert!(out.contains("`src/main.rs` left no record"), "{out}");
}

#[test]
fn examples_of_one_name_belong_to_their_own_packages() {
    let example = format!("{EITHER}fn main() {{\n    each();\n}}\n");
    let entry =
        |of: &str| format!("[\"e (bin e)\"]\n\"options_as_enum:crates/{of}/examples/e.rs\" = 1\n");
    let files = [
        ("crates/a/examples/e.rs", example.as_str()),
        ("crates/b/examples/e.rs", &example),
        ("crates/a/own.toml", &entry("a")),
        ("crates/b/own.toml", &entry("b")),
    ];
    let config = format!("{CLOSED}baseline = \"own.toml\"\n");
    let root = crates("world_examples", &config, &files);
    let out = stderr(&cargo_mordant_with(&root, &["--examples"], &[]));
    assert!(!out.contains(EITHER_FOUND), "{out}");
}

#[test]
fn workspace_lints_report_private_types_of_a_selected_member() {
    let lib = format!("{DENY}mod m {{\n{EITHER}}}\npub fn run() {{\n    m::each();\n}}\n");
    let root = members("world_private", &lib, "fn main() {\n    a::run();\n}\n");
    let out = failure(&cargo_mordant_with(&root, &["-p", "a"], &[]));
    assert!(out.contains(EITHER_FOUND), "{out}");
}

#[test]
fn a_build_script_finding_is_placed_in_a_crlf_file_outside_the_package() {
    let shared = format!("{}{EITHER}", "//\n".repeat(40)).replace('\n', "\r\n");
    let build = "#[path = \"../b/shared.rs\"]\nmod m;\nfn main() {\n    m::each();\n}\n";
    let files = [
        ("crates/a/src/lib.rs", ""),
        ("crates/a/build.rs", build),
        ("crates/b/src/lib.rs", ""),
        ("crates/b/shared.rs", &shared),
    ];
    let out = stderr(&cargo_mordant(&crates("world_crlf", CLOSED, &files)));
    let place = (out.lines().skip_while(|it| !it.contains(EITHER_FOUND))).nth(1);
    assert!(
        place.is_some_and(|it| it.ends_with("shared.rs:42:9")),
        "{out}"
    );
}

#[test]
fn the_old_name_disables_a_lint_and_a_write_keeps_its_entries() {
    let root = flags("world_renamed", "");
    let config =
        format!("{MORDANT_TOML}closed-workspace = true\ndisabled = [\"parallel_bools\"]\n");
    let old = "[a]\n\"bool_cluster:a/src/lib.rs\" = 3\n";
    fs::write(root.join("mordant.toml"), config).expect("write the config");
    fs::write(root.join("mordant-baseline.toml"), old).expect("write the baseline");
    let out = stderr(&cargo_mordant_with(&root, &LINUX, &WRITE));
    assert!(out.contains("renamed to `bool_cluster`"), "{out}");
    let written = fs::read_to_string(root.join("mordant-baseline.toml")).expect("read it");
    assert_eq!(written, old);
}

const DENY_STALE: &str = "--deny-stale-baseline";

fn stale_workspace(name: &str, main: &str, baseline: &str) -> PathBuf {
    let files = [
        ("src/main.rs", main),
        ("mordant.toml", MORDANT_TOML),
        ("mordant-baseline.toml", baseline),
    ];
    workspace(name, &files)
}

fn stderr_failed(out: &Output, code: i32) -> String {
    let stderr = String::from_utf8_lossy(&out.stderr).into_owned();
    assert_eq!(out.status.code(), Some(code), "{stderr}");
    stderr
}

#[test]
fn a_stale_baseline_fails_when_asked_and_can_be_lowered() {
    let main = format!("{EITHER}fn main() {{\n    each();\n    \"1\".parse::<u8>().ok();\n}}\n");
    let exact = "[\"demo (bin demo)\"]\n\"discarded_error:src/main.rs\" = 1\n\
                 \"options_as_enum:src/main.rs\" = 1\n";
    let stale = "[\"demo (bin demo)\"]\n\"options_as_enum:src/main.rs\" = 2\n\
                 \"discarded_error:src/gone.rs\" = 1\n\"discarded_error:src/main.rs\" = 4\n\n\
                 [deleted]\n\"no_such_lint:src/main.rs\" = 1\n";
    let root = stale_workspace("stale_baseline", &main, stale);
    stderr(&cargo_mordant(&root));
    // Nothing is compiled again, so the counts are the recorded ones.
    let out = stderr_failed(&cargo_mordant_with(&root, &[DENY_STALE], &[]), 101);
    for expected in [
        "error: mordant: `options_as_enum:src/main.rs` went down from 2 to 1",
        "--> mordant-baseline.toml:2:1",
        "error: mordant: `discarded_error:src/gone.rs` went down from 1 to 0",
        "help: remove this line",
        "error: mordant: `discarded_error:src/main.rs` went down from 4 to 1",
        "help: lower it to 1",
        "--> mordant-baseline.toml:7:1",
        "error: mordant: the baseline allows 6 finding(s) that are gone",
    ] {
        assert!(out.contains(expected), "{expected}\n{out}");
    }
    let out = stderr(&cargo_mordant_with(&root, &["--lower-baseline"], &[]));
    assert!(out.contains("took 6 finding(s) out"), "{out}");
    let lowered = fs::read_to_string(root.join("mordant-baseline.toml")).expect("the baseline");
    assert_eq!(lowered, exact);
    stderr(&cargo_mordant_with(&root, &[DENY_STALE], &[]));
}

#[test]
fn a_baseline_can_be_a_directory_with_a_file_for_each_entry() {
    let discards = |n| "    \"1\".parse::<u8>().ok();\n".repeat(n);
    let main = |n| format!("{EITHER}fn main() {{\n    each();\n{}}}\n", discards(n));
    let files = [
        ("src/main.rs", &*main(2)),
        ("mordant.toml", "[mordant]\nbaseline = \"known\"\n"),
    ];
    let root = workspace("baseline_directory", &files);
    fs::create_dir(root.join("known")).expect("make the directory");
    let write = [("MORDANT_BASELINE_WRITE", "1"), ("TMPDIR", "missing")];
    stderr(&cargo_mordant_with(&root, &[], &write));
    let discarded = root.join("known/discarded_error/src.main.rs.toml");
    let options = root.join("known/options_as_enum/src.main.rs.toml");
    let text = |n| format!("[\"demo (bin demo)\"]\n\"discarded_error:src/main.rs\" = {n}\n");
    assert_eq!(fs::read_to_string(&discarded).ok(), Some(text(2)));
    assert!(options.exists() && root.join("known/.keep").exists());
    fs::write(root.join("known/README.md"), "kept").expect("write a note");
    stderr(&cargo_mordant_with(&root, &[DENY_STALE], &[]));

    // An edit of one file is seen without a change to the code.
    fs::write(&discarded, text(1)).expect("lower the count");
    let out = stderr_over(&cargo_mordant(&root));
    assert!(out.contains("and the baseline allows 1"), "{out}");
    fs::write(&discarded, text(3)).expect("raise the count");
    let out = stderr_failed(&cargo_mordant_with(&root, &[DENY_STALE], &[]), 101);
    assert!(
        out.contains("--> known/discarded_error/src.main.rs.toml:2:1"),
        "{out}"
    );
    stderr(&cargo_mordant_with(&root, &["--lower-baseline"], &[]));
    assert_eq!(fs::read_to_string(&discarded).ok(), Some(text(2)));

    fs::write(root.join("src/main.rs"), main(0)).expect("fix the findings");
    let out = stderr_failed(&cargo_mordant_with(&root, &[DENY_STALE], &[]), 101);
    assert!(out.contains("help: remove this file"), "{out}");
    stderr(&cargo_mordant_with(&root, &["--lower-baseline"], &[]));
    assert!(!root.join("known/discarded_error").exists());
    assert!(options.exists() && root.join("known/README.md").exists());
    fs::remove_file(&options).expect("remove an entry");
    stderr_over(&cargo_mordant(&root));
}

#[test]
fn a_baseline_file_needs_no_extension() {
    let files = [
        ("src/main.rs", MAIN),
        ("mordant.toml", "[mordant]\nbaseline = \"known\"\n"),
    ];
    let root = workspace("baseline_without_extension", &files);
    let write = [("MORDANT_BASELINE_WRITE", "1")];
    stderr(&cargo_mordant_with(&root, &[], &write));
    assert!(root.join("known").is_file());
    stderr(&cargo_mordant_with(&root, &[DENY_STALE], &[]));
}

#[test]
fn a_baseline_is_exact_at_the_largest_count_of_any_target() {
    let main = "fn main() {\n    \"1\".parse::<u8>().ok();\n    #[cfg(windows)]\n    \
                \"2\".parse::<u8>().ok();\n}\n";
    let baseline = "[\"demo (bin demo)\"]\n\"discarded_error:src/main.rs\" = 2\n";
    let root = stale_workspace("stale_targets", main, baseline);
    let linux = [&LINUX[..], &[DENY_STALE]].concat();
    let both = [&linux[..], &["--target", "x86_64-pc-windows-msvc"]].concat();
    stderr(&cargo_mordant_with(&root, &both, &[]));
    let out = stderr_failed(&cargo_mordant_with(&root, &linux, &[]), 101);
    assert!(out.contains("went down from 2 to 1"), "{out}");
}

#[test]
fn lowering_the_baseline_never_raises_it() {
    let baseline = "[\"demo (bin demo)\"]\n\"discarded_error:src/gone.rs\" = 1\n";
    let main = "fn main() {\n    \"1\".parse::<u8>().ok();\n}\n";
    let root = stale_workspace("stale_and_over", main, baseline);
    stderr_over(&cargo_mordant_with(&root, &["--lower-baseline"], &[]));
    let lowered = fs::read_to_string(root.join("mordant-baseline.toml")).expect("the baseline");
    assert_eq!(lowered, "");
}

#[test]
fn a_stale_baseline_is_not_judged_by_a_part_of_the_workspace() {
    let baseline = "[demo]\n\"discarded_error:src/lib.rs\" = 1\n";
    let root = stale_workspace("stale_partial", "fn main() {}\n", baseline);
    fs::write(root.join("src/lib.rs"), "").expect("write the library");
    let out = cargo_mordant_with(&root, &["--lib", "--lower-baseline"], &[]);
    let out = stderr_failed(&out, 1);
    assert!(out.contains("need a run over the whole workspace"), "{out}");
    let kept = fs::read_to_string(root.join("mordant-baseline.toml")).expect("the baseline");
    assert_eq!(kept, baseline);
}

#[test]
fn a_baseline_that_does_not_parse_is_left_alone() {
    let baseline = "<<<<<<< HEAD\n[demo]\n\"discarded_error:src/gone.rs\" = 1\n";
    let root = stale_workspace("stale_broken", "fn main() {}\n", baseline);
    for flag in [DENY_STALE, "--lower-baseline"] {
        let out = stderr_failed(&cargo_mordant_with(&root, &[flag], &[]), 101);
        assert!(out.contains("error: mordant: could not read `"), "{out}");
    }
    let kept = fs::read_to_string(root.join("mordant-baseline.toml")).expect("the baseline");
    assert_eq!(kept, baseline);
}

#[cfg(unix)]
#[test]
fn a_baseline_that_cannot_be_lowered_fails_the_run() {
    use std::os::unix::fs::PermissionsExt;
    let config = "[mordant]\nbaseline = \"tests/baseline.toml\"\n";
    let baseline = "[demo]\n\"discarded_error:src/gone.rs\" = 1\n";
    let files = [
        ("src/main.rs", "fn main() {}\n"),
        ("mordant.toml", config),
        ("tests/baseline.toml", baseline),
    ];
    let root = workspace("stale_read_only", &files);
    let set_mode = |mode| {
        fs::set_permissions(root.join("tests"), fs::Permissions::from_mode(mode)).expect("chmod")
    };
    set_mode(0o555);
    // Root writes whatever the mode says.
    if fs::write(root.join("tests/probe"), "").is_ok() {
        return;
    }
    let out = cargo_mordant_with(&root, &["--lower-baseline"], &[]);
    set_mode(0o755);
    let out = stderr_failed(&out, 101);
    assert!(out.contains("error: mordant: could not write `"), "{out}");
}

#[test]
fn the_entries_of_a_workspace_lint_that_is_off_are_not_stale() {
    let baseline = "[demo]\n\"options_as_enum:src/main.rs\" = 1\n";
    let root = stale_workspace("stale_disabled", "fn main() {}\n", baseline);
    let config = format!("{MORDANT_TOML}disabled = [\"options_as_enum\"]\n");
    fs::write(root.join("mordant.toml"), config).expect("write the configuration");
    stderr(&cargo_mordant_with(&root, &[DENY_STALE], &[]));
    stderr(&cargo_mordant_with(&root, &["--lower-baseline"], &[]));
    let kept = fs::read_to_string(root.join("mordant-baseline.toml")).expect("the baseline");
    assert_eq!(kept, baseline);
}

#[test]
fn an_allow_does_not_let_another_bool_lint_hold_on_one_target_alone() {
    let main = "#[derive(PartialEq)]\nenum Role {\n    Port,\n    Starboard,\n}\n\
                #[allow(unknown_lints, enum_collapsed_to_bool, bool_named_like_variant)]\n\
                fn side(is_port: bool) -> bool {\n    #[cfg(windows)]\n    \
                println!(\"{}\", if is_port { \"port\" } else { \"starboard\" });\n    is_port\n}\n\
                fn main() {\n    let roles = [Role::Port, Role::Starboard];\n    \
                side(roles[0] == Role::Port);\n}\n";
    let toml = "[mordant]\nopposite-names = [\"(port)/(starboard)\"]\n";
    let files = [("src/main.rs", main), ("mordant.toml", toml)];
    let root = workspace("world_allow_other_lint", &files);
    let windows = ["--target", "x86_64-pc-windows-msvc"];
    let alone = [&LINUX[..1], &windows].concat();
    let out = stderr(&cargo_mordant_with(&root, &alone, &[]));
    assert!(out.contains("stands for one of two things"), "{out}");
    let out = stderr(&cargo_mordant_with(
        &root,
        &[&LINUX[..], &windows].concat(),
        &[],
    ));
    assert!(!out.contains("`is_port`"), "{out}");
}

#[test]
fn copied_code_that_differs_between_targets_is_reported_once() {
    let steps = "    n = n.rotate_left(3) ^ std::hint::black_box(n);\n".repeat(60);
    let main = format!(
        "fn mix<const ON: bool>(mut n: u32) -> u32 {{\n    if ON {{\n        n = 1;\n    }}\n\
         {steps}    #[cfg(windows)]\n    let n = n.rotate_left(1);\n    n\n}}\n\
         fn main() {{\n    mix::<true>(1);\n    mix::<false>(1);\n}}\n"
    );
    let config = "[mordant]\ncopied-code-min-statements = 100\n";
    let files = [("src/main.rs", &main[..]), ("mordant.toml", config)];
    let root = workspace("world_copies_once", &files);
    let both = [&LINUX[..], &["--target", "x86_64-pc-windows-msvc"]].concat();
    let out = stderr(&cargo_mordant_with(&root, &both, &[]));
    assert_eq!(out.matches("`ON` makes the compiler").count(), 1, "{out}");
}

#[test]
fn copied_code_whose_largest_owner_differs_between_targets_is_reported_once() {
    let step = "    n = n.rotate_left(3) ^ std::hint::black_box(n);\n";
    let (steps, more) = (step.repeat(60), step.repeat(20));
    let main = format!(
        "fn mix<const ON: bool>(mut n: u32) -> u32 {{\n    if ON {{\n        n = 1;\n    }}\n\
         {steps}    #[cfg(windows)]\n    {{\n{more}}}\n    end::<ON>(n)\n}}\n\
         fn end<const ON: bool>(mut n: u32) -> u32 {{\n\
         {steps}    #[cfg(unix)]\n    {{\n{more}}}\n    n\n}}\n\
         fn main() {{\n    mix::<true>(1);\n    mix::<false>(1);\n}}\n"
    );
    let config = "[mordant]\ncopied-code-min-statements = 100\n";
    let files = [("src/main.rs", &main[..]), ("mordant.toml", config)];
    let root = workspace("world_copies_owner_once", &files);
    let both = [&LINUX[..], &["--target", "x86_64-pc-windows-msvc"]].concat();
    let out = stderr(&cargo_mordant_with(&root, &both, &[]));
    assert_eq!(out.matches("`ON` makes the compiler").count(), 1, "{out}");
}

#[test]
fn a_bool_lint_that_one_target_allows_is_reported_for_the_other() {
    let main = "#[cfg_attr(windows, allow(unknown_lints, bool_picks_one_of_two))]\n\
                fn side(is_server: bool) -> &'static str {\n    \
                if is_server { \"server\" } else { \"client\" }\n}\n\
                fn main() {\n    side(std::env::args().count() > 1);\n}\n";
    let root = workspace("world_allow_one_target", &[("src/main.rs", main)]);
    let both = [&LINUX[..], &["--target", "x86_64-pc-windows-msvc"]].concat();
    let out = stderr(&cargo_mordant_with(&root, &both, &[]));
    assert!(out.contains("stands for one of two things"), "{out}");
}

/// The world of `main` on Linux, as the keys in `config` describe it.
fn world_of(name: &str, main: &str, config: &str) -> (World, Config) {
    let toml = format!("[mordant]\n{}", config.replace("[[", "[[mordant."));
    let root = workspace(name, &[("src/main.rs", main), ("mordant.toml", &toml)]);
    stderr(&cargo_mordant_with(&root, &LINUX, &[]));
    let files = fs::read_dir(root.join("target/mordant/world")).expect("list the records");
    let units = (files.flatten().map(|it| it.path()))
        .filter(|it| it.extension().is_some_and(|it| it == "facts"))
        .map(|it| fs::read(it).expect("read a record"));
    let mut world = (World::load(units.collect(), |_| false).next()).expect("one target");
    let config: Config = toml::from_str(config).expect("the keys of the workspace lints");
    world.foreign = config.foreign();
    (world, config)
}

const CALLS: &str = include_str!("fixtures/calls.rs");

const CALLS_CONFIG: &str = r#"
reentry-points = ["run_script", "!barrier"]
foreign-callback-runners = ["each_now", "each_in", "each_with", "each_corked"]

[[foreign-calls]]
from = "close_socket"
to = ["on_close"]
"#;

#[test]
fn the_call_graph_gets_to_a_reentry_point_from_yes_and_not_from_no() {
    let (world, config) = world_of("calls_reentry", CALLS, CALLS_CONFIG);
    let reentry = Reentry::new(&world, &config.reentry_points);
    let (mut checked, mut wrong) = (0, Vec::new());
    for func in world.funcs() {
        let name = world.name(func.def);
        if name.starts_with("yes_") || name.starts_with("no_") {
            checked += 1;
            let body = world.body(func.def).expect("a body");
            let mut blocks = 0..body.blocks.len() as u32;
            let answers = [
                reentry.from(func.def),
                blocks.any(|it| reentry.at(&world, func.def, it)),
            ];
            if answers != [name.starts_with("yes_"); 2] {
                wrong.push((name, answers, reentry.show_way(&world, func.def)));
            }
        }
    }
    assert_eq!(wrong, []);
    let declared = CALLS.matches("fn yes_").count() + CALLS.matches("fn no_").count();
    assert_eq!(checked, declared);
    let way = reentry.show_way(&world, world.find("demo::yes_two_calls")[0]);
    assert_eq!(
        way,
        "`demo::yes_two_calls` → `demo::yes_direct` → `demo::run_script`"
    );
}

#[test]
fn the_call_graph_needs_the_foreign_keys_to_see_through_foreign_code() {
    let (world, config) = world_of("calls_no_keys", CALLS, "reentry-points = \"run_script\"");
    let reentry = Reentry::new(&world, &config.reentry_points);
    let gets_there = |name| reentry.from(world.find(name)[0]);
    assert!(!gets_there("demo::yes_foreign_runner"));
    assert!(!gets_there("demo::yes_foreign_call"));
    assert!(gets_there("demo::no_barrier"));
}

#[test]
fn the_call_graph_knows_what_is_handed_over_and_what_fields_hold() {
    let (world, _) = world_of("calls_given", CALLS, CALLS_CONFIG);
    let calls = world.calls();
    let names = |all: &[Instance]| {
        let mut names: Vec<_> = (all.iter().map(|&it| world.name(calls.def_of(it)))).collect();
        names.sort_unstable();
        names
    };
    let given = calls.given_to(world.find("demo::each_later")[0]);
    assert_eq!(names(given), ["from_drop", "script_callback"]);
    let held: Vec<_> = (calls.in_fields())
        .map(|(field, held)| (world.field_path(field), names(held)))
        .filter(|it| it.0.contains("Hook"))
        .collect();
    assert_eq!(held.len(), 2, "{held:?}");
    assert!(held.contains(&("demo::ScriptHook::run".into(), vec!["run_script"])));
    assert!(held.contains(&("demo::QuietHook::run".into(), vec!["quiet"])));
    let cycles = calls.cycles(|_| true);
    assert!(cycles.iter().any(|it| names(it) == ["even", "odd"]));
    let cycles = calls.cycles(|it| it.edge != Edge::Value && !it.is_passed_in);
    let is_nested = |it: &&str| ["next", "run", "beside"].contains(it);
    assert!(!cycles.iter().any(|it| names(it).iter().any(is_nested)));
}

#[test]
fn the_call_graph_answers_for_a_function_a_block_and_a_type() {
    let (world, config) = world_of("calls_answers", CALLS, CALLS_CONFIG);
    let (calls, def) = (world.calls(), |path| world.find(path)[0]);
    let names = |all: &[(Def, Edge)]| -> Vec<_> { all.iter().map(|it| world.path(it.0)).collect() };
    let script = "<demo::Script as demo::Job>::go";
    assert_eq!(names(calls.callees(def(script))), ["demo::run_script"]);
    assert_eq!(names(&calls.entered(def(script), 0)), ["demo::run_script"]);
    let body = world.body(def("demo::generic")).expect("a body");
    let Term::Call { callee, .. } = &body.block(0).term else {
        panic!("{}", world.show_body(&body));
    };
    assert!(names(&world.targets(callee)).contains(&script));
    assert!(calls.calls_indirectly(def("demo::yes_field")));
    assert!(!calls.calls_indirectly(def("demo::yes_direct")));

    let goal = def("demo::run_script");
    let next = calls.reaching([goal], |_, _, _| true);
    assert_eq!(next[&def("demo::yes_two_calls")], def("demo::yes_direct"));
    assert!(!next.contains_key(&def("demo::no_call")));
    let way = (calls.reach([goal], |_| true)).way_at(&world, def("demo::yes_two_calls"), 0);
    assert_eq!(way, Some(vec![def("demo::yes_direct"), goal]));

    let reentry = Reentry::new(&world, &config.reentry_points);
    let at_a_block = |path| {
        let blocks = world.body(def(path)).expect("a body").blocks.len() as u32;
        (0..blocks).any(|it| reentry.at(&world, def(path), it))
    };
    assert!(!at_a_block("demo::barrier"));
    for path in ["demo::check", "demo::forever"] {
        assert!(at_a_block(path) && !reentry.from(def(path)), "{path}");
    }
    let in_drop =
        |path| reentry.in_drop(&world, world.body(def(path)).expect("a body").locals[1].ty);
    assert!(in_drop("demo::yes_drop_of_a_field"));
    assert!(!in_drop("demo::no_manually_drop"));
}

#[test]
fn patterns_find_what_they_match() {
    let (world, _) = world_of("calls_patterns", CALLS, "");
    for (pattern, one_of_them) in [
        ("run_script", "demo::run_script"),
        ("demo::run_script", "demo::run_script"),
        ("yes_*", "demo::yes_direct"),
        ("yes_*_calls", "demo::yes_two_calls"),
        ("*_callback", "demo::script_callback"),
        ("*", "demo::odd"),
        ("Job::*", "<demo::Script as demo::Job>::go"),
        ("Job::go", "<demo::Quiet as demo::Job>::go"),
        ("Script::go", "<demo::Script as demo::Job>::go"),
        ("demo::Script::g*", "<demo::Script as demo::Job>::go"),
        ("demo::inner::**", "demo::inner::deep::leaf"),
        ("demo::inn**", "demo::inner::deep::leaf"),
        ("demo::Script::**", "<demo::Script as demo::Job>::go"),
        ("**", "demo::odd"),
        ("std::mem::drop", "core::mem::drop"),
        ("std::mem::**", "core::mem::drop"),
        (
            "a_name_longer_than_a_key_2",
            "demo::a_name_longer_than_a_key_2",
        ),
    ] {
        let patterns = Patterns::new(&[pattern]);
        let found = patterns.find(&world);
        for def in world.defs() {
            let path = world.path(def);
            assert_eq!(
                found.contains(&def),
                patterns.matches(path),
                "{pattern} {path}"
            );
        }
        let has_it = found.iter().any(|&it| world.path(it) == one_of_them);
        assert!(has_it, "{pattern} {one_of_them}");
    }
    let patterns = Patterns::new(&["!odd", "even"]);
    let paths =
        |it: &Patterns| -> Vec<_> { (it.find(&world).iter().map(|&it| world.path(it))).collect() };
    assert_eq!(paths(&patterns), ["demo::even"]);
    assert_eq!(paths(&patterns.negated()), ["demo::odd"]);
    assert!(patterns.negated().negated().is_empty());
}

#[test]
fn a_pattern_of_another_type_is_refused_with_what_is_expected() {
    let error = toml::from_str::<Config>("cell-types = 5").expect_err("a number");
    let error = error.to_string();
    assert!(error.contains("a string or a list of strings"), "{error}");
}

#[test]
fn a_helper_that_borrows_a_large_constant_is_still_seen_through() {
    let main = "const TABLE: [u8; 100] = [1; 100];\n\
                struct Door {\n    is_open: bool,\n    is_closed: bool,\n}\n\
                fn set(door: &mut Door, to: bool) {\n    std::hint::black_box(&TABLE);\n    \
                door.is_open = to;\n    door.is_closed = !to;\n}\n\
                fn main() {\n    let mut door = Door { is_open: true, is_closed: false };\n    \
                set(&mut door, false);\n    if door.is_open || door.is_closed {\n        \
                set(&mut door, true);\n    }\n}\n";
    let (world, _) = world_of("promoted_table", main, "");
    let body = world.body(world.find("demo::set")[0]).expect("a body");
    assert!(body.promoted.is_empty());
}

#[test]
fn compressible_embed_takes_the_level_of_each_file() {
    let main = "#[deny(compressible_embed)]\nstatic A: &str = include_str!(\"a.txt\");\n\
                static B: &str = include_str!(\"b.txt\");\nfn main() {\n    print!(\"{A}{B}\");\n}\n";
    let (a, b) = ("small\n".repeat(1000), "large\n".repeat(2000));
    let files = [("src/main.rs", main), ("src/a.txt", &a), ("src/b.txt", &b)];
    let out = cargo_mordant(&workspace("embed_levels", &files));
    let stderr = String::from_utf8_lossy(&out.stderr);
    assert!(stderr.contains("error: the 2 files"), "{stderr}");
    assert!(stderr.contains("warning: the 2 files"), "{stderr}");
}

#[test]
fn a_disabled_lint_is_silent_while_the_other_lint_of_its_pass_runs() {
    let main = "static A: &str = include_str!(\"a.txt\");\n\
                static B: [&str; 1000] = [\"b\"; 1000];\nfn main() {\n    print!(\"{A}{B:?}\");\n}\n";
    let lints = ["compressible_embed", "wide_table"];
    for off in lints {
        let config = format!("[mordant]\ndisabled = [\"{off}\"]\n");
        let text = "text\n".repeat(3000);
        let files = [
            ("src/main.rs", main),
            ("src/a.txt", &text),
            ("mordant.toml", &config),
        ];
        let out = stderr(&cargo_mordant(&workspace("one_of_two_disabled", &files)));
        let found = lints.map(|it| out.contains(&format!("#[warn({it})]")));
        assert_eq!(found, lints.map(|it| it != off), "{out}");
    }
}

/// Without `core`, so that the other target needs nothing installed.
const TWO_TARGETS: &str = r#"#![feature(no_core, lang_items, auto_traits)]
#![no_core]
#![allow(internal_features)]

#[lang = "pointee_sized"]
pub trait PointeeSized {}
#[lang = "meta_sized"]
pub trait MetaSized: PointeeSized {}
#[lang = "sized"]
pub trait Sized: MetaSized {}
#[lang = "copy"]
pub trait Copy {}
#[lang = "legacy_receiver"]
pub trait Receiver {}
#[lang = "freeze"]
pub unsafe auto trait Freeze {}
#[lang = "unpin"]
pub auto trait Unpin {}
impl<T: PointeeSized> Receiver for &mut T {}

pub struct PollReader(bool);
pub struct PortReader(bool);

impl PollReader {
    pub fn pause(&mut self) {
        self.0 = true;
    }
}

impl PortReader {
    pub fn pause(&mut self) {
        self.0 = true;
    }

    pub fn arm(&mut self) {
        self.0 = false;
    }
}

pub struct Stream {
    #[cfg(unix)]
    reader: PollReader,
    #[cfg(windows)]
    reader: PortReader,
}

impl Stream {
    pub fn on_full(&mut self) {
        #[cfg(windows)]
        self.reader.pause();
    }

    pub fn on_open(&mut self) {
        #[cfg(windows)]
        self.reader.arm();
    }
}
"#;

#[test]
fn one_sided_call_compares_the_targets() {
    let root = workspace("one_sided_call", &[("src/lib.rs", TWO_TARGETS)]);
    let targets = [
        "--target",
        "x86_64-unknown-linux-gnu",
        "--target",
        "x86_64-pc-windows-msvc",
    ];
    let stderr = stderr(&cargo_mordant_with(&root, &targets, &[]));
    assert!(
        stderr.contains("is left out on x86_64-unknown-linux-gnu"),
        "{stderr}"
    );
    assert!(!stderr.contains("reader.arm()"), "{stderr}");
}

#[test]
fn forgotten_field_sees_a_tree_that_another_member_rebuilds() {
    let each = |text: &str| -> String {
        let one = |it: char| text.replace('X', &it.to_string());
        ('A'..='J').map(one).collect()
    };
    let nodes = each("pub struct X { pub a: u8, pub b: u8, pub marked: bool }\n");
    let tree = format!("{nodes}pub enum Node {{ {} }}", each("X(Box<X>), "));
    let parse = each(
        "pub fn oneX(n: u8) -> tree::X { tree::X { a: n, b: n, marked: n > 1 } }\n\
         pub fn twoX(n: u8) -> tree::X { tree::X { a: n, b: 0, marked: n > 2 } }\n",
    );
    let swap = each(
        "pub fn swapX(it: &tree::X) -> tree::X { tree::X { a: it.b, b: it.a, marked: it.marked } }\n",
    );
    let user = |name| manifest(name) + "[dependencies]\ntree = { path = \"../tree\" }\n";
    let root = layout(
        "rebuilt_tree",
        &[
            (
                "Cargo.toml",
                "[workspace]\nmembers = [\"tree\", \"parse\", \"swap\"]\n",
            ),
            ("tree/Cargo.toml", &manifest("tree")),
            ("tree/src/lib.rs", &tree),
            ("parse/Cargo.toml", &user("parse")),
            ("parse/src/lib.rs", &parse),
            ("swap/Cargo.toml", &user("swap")),
            ("swap/src/lib.rs", &swap.replacen("it.marked", "false", 1)),
        ],
    );
    let stderr = stderr(&cargo_mordant_with(&root, &["--workspace"], &[]));
    assert!(stderr.contains("reads most of `A`"), "{stderr}");
    assert!(!stderr.contains("reads most of `B`"), "{stderr}");
}

const LINUX_AND_WINDOWS: [&str; 4] = [
    "--target",
    "x86_64-unknown-linux-gnu",
    "--target",
    "x86_64-pc-windows-msvc",
];

#[test]
fn never_read_asks_the_target_that_reads_new_memory() {
    let main = "struct Arena;\nimpl Arena {\n    fn alloc(&self, len: usize) -> &mut [u8] {\n        \
                vec![0; len].leak()\n    }\n}\nfn main() {\n    let arena = Arena;\n    \
                let buf = arena.alloc(1);\n    buf[0] = 1;\n    #[cfg(windows)]\n    \
                if std::env::args().len() > 1 {\n        println!(\"{}\", buf[0]);\n    }\n}\n";
    let root = workspace("new_memory_two_targets", &[("src/main.rs", main)]);
    let out = stderr(&cargo_mordant_with(&root, &LINUX_AND_WINDOWS, &[]));
    assert!(!out.contains("is new memory"), "{out}");
}

#[test]
fn never_read_does_not_depend_on_the_order_of_the_targets() {
    for (here, there) in [("unix", "windows"), ("windows", "unix")] {
        let main = format!(
            "#![allow(dead_code)]\n#[cfg({here})]\nmod here {{\n    pub struct Opts {{\n        \
             pub fd: usize,\n    }}\n    pub fn run(n: usize) {{\n        \
             let _opts = Opts {{ fd: n }};\n    }}\n}}\n#[cfg({there})]\nmod here {{\n    \
             pub struct Sock {{\n        pub fd: usize,\n    }}\n    pub fn run(n: usize) {{\n        \
             let sock = Sock {{ fd: n }};\n        println!(\"{{}}\", sock.fd);\n    }}\n}}\n\
             fn main() {{\n    here::run(std::env::args().len());\n}}\n"
        );
        let root = workspace(&format!("order_{here}"), &[("src/main.rs", &main)]);
        let out = stderr(&cargo_mordant_with(&root, &LINUX_AND_WINDOWS, &[]));
        assert!(out.contains("`Opts.fd` is set"), "{here}: {out}");
    }
}

#[test]
fn never_read_only_counts_the_uncompiled_files_that_git_tracks() {
    let main = "pub struct Opts {\n    pub fd: usize,\n}\nfn run(n: usize) {\n    \
                let _opts = Opts { fd: n };\n}\nfn main() {\n    run(std::env::args().len());\n}\n";
    let other = "fn read(it: &Opts) -> usize {\n    it.fd\n}\n";
    let root = workspace(
        "untracked",
        &[("src/main.rs", main), ("src/other.rs", other)],
    );
    let git = |args: &[&str]| {
        let status = Command::new("git").args(args).current_dir(&root).status();
        assert!(status.expect("run git").success());
    };
    let is_reported = || stderr(&cargo_mordant(&root)).contains("`Opts.fd` is set");
    assert!(!is_reported(), "without git, every file counts");
    git(&["init", "-q"]);
    git(&["add", "Cargo.toml", "src/main.rs"]);
    assert!(is_reported());
    git(&["add", "src/other.rs"]);
    assert!(!is_reported());
}
