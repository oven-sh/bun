//! Runs `cargo mordant prove` over `ui_proof`. Each file there is a crate of one workspace, and
//! its diagnostics must match the `//~` comments on the lines that they point to.
//! `BLESS=1` rewrites the comments.

use std::collections::BTreeMap;
use std::ffi::OsStr;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Output};
use std::sync::{Mutex, PoisonError};
use std::time::UNIX_EPOCH;

use serde_json::Value as Json;

fn cases() -> Vec<PathBuf> {
    let directory = Path::new(env!("CARGO_MANIFEST_DIR")).join("ui_proof");
    let files = fs::read_dir(directory).expect("read ui_proof").flatten();
    let is_source = |it: &PathBuf| it.extension().is_some_and(|it| it == "rs");
    files.map(|it| it.path()).filter(is_source).collect()
}

/// Each file in a directory of `ui_proof` is a member that depends on the one before it.
fn cases_of_members() -> Vec<PathBuf> {
    let directory = Path::new(env!("CARGO_MANIFEST_DIR")).join("ui_proof");
    let entries = fs::read_dir(directory).expect("read ui_proof").flatten();
    entries
        .map(|it| it.path())
        .filter(|it| it.is_dir())
        .collect()
}

fn members(root: &Path, case: &Path) {
    let mut below = None;
    for member in ["below", "above", "top"] {
        let Ok(text) = fs::read_to_string(case.join(member).with_extension("rs")) else {
            break;
        };
        let own = format!("{}_{member}", name(case));
        let directory = root.join("cases").join(&own);
        package(&directory, &own, &text);
        if !text.contains("mordant::") {
            fs::write(directory.join(format!("{own}.rs")), text).expect("write the source");
        }
        let manifest = directory.join("Cargo.toml");
        let text = fs::read_to_string(&manifest).expect("read the manifest");
        let mut text = text.replace("[lib]", "publish = false\n[lib]");
        if let Some((alias, package)) = below.replace((member, own)) {
            text += &format!(
                "[dependencies]\n{alias} = {{ path = \"../{package}\", package = \"{package}\" }}\n"
            );
        }
        fs::write(manifest, text).expect("write the manifest");
    }
}

fn append(file: &Path, more: &str) {
    let text = fs::read_to_string(file).expect("read a file");
    fs::write(file, text + more).expect("write a file");
}

fn name(case: &Path) -> &str {
    let stem = case.file_stem().and_then(|it| it.to_str());
    stem.expect("the name of a case is text")
}

/// The crate attributes, added to the first line so that line numbers don't move.
const CRATE_ATTRIBUTES: &str =
    "#![feature(register_tool, stmt_expr_attributes)] #![register_tool(mordant)] ";

fn package(directory: &Path, name: &str, text: &str) {
    fs::create_dir_all(directory).expect("create a package");
    let text = format!("{CRATE_ATTRIBUTES}{text}");
    fs::write(directory.join(format!("{name}.rs")), text).expect("write the source");
    let manifest = format!(
        "[package]\nname = \"{name}\"\nversion = \"0.0.0\"\nedition = \"2024\"\n\n[lib]\npath = \"{name}.rs\"\n"
    );
    fs::write(directory.join("Cargo.toml"), manifest).expect("write a manifest");
}

fn workspace(directory: &str, panic: &str) -> PathBuf {
    let root = Path::new(env!("CARGO_TARGET_TMPDIR")).join(directory);
    let _ = fs::remove_dir_all(&root);
    fs::create_dir_all(&root).expect("create the workspace");
    let manifest = format!(
        "[workspace]\nmembers = [\"cases/*\"]\nresolver = \"3\"\n\n\
         [profile.release]\npanic = \"{panic}\"\n"
    );
    fs::write(root.join("Cargo.toml"), manifest).expect("write the manifest");
    root
}

