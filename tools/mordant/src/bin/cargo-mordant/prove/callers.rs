//! A `requires` on a public function has to be satisfied by every crate that can call it, also
//! through patches and crates that aren't members. So proving it means checking the workspace.

use std::collections::{BTreeMap, BTreeSet};
use std::ffi::{OsStr, OsString};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::{env, fs};

use serde_json::Value as Json;

use super::Error;
use crate::protocol::record;
use crate::{Metadata, Package, Target, extra_filename, option_values};

const SELECTIONS: [&str; 13] = [
    "--lib",
    "--bin",
    "--bins",
    "--example",
    "--examples",
    "--test",
    "--tests",
    "--bench",
    "--benches",
    "--all-targets",
    "--exclude",
    "--workspace",
    "--all",
];

/// The arguments for the whole workspace, if a selected member can export a `requires`.
pub fn workspace_args(meta: &Metadata, args: &[OsString]) -> Option<Vec<OsString>> {
    let mut selected = selected(meta, args);
    selected
        .any(|it| is_unpublished(it) && it.targets.iter().any(|it| super::registers(&it.src_path)))
        .then(|| [without(args, &SELECTIONS), vec!["--workspace".into()]].concat())
}

/// The directories of the members that can't be published.
pub fn unpublished(meta: &Metadata) -> OsString {
    let members = meta.packages.iter().filter(|it| is_unpublished(it));
    env::join_paths(members.filter_map(|it| it.manifest_path.parent())).unwrap_or_default()
}

/// The record is named like the metadata. A DLL has no `lib` prefix, and comes with other files.
fn record_of_macro(message: &Json, file: &Path) -> PathBuf {
    let name = message["target"]["name"].as_str().unwrap_or_default();
    let name = name.replace('-', "_");
    let extra = extra_filename(message).unwrap_or_default();
    file.with_file_name(format!("lib{name}{extra}.{}", record::EXTENSION))
}

fn is_unpublished(package: &Package) -> bool {
    package.publish.as_ref().is_some_and(Vec::is_empty)
}

/// All members, unless the arguments select members by name only.
fn selected<'a>(meta: &'a Metadata, args: &[OsString]) -> impl Iterator<Item = &'a Package> {
    let names = [option_values(args, "-p"), option_values(args, "--package")].concat();
    let is_member = |name: &OsStr| meta.packages.iter().any(|it| *it.name == *name);
    let selects = |arg: &&OsString| {
        let arg = arg.to_string_lossy();
        (["-p", "--package", "--workspace"].iter()).any(|it| arg.starts_with(it)) || arg == "--all"
    };
    let only_member_names =
        args.iter().filter(selects).count() == names.len() && names.iter().copied().all(is_member);
    (meta.packages.iter())
        .filter(move |it| !only_member_names || names.iter().any(|name| *it.name == **name))
}

/// Removes the options and their values.
fn without(args: &[OsString], options: &[&str]) -> Vec<OsString> {
    let mut kept = Vec::new();
    let mut args = args.iter().peekable();
    while let Some(arg) = args.next() {
        let text = arg.to_string_lossy();
        if !options.contains(&text.split('=').next().unwrap_or_default()) {
            kept.push(arg.clone());
        } else {
            args.next_if(|it| !it.to_string_lossy().starts_with('-'));
        }
    }
    kept
}

/// What the crates of a run have recorded. Packages are named by id.
#[derive(Default)]
pub struct Records {
    exporters: BTreeSet<String>,
    /// The names of the items that they export.
    required: BTreeSet<String>,
    compiled: BTreeSet<PathBuf>,
    /// The files of the crates that register the tool.
    pub sources: BTreeSet<PathBuf>,
    /// How the calls of macros with attributes start.
    pub macros: BTreeSet<String>,
    /// The package, the kind and the name of each target.
    checked: BTreeSet<[String; 3]>,
    /// A package and a file that was passed to it as a dependency.
    dependencies: BTreeSet<(String, String)>,
    /// The package that each file was built from.
    packages: BTreeMap<String, String>,
}

