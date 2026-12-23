//! `cargo mordant prove`: `cargo check` with the `#[mordant::..]` attributes type-checked by rustc
//! and proved by the driver.
//!
//! Proofs need the bodies of callees, so std and the dependencies are checked with their MIR kept
//! and not inlined. std is built once per toolchain and target into its own sysroot, with the three
//! crates that the attributes need.

use std::collections::BTreeSet;
use std::env;
use std::ffi::{OsStr, OsString};
use std::fs;
use std::hash::{DefaultHasher, Hash, Hasher};
use std::io::{self, BufRead, BufReader};
use std::path::{self, Path, PathBuf};
use std::process::{Command, ExitCode, ExitStatus, Stdio};
use std::slice;

use mordant_prove::solver_version;
use serde_json::Value as Json;

use crate::{Metadata, Output, exit_code, fail, option_value, option_values, protocol};

mod callers;

/// Embedded, so that an installed binary needs no checkout.
#[cfg_attr(mordant, allow(compressible_embed, reason = "a few pages of text"))]
const SOURCES: &[(&str, &str)] = &[
    (
        "attributes/Cargo.toml",
        include_str!("../../../attributes/Cargo.toml"),
    ),
    (
        "attributes/src/lib.rs",
        include_str!("../../../attributes/src/lib.rs"),
    ),
    (
        "ghost/Cargo.toml",
        // Cargo builds a proc macro only for a crate that depends on it.
        concat!(
            include_str!("../../../ghost/Cargo.toml"),
            "[dependencies]\nmordant_attributes = { path = \"../attributes\" }\n"
        ),
    ),
    (
        "ghost/src/lib.rs",
        include_str!("../../../ghost/src/lib.rs"),
    ),
    (
        "model/Cargo.toml",
        include_str!("../../../model/Cargo.toml"),
    ),
    (
        "model/src/arrays.rs",
        include_str!("../../../model/src/arrays.rs"),
    ),
    (
        "model/src/lib.rs",
        include_str!("../../../model/src/lib.rs"),
    ),
    (
        "Cargo.toml",
        "[workspace]\nmembers = [\"ghost\", \"model\", \"attributes\"]\nresolver = \"3\"\n\n[profile.release]\npanic = \"abort\"\n",
    ),
];

pub struct Toolchain<'a> {
    pub cargo: &'a OsStr,
    pub rustc: &'a Path,
    pub driver: &'a Path,
}