fn workspace_of_cases(directory: &str) -> PathBuf {
    let root = workspace(directory, "abort");
    for case in cases() {
        let text = fs::read_to_string(&case).expect("read a case");
        package(&root.join("cases").join(name(&case)), name(&case), &text);
    }
    root
}

/// One run at a time, in one build directory, so that the standard library is checked once.
fn cargo_mordant(root: &Path, args: &[&str], env: Option<(&str, &OsStr)>) -> Output {
    static BUILD: Mutex<()> = Mutex::new(());
    let _build = BUILD.lock().unwrap_or_else(PoisonError::into_inner);
    let build = Path::new(env!("CARGO_TARGET_TMPDIR")).join("prove_build");
    Command::new(env!("CARGO_BIN_EXE_cargo-mordant"))
        .arg("mordant")
        .args(args)
        .current_dir(root)
        .env("CARGO_TARGET_DIR", build)
        .env_remove("MORDANT_TOML")
        .env_remove("MORDANT_RUSTFLAGS")
        .env_remove("MORDANT_BASELINE_WRITE")
        .envs(env)
        .output()
        .expect("run cargo-mordant")
}

fn stderr(out: &Output) -> String {
    String::from_utf8_lossy(&out.stderr).into_owned()
}

/// The source of a function whose `ensures` is true if `added` is 0.
fn rounding(by: u32, added: u32) -> String {
    format!(
        "#[mordant::ensures(result / {by} == n / {by})]\n\
         pub fn round(n: u32) -> u32 {{ (n / {by} + {added}).wrapping_mul({by}) }}\n"
    )
}

/// Each run lists these.
const ALWAYS_ASSUMED: [&str; 3] = [
    "assumed: unsafe code, assembly and C respect",
    "assumed: build scripts, procedural macros",
    "assumed: the process aborts",
];

/// The messages by crate and line. Line 0 is the crate.
type Said = BTreeMap<(String, u64), Vec<String>>;

/// Leaves out what varies by solver or nightly: counterexample values and notes about std.
fn said(out: &Output) -> Said {
    let text = |it: &Json| it.as_str().unwrap_or_default().replace('\n', " ");
    let each = |it: &Json| it.as_array().cloned().unwrap_or_default();
    let mut said = Said::new();
    for line in String::from_utf8_lossy(&out.stdout).lines() {
        let line: Json = serde_json::from_str(line).expect("cargo prints JSON");
        let message = &line["message"];
        let mut all = vec![match &*text(&message["level"]) {
            "error" => text(&message["message"]),
            "note" => format!("note: {}", text(&message["message"])),
            _ => continue,
        }];
        for note in each(&message["children"]) {
            let note = text(&note["message"]);
            let starts = |it| note.starts_with(it);
            let is_of_std = |it| note.contains(&format!("{it}::"));
            if starts("possible counterexample") {
                all.push("counterexample".into());
            } else if starts("trusted")
                || (starts("reached through") || starts("assumed"))
                    && !["core", "alloc", "std"].iter().any(is_of_std)
                    && !ALWAYS_ASSUMED.into_iter().any(starts)
            {
                all.push(note);
            }
        }
        for span in each(&message["spans"]) {
            let file = text(&span["file_name"]);
            if file.starts_with("cases/") {
                let line = span["line_start"].as_u64().expect("a line");
                let at = said.entry((name(file.as_ref()).into(), line)).or_default();
                if span["is_primary"] == true {
                    at.append(&mut all);
                }
                at.extend(span["label"].as_str().map(String::from));
            }
        }
        let of_crate = (text(&line["target"]["name"]), 0);
        said.entry(of_crate).or_default().append(&mut all);
    }
    said
}