impl Records {
    /// Reports what a successful run didn't check.
    pub fn check_coverage(&self, meta: &Metadata, is_whole_workspace: bool) -> Result<(), Error> {
        let mut unchecked = self.unchecked(meta).into_iter();
        if is_whole_workspace
            && let Some((name, _)) = unchecked.find(|it| it.1.required_features.is_empty())
        {
            return Err(Error::Unchecked {
                package: name.into(),
            });
        }
        if let Some(name) = self.published_dependent(meta) {
            return Err(Error::PublishedDependent {
                package: name.into(),
            });
        }
        // One from a registry only gets here through a patch of this workspace.
        let is_outside =
            |id: &&String| id.starts_with("path+") && !meta.workspace_members.contains(id);
        if let Some(package) = self.exporters.iter().find(is_outside).cloned() {
            return Err(Error::OutsideDependent { package });
        }
        if !self.exporters.is_empty() {
            let mentions_required = |line: &str| {
                let mut words = line.split(|it: char| !it.is_alphanumeric() && it != '_');
                words.any(|it| self.required.contains(it))
            };
            for file in super::files_except(meta, &self.compiled, mentions_required) {
                let file = file.display();
                eprintln!("note: {file} isn't compiled in this run, so its calls aren't checked");
            }
            for manifest in self.outside_dependents(meta) {
                eprintln!("note: {manifest} isn't a member, so its calls aren't checked");
            }
            let unchecked = self.unchecked(meta).into_iter().map(|it| it.0);
            let partial: BTreeSet<_> = unchecked.chain(self.with_unused_dependency(meta)).collect();
            if !partial.is_empty() {
                eprintln!(
                    "note: these packages have code that this run doesn't compile, so its calls aren't checked: {}",
                    Vec::from_iter(partial).join(", ")
                );
            }
        }
        Ok(())
    }

    /// Reads the record of a unit that cargo reported.
    pub fn add(&mut self, message: &Json) -> Result<(), Error> {
        let text = |it: &Json| it.as_str().unwrap_or_default().to_string();
        let package = text(&message["package_id"]);
        for file in message["filenames"].as_array().into_iter().flatten() {
            let file = text(file);
            self.packages.insert(file.clone(), package.clone());
            let path = match message["target"]["kind"][0].as_str() {
                _ if message["profile"]["test"] != false => None,
                // Cargo renames a build script, so the record is found by listing its directory.
                Some("custom-build") => fs::read_dir(Path::new(&file).with_file_name(""))
                    .map_err(Error::UnlistedBuildScript)?
                    .map(|it| it.map(|it| it.path()).unwrap_or_default())
                    .find(|it| it.extension() == Some(record::EXTENSION.as_ref())),
                Some("proc-macro") => Some(record_of_macro(message, file.as_ref())),
                _ if file.ends_with(".rmeta") => {
                    Some(Path::new(&file).with_extension(record::EXTENSION))
                }
                _ => None,
            };
            let Some(path) = path else { continue };
            let lines =
                fs::read_to_string(&path).map_err(|err| Error::UnreadableRecord(path, err))?;
            let has = |line| lines.lines().any(|it| it == line);
            let (ships, registers) = (has(record::TARGET), has(record::ATTRIBUTES));
            for line in lines.lines() {
                match line.split_once('\t').unwrap_or((line, "")) {
                    (record::TARGET, _) => {
                        let target = &message["target"];
                        let (kind, name) = (text(&target["kind"][0]), text(&target["name"]));
                        self.checked.insert([package.clone(), kind, name]);
                    }
                    (record::OBLIGATION, name) => {
                        self.exporters.insert(package.clone());
                        self.required.insert(name.into());
                    }
                    (record::SOURCE, rest) => {
                        let (sum, file) = rest.split_once('\t').unwrap_or_default();
                        // Cargo only looks at modification times.
                        if record::checksum(Path::new(file)) != sum {
                            return Err(Error::StaleRecord { file: file.into() });
                        }
                        let file = fs::canonicalize(file).ok();
                        self.compiled.extend(file.clone().filter(|_| ships));
                        self.sources.extend(file.filter(|_| registers));
                    }
                    (record::MACRO, name) => _ = self.macros.insert(format!("{name}!")),
                    (record::DEPENDENCY, file) => {
                        self.dependencies.insert((package.clone(), file.into()));
                    }
                    _ => {}
                }
            }
        }
        Ok(())
    }