pub fn run(tools: &Toolchain<'_>, meta: &Metadata, mut args: Vec<OsString>) -> ExitCode {
    let solver = find_solver().unwrap_or_default();
    let version = match Command::new(&solver).arg("--version").output() {
        Ok(out) if out.status.success() => String::from_utf8_lossy(&out.stdout).trim().to_string(),
        _ => return fail("could not run z3. Put it in PATH or set MORDANT_Z3 to its path"),
    };
    if !version.split(' ').any(|it| it == solver_version()) {
        return fail(format_args!(
            "`prove` needs z3 {}, but found {version}",
            solver_version()
        ));
    }
    if option_value(&args, "--target-dir").is_some() {
        return fail("`prove` doesn't take `--target-dir`. Set CARGO_TARGET_DIR");
    }
    let mut target = match &option_values(&args, "--target")[..] {
        [target] => target.to_os_string(),
        [] => {
            let Some(target) = default_target(tools.cargo, &args) else {
                return fail("`build.target` names several targets. Pass one with `--target`");
            };
            // With an explicit target, build scripts keep the toolchain's own standard library.
            args.extend(["--target".into(), target.clone()]);
            target
        }
        _ => return fail("`prove` accepts one `--target` per run"),
    };
    if target == "host-tuple" {
        target = env!("MORDANT_HOST").into();
    } else if Path::new(&target)
        .extension()
        .is_some_and(|it| it == "json")
    {
        return fail("`prove` doesn't support targets in JSON files yet");
    }
    let picks = |arg: &OsString| {
        let arg = arg.to_string_lossy();
        (["-p", "--package", "--exclude"].iter()).any(|it| arg.starts_with(it))
    };
    let all_members = !args.iter().any(picks);
    if all_members && !args.iter().any(|a| a == "--workspace" || a == "--all") {
        let before = args.len();
        args.extend(with_clauses(meta).flat_map(|name| ["-p", name].map(OsString::from)));
        if args.len() == before {
            return fail(
                "no workspace member has `#![register_tool(mordant)]`, so there is nothing to prove",
            );
        }
    }
    if !args.iter().any(|a| a == "--release" || a == "-r")
        && option_value(&args, "--profile").is_none()
    {
        args.push("--release".into());
    }

    let output = Output::take(&mut args);

    let home = meta.target_directory.join("mordant").join("proof");
    let cargo = || {
        let mut command = Command::new(tools.cargo);
        command
            .arg("check")
            .env("RUSTC", tools.rustc)
            .env("RUSTC_WRAPPER", tools.driver)
            .env(protocol::PROOF_ENV, &version)
            .env_remove(protocol::PROOF_BASE_ENV);
        command
    };
    // The driver compares the paths of crates, which rustc resolves.
    let configs = option_values(&args, "--config");
    let base = match base(cargo(), &configs, &home, &target).and_then(fs::canonicalize) {
        Ok(base) => base,
        Err(err) => {
            return fail(format_args!(
                "could not build the standard library and support crates for `prove`: {err}"
            ));
        }
    };
    let whole_workspace = callers::workspace_args(meta, &args);
    // Cargo runs rustc in another directory.
    let smt_dir = env::var_os(protocol::PROOF_SMT_ENV).and_then(|it| path::absolute(it).ok());
    let child = cargo()
        // A configured build directory would be shared with normal builds.
        .env("CARGO_BUILD_BUILD_DIR", base.with_extension("check"))
        .arg("--target-dir")
        .arg(base.with_extension("check"))
        // Enables the features that the whole workspace needs, whichever members are selected.
        .args(["-Zfeature-unification", "--config"])
        .arg("resolver.feature-unification='workspace'")
        .args(whole_workspace.as_ref().unwrap_or(&args))
        .env("RUSTC_WORKSPACE_WRAPPER", tools.driver)
        .env(protocol::PROOF_SOLVER_ENV, solver)
        .env(protocol::PROOF_UNPUBLISHED_ENV, callers::unpublished(meta))
        .env(protocol::PROOF_BASE_ENV, &base)
        .envs(smt_dir.map(|it| (protocol::PROOF_SMT_ENV, it)))
        .arg(format!("--message-format={}", output.for_cargo()))
        .stdout(Stdio::piped())
        .spawn();
    let mut child = match child {
        Ok(child) => child,
        Err(err) => return fail(format_args!("could not run cargo: {err}")),
    };
    // Cargo names each unit of this run, also those that it doesn't compile again.
    let (mut records, mut unreadable) = (callers::Records::default(), None);
    for line in (child.stdout.take().into_iter()).flat_map(|it| BufReader::new(it).lines()) {
        let line = line.unwrap_or_default();
        let message = serde_json::from_str(&line).unwrap_or_default();
        unreadable = records.add(&message).err().or(unreadable);
        if matches!(output, Output::Json(_)) {
            println!("{line}");
        }
    }
    let status = child.wait();
    if !status.as_ref().is_ok_and(ExitStatus::success) {
        return exit_code(status, "cargo");
    }
    if let Some(err) = unreadable.or_else(|| {
        records
            .check_coverage(meta, whole_workspace.is_some())
            .err()
    }) {
        return fail(err);
    }
    if records.sources.is_empty() {
        return fail("this run checked no crate that registers the tool, so nothing was proved");
    }
    if all_members {
        let unread = files_except(meta, &records.sources, |line| {
            line.contains("mordant::") || records.macros.iter().any(|it| line.contains(it))
        });
        if let Some(file) = unread.first() {
            return fail(format_args!(
                "{} file(s) with attributes weren't compiled or checked, such as {}",
                unread.len(),
                file.display()
            ));
        }
    }
    ExitCode::SUCCESS
}