/// What differs between the comments in the file and what was said about its crate.
fn difference(case: &Path, of: &str, said: &Said) -> String {
    let recorded = fs::read_to_string(case).expect("read a case");
    let at = |line| said.get(&(of.to_string(), line)).into_iter().flatten();
    let mut now = String::new();
    for (line, recorded) in (1..).zip(recorded.lines()) {
        let (code, was) = recorded.split_once("//~").unwrap_or((recorded, ""));
        // `BLESS` cannot accept that an error is gone.
        if !code.is_empty() && !was.is_empty() && at(line).next().is_none() {
            return format!("{of}: nothing is said about line {line} now\n");
        }
        now += code.trim_end();
        now.extend(at(line).map(|it| format!(" //~ {it}")));
        now += "\n";
    }
    now.truncate(now.trim_end().len() + 1);
    now.extend(at(0).map(|it| format!("//~ {it}\n")));
    if std::env::var_os("BLESS").is_some() {
        fs::write(case, now).expect("write what was said");
    } else if now != recorded {
        return format!("{of} now gives:\n{now}\n");
    }
    String::new()
}

#[test]
fn each_case_is_proved_or_refused_as_recorded() {
    let out = cargo_mordant(
        &workspace_of_cases("prove"),
        &["prove", "--keep-going", "--message-format=json"],
        None,
    );
    let said = said(&out);
    assert!(!said.is_empty(), "{}", stderr(&out));

    let mut differ = String::new();
    for case in cases() {
        let name = name(&case);
        // The file name fixes the expected result, so `BLESS` cannot change it.
        let is_refused = stderr(&out).contains(&format!("could not compile `{name}`"));
        let proved = format!("note: `{name}`: proved ");
        let mut all = said.iter().filter(|it| it.0.0 == name).flat_map(|it| it.1);
        let is_expected = match name.starts_with("proved_") {
            true => !is_refused && all.any(|it| it.starts_with(&proved)),
            false => is_refused && all.any(|it| !it.starts_with("note: ")),
        };
        if !is_expected {
            differ += &format!("{name} doesn't match its file name\n");
        }
        differ += &difference(&case, name, &said);
    }
    assert!(differ.is_empty(), "{differ}");
}

#[test]
fn normal_build_ignores_attributes() {
    let out = cargo_mordant(&workspace_of_cases("prove_plain"), &["--workspace"], None);
    assert!(out.status.success(), "{}", stderr(&out));
}

#[test]
fn an_edit_is_proved_again() {
    let root = workspace("prove_edit", "abort");
    for (added, is_proved) in [(0, true), (1, false), (0, true)] {
        package(&root.join("cases/edit"), "edit", &rounding(2, added));
        let out = cargo_mordant(&root, &["prove"], None);
        assert_eq!(out.status.success(), is_proved, "{}", stderr(&out));
        let is_listed = |it| stderr(&out).contains(it) == is_proved;
        assert!(ALWAYS_ASSUMED.into_iter().all(is_listed));
    }
}

#[test]
fn a_file_that_leaves_the_build_is_a_failure() {
    let root = workspace("prove_leaves", "abort");
    let case = root.join("cases/leaves");
    package(&case, "leaves", "#[cfg(feature = \"more\")]\npub mod more;");
    fs::write(case.join("more.rs"), rounding(2, 0)).expect("write the module");
    let manifest = fs::read_to_string(case.join("Cargo.toml")).expect("read the manifest");
    fs::write(
        case.join("Cargo.toml"),
        manifest + "\n[features]\nmore = []\n",
    )
    .expect("add a feature");
    let with = cargo_mordant(&root, &["prove", "--features", "more"], None);
    assert!(with.status.success(), "{}", stderr(&with));
    let without = cargo_mordant(&root, &["prove"], None);
    assert!(stderr(&without).contains("more.rs"), "{}", stderr(&without));
    assert!(!without.status.success());
}

#[test]
fn a_run_that_proves_nothing_is_a_failure() {
    let root = workspace("prove_nothing", "abort");
    package(&root.join("cases/nothing"), "nothing", &rounding(2, 0));
    let out = cargo_mordant(&root, &["prove", "--bins"], None);
    assert!(
        stderr(&out).contains("nothing was proved"),
        "{}",
        stderr(&out)
    );
    assert!(!out.status.success());
}