    /// The libraries and binaries of members that weren't checked, with the name of the package.
    fn unchecked<'a>(&self, meta: &'a Metadata) -> Vec<(&'a str, &'a Target)> {
        let packages = meta.packages.iter();
        let targets = packages.flat_map(|it| it.targets.iter().map(move |of| (it, of)));
        let is_lib_or_bin = |kind: &String| kind == "bin" || kind.ends_with("lib");
        let unchecked = targets.filter(|(package, it)| {
            let key = [&package.id, &it.kind[0], &it.name].map(String::clone);
            it.kind.iter().any(is_lib_or_bin) && !self.checked.contains(&key)
        });
        unchecked.map(|it| (it.0.name.as_str(), it.1)).collect()
    }

    /// The manifests in the repository that aren't members and mention an exporter.
    fn outside_dependents(&self, meta: &Metadata) -> Vec<String> {
        let mut git = Command::new("git");
        git.args(["ls-files", "*/Cargo.toml"]);
        let listed = git.current_dir(&meta.workspace_root).output();
        let listed = listed.map(|it| it.stdout).unwrap_or_default();
        let exporters = || (meta.packages.iter()).filter(|it| self.exporters.contains(&it.id));
        let is_found = |it: &&str| {
            let path = meta.workspace_root.join(it);
            let text = fs::read_to_string(&path).unwrap_or_default();
            !meta.packages.iter().any(|it| it.manifest_path == path)
                && exporters().any(|it| text.contains(&it.name))
        };
        let listed = String::from_utf8_lossy(&listed);
        listed.lines().filter(is_found).map(String::from).collect()
    }

    /// Cargo doesn't publish a package that names a dependency by path only.
    fn published_dependent<'a>(&self, meta: &'a Metadata) -> Option<&'a str> {
        let linked = |it: &'a Package| it.dependencies.iter().filter(|it| it.kind.is_none());
        let mut above: BTreeSet<_> = self.exporters.iter().collect();
        while let Some(next) = meta.packages.iter().find(|package| {
            let mut members = linked(package).filter_map(|it| meta.member(it));
            !above.contains(&package.id) && members.any(|it| above.contains(&it.id))
        }) {
            above.insert(&next.id);
        }
        let found = meta.packages.iter().find(|package| {
            above.contains(&package.id)
                && !is_unpublished(package)
                && !linked(package).any(|it| it.path.is_some() && it.req == "*")
        });
        found.map(|it| it.name.as_str())
    }

    /// The members that depend on another member which this run didn't pass to them.
    fn with_unused_dependency<'a>(&self, meta: &'a Metadata) -> impl Iterator<Item = &'a str> {
        let used: BTreeSet<_> = (self.dependencies.iter())
            .filter_map(|(package, file)| Some((package, self.packages.get(file)?)))
            .collect();
        let packages = meta.packages.iter().filter(move |package| {
            let dependencies = package.dependencies.iter().filter(|it| it.kind.is_none());
            let mut members = dependencies.filter_map(|it| meta.member(it));
            self.checked.iter().any(|it| it[0] == package.id)
                && members.any(|it| !used.contains(&(&package.id, &it.id)))
        });
        packages.map(|it| it.name.as_str())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_macro_has_the_same_record_on_each_host() {
        let windows = ["a_b-1.dll", "a_b-1.dll.lib", "a_b-1.dll.exp", "a_b-1.pdb"];
        for files in [&["liba_b-1.so"][..], &["liba_b-1.rmeta"], &windows] {
            let message = serde_json::json!({ "target": { "name": "a-b" }, "filenames": files });
            for file in files {
                let record = record_of_macro(&message, file.as_ref());
                assert_eq!(record, Path::new("liba_b-1.proof"));
            }
        }
    }
}