/// As an absolute path, because cached results are tied to the file.
fn find_solver() -> Option<PathBuf> {
    let default = || format!("z3{}", env::consts::EXE_SUFFIX).into();
    let name = PathBuf::from(env::var_os(protocol::PROOF_SOLVER_ENV).unwrap_or_else(default));
    if name.components().count() > 1 {
        return path::absolute(name).ok();
    }
    let path = env::var_os("PATH")?;
    let mut files = env::split_paths(&path).map(|it| it.join(&name));
    path::absolute(files.find(|it| it.is_file())?).ok()
}

fn config_get(cargo: &OsStr, configs: &[&OsStr]) -> Command {
    let mut get = Command::new(cargo);
    for config in configs {
        get.arg("--config").arg(config);
    }
    get.args(["-Zunstable-options", "config", "get"]);
    get
}

/// What `cargo check` would build for.
fn default_target(cargo: &OsStr, args: &[OsString]) -> Option<OsString> {
    let mut get = config_get(cargo, &option_values(args, "--config"));
    let out = get.args(["build.target", "--format=json-value"]).output();
    let set: Option<Json> = out
        .ok()
        .and_then(|it| serde_json::from_slice(&it.stdout).ok());
    let set = set.unwrap_or_else(|| "host-tuple".into());
    let [target] = set.as_array().map_or(slice::from_ref(&set), Vec::as_slice) else {
        return None;
    };
    target.as_str().map(OsString::from)
}

/// The files of members, other than these, with a line of code that passes the test.
fn files_except(
    meta: &Metadata,
    read: &BTreeSet<PathBuf>,
    test: impl Fn(&str) -> bool,
) -> BTreeSet<PathBuf> {
    let targets = meta.packages.iter().flat_map(|it| &it.targets);
    let members = (meta.packages.iter().map(|it| &it.manifest_path))
        .chain(targets.map(|it| &it.src_path))
        .filter_map(|it| it.parent());
    let dependencies = meta.packages.iter().flat_map(|it| &it.dependencies);
    let mut paths: BTreeSet<PathBuf> = members
        .chain(dependencies.filter_map(|it| it.path.as_deref()))
        .filter_map(|it| it.canonicalize().ok())
        .collect();
    let built = meta.target_directory.canonicalize().ok();
    let has = |line: &str| line.split("//").next().is_some_and(&test);
    let mut unread = BTreeSet::new();
    while let Some(path) = paths.pop_first() {
        if path.extension().is_some_and(|it| it == "rs") && !path.is_dir() {
            if !read.contains(&path)
                && fs::read(&path).is_ok_and(|it| String::from_utf8_lossy(&it).lines().any(has))
            {
                unread.insert(path);
            }
        } else if Some(&path) != built.as_ref() && !path.is_symlink() {
            let entries = fs::read_dir(path).into_iter().flatten().flatten();
            paths.extend(entries.map(|it| it.path()));
        }
    }
    unread
}

fn registers(root: &Path) -> bool {
    fs::read_to_string(root).is_ok_and(|it| it.contains(protocol::REGISTER_TOOL))
}

/// The members with a root file that contains `register_tool`.
fn with_clauses(meta: &Metadata) -> impl Iterator<Item = &str> {
    (meta.packages.iter())
        .filter(|it| it.targets.iter().any(|it| registers(&it.src_path)))
        .map(|it| it.name.as_str())
}