#[test]
fn a_build_script_cannot_register_the_tool() {
    let root = workspace("prove_script", "abort");
    package(&root.join("cases/script"), "script", &rounding(2, 0));
    let script =
        "#![cfg_attr(not(doc), feature(register_tool), register_tool(mordant))]\nfn main() {}";
    fs::write(root.join("cases/script/build.rs"), script).expect("write the build script");
    let out = cargo_mordant(&root, &["prove"], None);
    assert!(
        stderr(&out).contains("only checks workspace members"),
        "{}",
        stderr(&out)
    );
    assert!(!out.status.success());
}

#[test]
fn proof_uses_ensures_of_another_member() {
    let root = workspace("prove_members", "abort");
    for (gives, most, is_proved) in [(1, 9, true), (1, 3, false), (7, 9, false), (1, 9, true)] {
        let below = format!("#[mordant::ensures(result < 5)]\npub fn small() -> u8 {{ {gives} }}");
        let above = format!(
            "#[mordant::ensures(result < {most})]\npub fn calls() -> u8 {{ below::small() }}"
        );
        package(&root.join("cases/below"), "below", &below);
        package(&root.join("cases/above"), "above", &above);
        let manifest = root.join("cases/above/Cargo.toml");
        let text = fs::read_to_string(&manifest).expect("read the manifest");
        let text = text + "\n[dependencies]\nbelow.path = \"../below\"\n";
        fs::write(manifest, text).expect("write the manifest");
        let out = cargo_mordant(&root, &["prove", "-p", "above"], None);
        assert_eq!(out.status.success(), is_proved, "{}", stderr(&out));
    }
}

#[test]
fn callers_in_other_members_are_checked() {
    for case in cases_of_members() {
        let root = workspace(&format!("prove_{}", name(&case)), "abort");
        members(&root, &case);
        let lowest = format!("{}_below", name(&case));
        // A member with attributes is proved when it is selected.
        let above = fs::read_to_string(case.join("above.rs")).expect("read a member");
        let named = ["prove", "--message-format=json", "-p", &lowest];
        let named = (!above.contains("mordant::")).then_some(&named[..]);
        for args in named
            .into_iter()
            .chain([&["prove", "--message-format=json"][..]])
        {
            let out = cargo_mordant(&root, args, None);
            let is_proved = name(&case).starts_with("proved_");
            assert_eq!(out.status.success(), is_proved, "{}", stderr(&out));
            let mut said = said(&out);
            said.remove(&(lowest.clone(), 0));
            // Newer compilers print the name of the dependency.
            let each = said.values_mut().flatten();
            each.for_each(|it| *it = it.replace(&lowest, "below"));
            for member in fs::read_dir(&case).expect("read a case").flatten() {
                let of = format!("{}_{}", name(&case), name(&member.path()));
                assert_eq!(difference(&member.path(), &of, &said), "");
            }
        }
    }
}

#[test]
fn a_change_with_an_older_time_is_a_failure() {
    for file in ["older.rs", "build.rs"] {
        let root = workspace("prove_older", "abort");
        let case = root.join("cases/older");
        package(&case, "older", &rounding(2, 0));
        fs::write(case.join("build.rs"), "fn main() {}").expect("write the build script");
        for is_proved in [true, false] {
            let source = fs::File::options().write(true).open(case.join(file));
            (source.and_then(|it| it.set_modified(UNIX_EPOCH))).expect("set the time");
            let out = cargo_mordant(&root, &["prove"], None);
            assert_eq!(out.status.success(), is_proved, "{}", stderr(&out));
            append(&case.join(file), "\n");
        }
    }
}

