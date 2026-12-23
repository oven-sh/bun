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
use std::io::{BufRead, BufReader};
use std::path::{self, Path, PathBuf};
use std::process::{Command, ExitCode, ExitStatus, Stdio};
use std::slice;

use mordant_prove::solver_version;
use serde_json::Value as Json;

use crate::{Metadata, Output, exit_code, option_value, option_values, protocol};

mod callers;
mod error;

pub use error::Error;
use error::SysrootError;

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
];

/// Where the build that ships gets std from. It decides what std does, such as whether a `Mutex` can
/// be poisoned.
#[derive(Hash)]
enum Std {
    /// It unwinds, and neither the flags nor the profile of the build apply to it.
    Prebuilt,
    FromSource {
        options: Vec<OsString>,
    },
}

impl Std {
    /// Cargo must not build std again for the workspace.
    fn take(args: &mut Vec<OsString>) -> Std {
        let starts = |arg: &OsString, with| arg.to_string_lossy().starts_with(with);
        let all = args.extract_if(.., |it| starts(it, "-Zbuild-std"));
        let (mut options, crates): (Vec<_>, Vec<_>) =
            all.partition(|it| starts(it, "-Zbuild-std-features"));
        if crates.is_empty() {
            return Std::Prebuilt;
        }
        let profile = option_value(args, "--profile").unwrap_or("release".as_ref());
        options.extend(["--profile".into(), profile.into()]);
        Std::FromSource { options }
    }

    fn manifest(&self, meta: &Metadata) -> Result<String, SysrootError> {
        let mut manifest: toml::Table = match self {
            Std::Prebuilt => toml::toml! {
                cargo-features = ["profile-rustflags"]
                [profile.prebuilt]
                inherits = "release"
                panic = "unwind"
                rustflags = []
                package.panic_abort.rustflags = ["-Cpanic=abort"]
            },
            Std::FromSource { .. } => {
                fs::read_to_string(meta.workspace_root.join("Cargo.toml"))?.parse()?
            }
        };
        manifest.retain(|key, _| matches!(key, "cargo-features" | "profile"));
        manifest.extend(toml::toml! {
            [workspace]
            members = ["ghost", "model", "attributes"]
            resolver = "3"
        });
        Ok(manifest.to_string())
    }

    fn configure(&self, cargo: &mut Command) {
        match self {
            Std::Prebuilt => cargo
                .args(["--profile", "prebuilt"])
                .arg("-Zbuild-std-features=panic-unwind,backtrace,default")
                .env("CARGO_ENCODED_RUSTFLAGS", "-Cdebug-assertions=off"),
            Std::FromSource { options } => cargo.args(options),
        };
    }
}

pub struct Toolchain<'a> {
    pub cargo: &'a OsStr,
    pub rustc: &'a Path,
    pub driver: &'a Path,
}