/// What cargo takes the flags and the profile from, other than the manifests.
fn settings(cargo: &OsStr, configs: &[&OsStr]) -> io::Result<impl Hash> {
    let merged = config_get(cargo, configs).arg("--format=json").output()?;
    if !merged.status.success() {
        return Err(io::Error::other(String::from_utf8_lossy(&merged.stderr)));
    }
    let merged: Json = serde_json::from_slice(&merged.stdout)?;
    let tables = ["build", "env", "profile", "target", "unstable"];
    let prefixes = tables.map(|it| format!("CARGO_{}_", it.to_uppercase()));
    let matters = |name: &OsStr| {
        let name = name.to_string_lossy();
        name.ends_with("RUSTFLAGS") || prefixes.iter().any(|it| name.starts_with(it))
    };
    let variables: BTreeSet<_> = env::vars_os().filter(|it| matters(&it.0)).collect();
    Ok((tables.map(|it| merged[it].to_string()), variables))
}

/// Removed on drop, unless it was renamed.
struct Unfinished(PathBuf);

impl Drop for Unfinished {
    fn drop(&mut self) {
        _ = fs::remove_dir_all(&self.0);
    }
}

/// Builds the sysroot, named by a hash of its inputs. It is renamed into place when complete.
fn base(
    mut cargo: Command,
    configs: &[&OsStr],
    home: &Path,
    target: &OsStr,
) -> io::Result<PathBuf> {
    let mut hasher = DefaultHasher::new();
    (protocol::MIR_FLAGS, env!("MORDANT_RUSTC_VERSION")).hash(&mut hasher);
    settings(cargo.get_program(), configs)?.hash(&mut hasher);
    // Cargo does not track the flags that the driver adds.
    let source = home.join(format!("source-{:016x}", hasher.finish()));
    (SOURCES, target).hash(&mut hasher);
    let base = home.join(format!("base-{:016x}", hasher.finish()));
    if base.is_dir() {
        return Ok(base);
    }
    for (path, text) in SOURCES {
        let path = source.join(path);
        fs::create_dir_all(path.parent().unwrap_or(&source))?;
        if fs::read_to_string(&path).ok().as_deref() != Some(text) {
            fs::write(path, text)?;
        }
    }
    for config in configs {
        cargo.arg("--config").arg(config);
    }
    // Cargo looks for its configuration from the current directory, as for the workspace.
    let built = cargo
        .args(["-q", "-p", "mordant_ghost", "-p", "mordant_model"])
        .args(["--config", "build.warnings='allow'"])
        .args(["--release", "-Zbuild-std=std,panic_abort"])
        .arg("--message-format=json-render-diagnostics")
        .arg("--target")
        .arg(target)
        .arg("--manifest-path")
        .arg(source.join("Cargo.toml"))
        .arg("--target-dir")
        .arg(source.join("target"))
        .env("CARGO_BUILD_BUILD_DIR", source.join("target"))
        .stderr(Stdio::inherit())
        .output()?;
    if !built.status.success() {
        return Err(io::Error::other(
            "cargo exited with an error. Check that the rust-src component is installed",
        ));
    }

    let part = Unfinished(home.join(format!("part-{}", std::process::id())));
    // A run that was killed may have had the same id.
    if part.0.exists() {
        fs::remove_dir_all(&part.0)?;
    }
    let (crates, library) = (
        part.0.join("crates"),
        part.0.join("lib/rustlib").join(target).join("lib"),
    );
    fs::create_dir_all(&crates)?;
    fs::create_dir_all(&library)?;
    for line in String::from_utf8_lossy(&built.stdout).lines() {
        let message: Json = serde_json::from_str(line).unwrap_or_default();
        let name = message["target"]["name"].as_str().unwrap_or_default();
        if message["reason"] != "compiler-artifact" || name.starts_with("build-script") {
            continue;
        }
        let files = message["filenames"].as_array().into_iter().flatten();
        for file in files.filter_map(Json::as_str).map(Path::new) {
            let into = if name.starts_with("mordant_") {
                &crates
            } else {
                &library
            };
            fs::copy(file, into.join(file.file_name().unwrap_or_default()))?;
        }
    }
    match fs::rename(&part.0, &base) {
        // A concurrent run created it first.
        Err(_) if base.is_dir() => Ok(base),
        renamed => renamed.map(|()| base),
    }
}