#[test]
fn a_file_that_is_not_compiled_is_reported() {
    let root = workspace("prove_gated", "abort");
    let case = "proved_member_meets_requires";
    members(
        &root,
        &Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("ui_proof")
            .join(case),
    );
    let gated = root.join(format!("cases/{case}_above/gated.rs"));
    fs::write(gated, "fn zero() { below::half(0); }").expect("write the source");
    let out = cargo_mordant(&root, &["prove"], None);
    assert!(out.status.success(), "{}", stderr(&out));
    assert!(stderr(&out).contains("gated.rs isn't"), "{}", stderr(&out));
}

#[test]
fn a_dependent_that_can_be_published_is_refused() {
    let root = workspace("prove_published", "abort");
    let case = "proved_member_meets_requires";
    members(
        &root,
        &Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("ui_proof")
            .join(case),
    );
    let manifest = root.join(format!("cases/{case}_above/Cargo.toml"));
    let text = fs::read_to_string(&manifest).expect("read the manifest");
    let text = text.replace("publish = false\n", "");
    fs::write(
        manifest,
        text.replace("{ path", "{ version = \"0.0.0\", path"),
    )
    .expect("write it");
    let out = cargo_mordant(&root, &["prove"], None);
    assert!(stderr(&out).contains("could re-export"), "{}", stderr(&out));
}

#[test]
fn callers_behind_a_non_member_are_checked() {
    let cases = Path::new(env!("CARGO_MANIFEST_DIR")).join("ui_proof");
    for case in ["member_calls_through_reexport", "member_ignores_requires"] {
        let root = workspace("prove_outside", "abort");
        members(&root, &cases.join(case));
        let top = root.join("cases").join(format!("{case}_top"));
        if !top.exists() {
            package(&top, "top", "");
            let more = format!("[dependencies]\n{case}_above.path = \"../{case}_above\"\n");
            append(&top.join("Cargo.toml"), &more);
        }
        let manifest = fs::read_to_string(root.join("Cargo.toml")).expect("read the manifest");
        let exclude = format!("exclude = [\"cases/{case}_above\"]\nresolver");
        let manifest = manifest.replace("resolver", &exclude);
        fs::write(root.join("Cargo.toml"), manifest).expect("write the manifest");
        let out = cargo_mordant(&root, &["prove"], None);
        assert!(!out.status.success(), "{}", stderr(&out));
        let said = stderr(&out);
        let is_found = said.contains("may not hold") || said.contains("workspace members");
        assert!(is_found, "{said}");
    }
}

#[test]
fn a_module_cannot_leave_through_a_non_member() {
    for (publish, said) in [(true, "`top` could re-export"), (false, "Make it a member")] {
        let root = workspace("prove_module", "abort");
        let below = "pub mod it { #[mordant::requires(n > 0)] pub fn less(n: u8) -> u8 { n - 1 } }";
        package(&root.join("cases/below"), "below", below);
        package(&root.join("cases/top"), "top", "pub use outside::it;");
        package(&root.join("outside"), "outside", "");
        fs::write(root.join("outside/outside.rs"), "pub use below::it;").expect("write the source");
        for (of, from, to) in [
            ("", "resolver", "exclude = ['outside']\nresolver"),
            ("cases/below", "[lib]", "publish = false\n[lib]"),
            ("cases/top", "[lib]", &format!("publish = {publish}\n[lib]")),
        ] {
            let manifest = root.join(of).join("Cargo.toml");
            let text = fs::read_to_string(&manifest).expect("read the manifest");
            fs::write(manifest, text.replace(from, to)).expect("write the manifest");
        }
        for (of, on, path) in [
            ("outside", "below", "../cases/below"),
            ("cases/top", "outside", "../../outside"),
        ] {
            let more = format!("[dependencies]\n{on} = {{ path = '{path}', version = '0.0.0' }}");
            append(&root.join(of).join("Cargo.toml"), &more);
        }
        let out = cargo_mordant(&root, &["prove"], None);
        assert!(stderr(&out).contains(said), "{}", stderr(&out));
        assert!(!out.status.success());
    }
}