pub fn run(
    tools: &Toolchain<'_>,
    meta: &Metadata,
    mut args: Vec<OsString>,
) -> Result<ExitCode, Error> {
    let solver = find_solver().unwrap_or_default();
    let version = match Command::new(&solver).arg("--version").output() {
        Ok(out) if out.status.success() => String::from_utf8_lossy(&out.stdout).trim().to_string(),
        _ => return Err(Error::NoSolver),
    };
    if !version.split(' ').any(|it| it == solver_version()) {
        return Err(Error::SolverVersion { found: version });
    }
    if option_value(&args, "--target-dir").is_some() {
        return Err(Error::TargetDir);
    }
    let mut target = match &option_values(&args, "--target")[..] {
        [target] => target.to_os_string(),
        [] => {
            let target = default_target(tools.cargo, &option_values(&args, "--config"))?;
            // With an explicit target, build scripts keep the toolchain's own standard library.
            args.extend(["--target".into(), target.clone()]);
            target
        }
        _ => return Err(Error::SeveralTargets),
    };
    if target == "host-tuple" {
        target = env!("MORDANT_HOST").into();
    } else if Path::new(&target)
        .extension()
        .is_some_and(|it| it == "json")
    {
        return Err(Error::JsonTarget);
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
            return Err(Error::NoMemberRegisters);
        }
    }
    if !args.iter().any(|a| a == "--release" || a == "-r")
        && option_value(&args, "--profile").is_none()
    {
        args.push("--release".into());
    }

    let output = Output::take(&mut args);
    let std = Std::take(&mut args);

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
    let base = base(cargo(), &configs, meta, &target, &std);
    let base = base.and_then(|it| Ok(fs::canonicalize(it)?));
    let base = base.map_err(Error::Sysroot)?;
    let whole_workspace = callers::workspace_args(meta, &args);
    // Cargo runs rustc in another directory.
    let smt_dir = env::var_os(protocol::PROOF_SMT_ENV).and_then(|it| path::absolute(it).ok());
    let mut child = cargo()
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
        .spawn()
        .map_err(Error::Cargo)?;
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
        return Ok(exit_code(status, "cargo"));
    }
    if let Some(err) = unreadable {
        return Err(err);
    }
    records.check_coverage(meta, whole_workspace.is_some())?;
    if records.sources.is_empty() {
        return Err(Error::NothingProved);
    }
    if all_members {
        let unread = files_except(meta, &records.sources, |line| {
            line.contains("mordant::") || records.macros.iter().any(|it| line.contains(it))
        });
        if let Some(first) = unread.first().cloned() {
            let count = unread.len();
            return Err(Error::UnreadFiles { count, first });
        }
    }
    Ok(ExitCode::SUCCESS)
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
fn default_target(cargo: &OsStr, configs: &[&OsStr]) -> Result<OsString, Error> {
    let get = |key| -> Option<Json> {
        let mut get = config_get(cargo, configs);
        serde_json::from_slice(&get.args([key, "--format=json-value"]).output().ok()?.stdout).ok()
    };
    if let Some(set) = get("build.target") {
        return match set.as_array().map_or(slice::from_ref(&set), Vec::as_slice) {
            [Json::String(target)] => Ok(target.into()),
            _ => Err(Error::SeveralConfiguredTargets),
        };
    }
    let has_flags = |(name, value): (OsString, OsString)| {
        let name = name.to_string_lossy();
        (name == "RUSTFLAGS" || name.starts_with("CARGO_") && name.ends_with("_RUSTFLAGS"))
            && !value.is_empty()
    };
    let mut tables = ["build", "target"].into_iter().filter_map(get);
    if env::vars_os().any(has_flags) || tables.any(|it| it.to_string().contains("\"rustflags\"")) {
        return Err(Error::FlagsWithoutTarget);
    }
    Ok("host-tuple".into())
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
fn settings(cargo: &OsStr, configs: &[&OsStr]) -> Result<impl Hash, SysrootError> {
    let merged = config_get(cargo, configs).arg("--format=json").output()?;
    if !merged.status.success() {
        let stderr = merged.stderr;
        return Err(SysrootError::ConfigRefused { stderr });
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
    meta: &Metadata,
    target: &OsStr,
    std: &Std,
) -> Result<PathBuf, SysrootError> {
    let home = meta.target_directory.join("mordant").join("proof");
    let manifest = std.manifest(meta)?;
    let mut hasher = DefaultHasher::new();
    (std, &manifest).hash(&mut hasher);
    (protocol::MIR_FLAGS, env!("MORDANT_RUSTC_VERSION")).hash(&mut hasher);
    settings(cargo.get_program(), configs)?.hash(&mut hasher);
    // Cargo does not track the flags that the driver adds.
    let source = home.join(format!("source-{:016x}", hasher.finish()));
    (SOURCES, target).hash(&mut hasher);
    let base = home.join(format!("base-{:016x}", hasher.finish()));
    if base.is_dir() {
        return Ok(base);
    }
    for &(path, text) in SOURCES.iter().chain([&("Cargo.toml", &*manifest)]) {
        let path = source.join(path);
        fs::create_dir_all(path.parent().unwrap_or(&source))?;
        if fs::read_to_string(&path).ok().as_deref() != Some(text) {
            fs::write(path, text)?;
        }
    }
    for config in configs {
        cargo.arg("--config").arg(config);
    }
    std.configure(&mut cargo);
    // Cargo looks for its configuration from the current directory, as for the workspace.
    let built = cargo
        .args(["-q", "-p", "mordant_ghost", "-p", "mordant_model"])
        .args(["--config", "build.warnings='allow'"])
        .arg("-Zbuild-std=std,panic_abort")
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
        return Err(SysrootError::Build);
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
        renamed => Ok(renamed.map(|()| base)?),
    }
}