#[test]
fn a_host_build_does_not_count_as_checked() {
    let root = workspace("prove_host", "abort");
    let case = Path::new(env!("CARGO_MANIFEST_DIR")).join("ui_proof/member_ignores_requires");
    members(&root, &case);
    let user = root.join("cases/user");
    package(&user, "user", &rounding(2, 0));
    fs::write(user.join("build.rs"), "fn main() {}").expect("write the build script");
    let above = "member_ignores_requires_above";
    let more = format!("[build-dependencies]\n{above}.path = \"../{above}\"\n");
    append(&user.join("Cargo.toml"), &more);
    let out = cargo_mordant(&root, &["prove"], None);
    assert!(stderr(&out).contains("may not hold"), "{}", stderr(&out));
}

#[test]
fn debug_assertions_do_not_hide_attributes() {
    let root = workspace("prove_debug", "abort");
    append(&root.join("Cargo.toml"), "debug-assertions = true\n");
    let text = "#[mordant::requires(false)] #[mordant::decreases(of.0)] #[mordant::trusted(\"no\")]
        fn never(of: Box<(u8,)>) {}
        pub fn calls() { never(Box::new((0,))) }";
    package(&root.join("cases/debug"), "debug", text);
    let out = cargo_mordant(&root, &["prove"], None);
    assert!(stderr(&out).contains("wouldn't see"), "{}", stderr(&out));
}

#[test]
fn a_build_script_can_probe_the_compiler() {
    let root = workspace("prove_probe", "abort");
    let case = root.join("cases/probing");
    let text = "#[mordant::ensures(result)] pub fn failed() -> bool { cfg!(not(accepted)) }\n";
    package(&case, "probing", text);
    let script = r#"fn main() {
        let var = |name| std::env::var(name).unwrap();
        let mut probe = std::process::Command::new(var("RUSTC_WRAPPER"));
        probe.args([var("RUSTC_WORKSPACE_WRAPPER"), var("RUSTC")]);
        probe.args(["probe.rs", "--crate-type=lib", "--emit=metadata"]);
        probe.args(["--target", &var("TARGET"), "--out-dir", &var("OUT_DIR")]);
        if probe.status().unwrap().success() { println!("cargo::rustc-cfg=accepted") }
    }"#;
    fs::write(case.join("build.rs"), script).expect("write the build script");
    fs::write(case.join("probe.rs"), "#![feature(trait_alias)]").expect("write the probe");
    let out = cargo_mordant(&root, &["prove"], None);
    assert!(
        stderr(&out).contains("`ensures` may not hold"),
        "{}",
        stderr(&out)
    );
}

#[test]
fn manifest_lints_ignore_proof_modules() {
    let root = workspace("prove_lints", "abort");
    let text = "#[cfg(proof)] mod proof { pub fn unused() -> u8 { 0 } }\n";
    let case = root.join("cases/linted");
    package(&case, "linted", &format!("{text}{}", rounding(2, 0)));
    let lints = "[lints.rust]\ndead_code = \"deny\"\nunreachable_pub = \"deny\"\n";
    append(&case.join("Cargo.toml"), lints);
    let out = cargo_mordant(&root, &["prove"], None);
    assert!(out.status.success(), "{}", stderr(&out));
}

#[test]
fn another_crate_named_like_ours_is_refused() {
    let root = workspace("prove_impostor", "abort");
    let user = root.join("cases/user");
    package(&root.join("cases/other"), "mordant_model", "");
    package(&user, "user", "pub use renamed as _;");
    let more = "[dependencies]\nrenamed = { path = \"../other\", package = \"mordant_model\" }\n";
    append(&user.join("Cargo.toml"), more);
    package(&root.join("cases/own"), "alloc", &rounding(2, 0));
    let out = cargo_mordant(&root, &["prove", "--keep-going"], None);
    assert!(stderr(&out).contains("isn't the crate"), "{}", stderr(&out));
    assert!(stderr(&out).contains("is reserved"), "{}", stderr(&out));
}

#[test]
fn a_binary_is_checked_against_its_library() {
    let root = workspace("prove_binary", "abort");
    let case = Path::new(env!("CARGO_MANIFEST_DIR")).join("ui_proof/proved_member_meets_requires");
    members(&root, &case);
    let below = root.join("cases/proved_member_meets_requires_below");
    append(
        &below.join("Cargo.toml"),
        "[[bin]]\nname = \"tool\"\npath = \"main.rs\"\n",
    );
    for (n, is_proved) in [(1, true), (0, false)] {
        let text = format!("fn main() {{ proved_member_meets_requires_below::half({n}); }}");
        fs::write(below.join("main.rs"), text).expect("write the binary");
        let out = cargo_mordant(&root, &["prove", "--lib"], None);
        assert_eq!(out.status.success(), is_proved, "{}", stderr(&out));
    }
}

#[test]
fn a_profile_that_unwinds_is_refused() {
    let root = workspace("prove_unwind", "unwind");
    package(&root.join("cases/unwind"), "unwind", &rounding(2, 0));
    let out = cargo_mordant(&root, &["prove"], None);
    assert!(!out.status.success());
    assert!(stderr(&out).contains("unwinding"), "{}", stderr(&out));
}

#[test]
fn options_that_do_not_apply_are_refused() {
    let root = workspace("prove_options", "abort");
    package(&root.join("cases/options"), "options", &rounding(2, 0));
    for (option, said) in [
        ("--target-dir=other", "CARGO_TARGET_DIR"),
        ("--target=own.json", "JSON"),
        ("--fix", "no lint"),
        ("--lower-baseline", "no lint"),
        ("--deny-stale-baseline", "no lint"),
    ] {
        let out = cargo_mordant(&root, &["prove", option], None);
        assert!(stderr(&out).contains(said), "{}", stderr(&out));
        assert!(!out.status.success());
    }
    let out = cargo_mordant(&root, &["prove", "--target=host-tuple"], None);
    assert!(out.status.success(), "{}", stderr(&out));
}

#[test]
fn std_from_source_follows_the_profile() {
    let root = workspace("prove_std", "abort");
    let case = Path::new(env!("CARGO_MANIFEST_DIR")).join("ui_proof/prebuilt_std_poisons.rs");
    let text = fs::read_to_string(case).expect("read a case");
    package(&root.join("cases/locked"), "locked", &text);
    let out = cargo_mordant(
        &root,
        &["prove", "-Zbuild-std", "--target=host-tuple"],
        None,
    );
    assert!(out.status.success(), "{}", stderr(&out));
    let out = cargo_mordant(&root, &["prove", "-Z", "build-std"], None);
    assert!(stderr(&out).contains("one argument"), "{}", stderr(&out));
    assert!(!out.status.success());
}

#[test]
fn flags_without_a_target_are_refused() {
    let root = workspace("prove_host_flags", "abort");
    package(&root.join("cases/host"), "host", &rounding(2, 0));
    let config = [
        "--config",
        "target.'cfg(all())'.rustflags = ['--cfg=given']",
    ];
    for (args, env) in [
        (&config[..], None),
        (&[], Some(("RUSTFLAGS", "--cfg=given"))),
    ] {
        let mut prove = Command::new(env!("CARGO_BIN_EXE_cargo-mordant"));
        prove.arg("prove").args(args).current_dir(&root);
        let out = prove.env_remove("CARGO_BUILD_TARGET").envs(env).output();
        let out = out.expect("run cargo-mordant");
        assert!(
            stderr(&out).contains("without `--target`"),
            "{}",
            stderr(&out)
        );
        assert!(!out.status.success());
    }
}

#[test]
fn random_layouts_are_refused() {
    let root = workspace("prove_layouts", "abort");
    package(&root.join("cases/layouts"), "layouts", &rounding(2, 0));
    let manifest = fs::read_to_string(root.join("Cargo.toml")).expect("read the manifest");
    let manifest = format!(
        "cargo-features = [\"profile-rustflags\"]\n{manifest}rustflags = [\"-Zrandomize-layout\"]\n"
    );
    fs::write(root.join("Cargo.toml"), manifest).expect("write the manifest");
    let out = cargo_mordant(&root, &["prove"], None);
    assert!(stderr(&out).contains("layouts differ"), "{}", stderr(&out));
    assert!(!out.status.success());
}

/// rustc refuses to mix crates that differ in this flag.
#[cfg(target_arch = "x86_64")]
#[test]
fn configured_flags_reach_the_standard_library() {
    let root = workspace("prove_flags", "abort");
    package(&root.join("cases/flags"), "flags", &rounding(2, 0));
    let flags = "build.rustflags = ['-Zretpoline']";
    let prove = ["prove", "-Zbuild-std", "--target=host-tuple"];
    let without = cargo_mordant(&root, &prove, None);
    let by_option = cargo_mordant(&root, &[&prove[..], &["--config", flags]].concat(), None);
    fs::create_dir(root.join(".cargo")).expect("create a folder");
    fs::write(root.join(".cargo/config.toml"), flags).expect("write the configuration");
    let by_file = cargo_mordant(&root, &prove, None);
    for out in [without, by_option, by_file] {
        assert!(out.status.success(), "{}", stderr(&out));
    }
}

#[test]
fn queries_are_kept_after_a_run_that_passed() {
    let root = workspace("prove_queries", "abort");
    package(&root.join("cases/queries"), "queries", &rounding(2, 0));
    for env in [None, Some(("MORDANT_SMT_DIR", "kept".as_ref()))] {
        let out = cargo_mordant(&root, &["prove"], env);
        assert!(out.status.success(), "{}", stderr(&out));
    }
    let crates = fs::read_dir(root.join("kept")).expect("read the folder");
    let files = crates.flat_map(|it| fs::read_dir(it.expect("read an entry").path()));
    assert_eq!(files.flatten().count(), 1);
}

#[test]
fn no_solver_is_a_failure() {
    let root = workspace("prove_no_solver", "abort");
    package(&root.join("cases/none"), "none", &rounding(2, 0));
    let out = cargo_mordant(
        &root,
        &["prove"],
        Some(("MORDANT_Z3", "./missing".as_ref())),
    );
    assert!(!out.status.success());
    assert!(
        stderr(&out).contains("could not run z3"),
        "{}",
        stderr(&out)
    );
}

#[cfg(unix)]
#[test]
fn silent_solver_is_a_failure() {
    use std::os::unix::fs::PermissionsExt;

    let root = workspace("prove_no_answer", "abort");
    package(&root.join("cases/silent"), "silent", &rounding(6, 0));
    // The result that this run caches isn't valid for another solver.
    let out = cargo_mordant(&root, &["prove"], None);
    assert!(out.status.success(), "{}", stderr(&out));
    let solver = root.join("solver");
    let real = std::env::var("MORDANT_Z3").unwrap_or_else(|_| "z3".into());
    let script = format!("#!/bin/sh\n[ $1 != --version ] || exec '{real}' $1\necho unknown\n");
    fs::write(&solver, script).expect("write the solver");
    fs::set_permissions(&solver, fs::Permissions::from_mode(0o755)).expect("let it run");
    let out = cargo_mordant(&root, &["prove"], Some(("MORDANT_Z3", solver.as_ref())));
    assert!(!out.status.success());
    let said = stderr(&out);
    assert!(said.contains("z3 failed"), "{said}");
}
