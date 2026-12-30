//! Works out which of the replaced tool's packages can be uninstalled. A package is only called removable if its name
//! follows that tool's naming scheme and nothing we check uses it. We check the config, the `scripts` and `lint-staged`
//! sections of `package.json`, and the packages that stay.

use super::{sorted, texts};
use crate::configs::installed_package;
use crate::fs::LinkKind;
use crate::{fs, paths};
use bstr::BStr;
use bun_core::strings;
use bun_lint::json::{object, text};
use bun_lint::options::Json;
use std::io::Write;

macro_rules! pretty {
    ($($arg:tt)*) => {
        let _ = bun_core::write_pretty!($($arg)*);
    };
}

/// Places that can use a package but aren't checked.
const NOT_CHECKED: [&str; 3] = ["other tools' configs", "CI files", "Git hooks"];

/// True if `name` is `family-..`, `@scope/family` or `@scope/family-..`.
fn is_in_family(name: &[u8], family: &[u8]) -> bool {
    let (is_scoped, own) = match (name.first(), strings::index_of_char_usize(name, b'/')) {
        (Some(b'@'), Some(slash)) => (true, &name[slash + 1..]),
        _ => (false, name),
    };
    match own.strip_prefix(family) {
        Some(b"") => is_scoped,
        Some(rest) => rest.starts_with(b"-"),
        None => false,
    }
}

/// True if the package `name` only exists to serve ESLint or oxlint. `vite-plugin-eslint` doesn't, because it serves
/// Vite.
pub(crate) fn is_for_linting(name: &[u8]) -> bool {
    let families: [&[u8]; 3] = [
        b"eslint-plugin",
        b"eslint-config",
        b"eslint-import-resolver",
    ];
    matches!(
        name,
        b"eslint" | b"oxlint" | b"oxlint-tsgolint" | b"typescript-eslint"
    ) || name.starts_with(b"@eslint/")
        || name.starts_with(b"@typescript-eslint/")
        || families.iter().any(|it| is_in_family(name, it))
}

/// Same for Prettier and oxfmt.
pub(crate) fn is_for_formatting(name: &[u8]) -> bool {
    let families: [&[u8]; 2] = [b"prettier-plugin", b"prettier-config"];
    matches!(name, b"prettier" | b"oxfmt")
        || name.starts_with(b"@prettier/plugin-")
        || families.iter().any(|it| is_in_family(name, it))
}

/// Why a package has to stay installed.
#[derive(Clone, PartialEq, Eq)]
pub(crate) enum Need {
    /// Some of its rules run in JavaScript.
    Rules,
    /// It lints or formats files.
    Files,
    /// `bun fmt` skips files because of a plugin it doesn't have. Until that changes, only the old tool formats them.
    SkippedFiles,
    /// The config file can't be loaded without it. The value is the file's name as shown to the user.
    Configuration(Vec<u8>),
    /// There's no config file, so having this dependency is what picks whose defaults apply.
    Defaults,
    /// The `package.json` script with this name runs it.
    Script(Vec<u8>),
    /// A `lint-staged` command in `package.json` runs it.
    LintStaged,
    /// This package depends on it and is staying.
    Dependent(Vec<u8>),
}

impl Need {
    fn key(&self) -> &'static [u8] {
        match self {
            Need::Rules => b"rules",
            Need::Files => b"files",
            Need::SkippedFiles => b"skipped_files",
            Need::Configuration(_) => b"config",
            Need::Defaults => b"defaults",
            Need::Script(_) => b"script",
            Need::LintStaged => b"lint_staged",
            Need::Dependent(_) => b"dependent",
        }
    }

    /// The file, script or package that needs it.
    fn by(&self) -> Option<&[u8]> {
        match self {
            Need::Configuration(by) | Need::Script(by) | Need::Dependent(by) => Some(by),
            Need::Rules | Need::Files | Need::SkippedFiles | Need::Defaults | Need::LintStaged => {
                None
            }
        }
    }

    /// The reason printed after the names of `count` packages.
    fn explanation(&self, count: usize) -> String {
        let (it, its) = if count == 1 {
            ("it", "its")
        } else {
            ("them", "their")
        };
        match self {
            Need::Rules => format!("{its} rules run in JavaScript"),
            Need::Files => format!("some files go to {it}"),
            Need::SkippedFiles => format!("the skipped files need {it}"),
            Need::Configuration(file) => format!("{} loads {it}", BStr::new(file)),
            Need::Defaults => format!("{its} defaults apply while package.json has {it}"),
            Need::Script(script) => format!("the \"{}\" script runs {it}", BStr::new(script)),
            Need::LintStaged => format!("lint-staged runs {it}"),
            Need::Dependent(package) => format!("{} needs {it}", BStr::new(package)),
        }
    }
}

/// Sorted keys of the objects at `json[section]`, for each of `sections`.
fn names_in(json: &Json, sections: &[&[u8]]) -> Vec<Vec<u8>> {
    let objects = sections.iter().filter_map(|it| json.get(it)?.as_object());
    sorted(objects.flatten().map(|it| it.0.clone()).collect())
}

/// The packages that the package with the manifest `installed` doesn't work without.
fn required_by(installed: &Json) -> Vec<Vec<u8>> {
    let meta = installed.get(b"peerDependenciesMeta");
    let is_optional = |name: &[u8]| {
        let optional = meta.and_then(|it| it.get(name)?.get(b"optional")?.as_bool());
        optional == Some(true)
    };
    let mut names = names_in(installed, &[b"peerDependencies"]);
    names.retain(|it| !is_optional(it));
    names.extend(names_in(installed, &[b"dependencies"]));
    names
}

/// True if any word of the shell command `command` is `name` or a path ending in `name`.
fn runs(command: &[u8], name: &[u8]) -> bool {
    strings::tokenize_any(command, b" \t\n;&|()\"'")
        .any(|word| word == name || paths::basename(word) == name)
}

/// Finds the part of `manifest` (a parsed `package.json`) that runs the command `name`.
fn run_by(manifest: &Json, name: &[u8]) -> Option<Need> {
    let entries = |key: &[u8]| {
        manifest
            .get(key)
            .and_then(Json::as_object)
            .unwrap_or_default()
    };
    let is_run_by = |commands: &Json| match commands {
        Json::Array(all) => all.iter().filter_map(Json::as_str).any(|it| runs(it, name)),
        one => one.as_str().is_some_and(|it| runs(it, name)),
    };
    if let Some((script, _)) = entries(b"scripts").iter().find(|it| is_run_by(&it.1)) {
        return Some(Need::Script(script.clone()));
    }
    (entries(b"lint-staged").iter())
        .any(|it| is_run_by(&it.1))
        .then_some(Need::LintStaged)
}

/// The `package.json` closest to the directory where the command runs.
pub(crate) struct Manifest {
    directory: Vec<u8>,
    json: Json,
}

impl Manifest {
    pub(crate) fn nearest(cwd: &[u8]) -> Option<Manifest> {
        let read = |it: &[u8]| fs::read(&paths::join(it, b"package.json")).ok();
        let (directory, text) = paths::ancestors(cwd).find_map(|it| Some((it, read(it)?)))?;
        Some(Manifest {
            directory: directory.to_vec(),
            json: bun_lint::json::parse(&text)?,
        })
    }

    fn dependencies(&self) -> Vec<Vec<u8>> {
        names_in(&self.json, &[b"dependencies", b"devDependencies"])
    }
}

/// The dependencies that `node_modules` links to a directory whose path doesn't name them: a workspace package, a
/// `link:` or `file:` directory, an alias in a package manager's store. Each entry is that directory's real path and
/// the dependency's name in `package.json`. The module loader reports real paths, so this is the only way back from a
/// module of such a package to the dependency.
#[derive(Default)]
pub(crate) struct Links(Vec<(Vec<u8>, Vec<u8>)>);

impl Links {
    #[optimize(size)]
    pub(crate) fn of(manifest: Option<&Manifest>) -> Links {
        let Some(manifest) = manifest else {
            return Links::default();
        };
        // The real path of each directory that has a dependency as a plain directory. It differs from the directory's
        // own path if `node_modules` or the scope's directory is a link.
        let mut parents: Vec<(Vec<u8>, Option<Vec<u8>>)> = Vec::new();
        let mut links = Vec::new();
        for name in manifest.dependencies() {
            let entry = [b"node_modules/", &name[..]].concat();
            // Like the module loader, this goes on past a link to nothing and a directory that isn't a package.
            let root = paths::ancestors(&manifest.directory).find_map(|it| {
                let path = paths::join(it, &entry);
                match fs::lstat(&path)?.0 {
                    LinkKind::Link => fs::real_path(&path),
                    LinkKind::Directory if fs::is_file(&paths::join(&path, b"package.json")) => {
                        let parent = paths::dirname(&path);
                        let real = match parents.iter().find(|it| it.0 == parent) {
                            Some(known) => known.1.clone(),
                            None => {
                                let real = fs::real_path(parent);
                                parents.push((parent.to_vec(), real.clone()));
                                real
                            }
                        };
                        real.map(|it| paths::join(&it, paths::basename(&path)))
                    }
                    LinkKind::Directory | LinkKind::File => None,
                }
            });
            if let Some(root) = root.filter(|it| *paths::package_of(it) != name[..]) {
                links.push((root, name));
            }
        }
        Links(links)
    }

    /// The dependencies that are linked to the directory of the file at `path`, which has `/` as its separator. A file
    /// in a `node_modules` of that directory belongs to another package.
    pub(crate) fn of_file<'a>(&'a self, path: &'a [u8]) -> impl Iterator<Item = &'a [u8]> {
        let is_in = |root: &[u8]| {
            paths::inside(root, path)
                .is_some_and(|rest| strings::split(rest, b"/").all(|it| it != b"node_modules"))
        };
        let roots = self.0.iter().filter(move |it| is_in(&it.0));
        // A linked directory can be inside another one.
        let innermost = roots.clone().map(|it| it.0.len()).max();
        roots
            .filter(move |it| Some(it.0.len()) == innermost)
            .map(|it| &it.1[..])
    }
}

/// The verdict on `package.json`'s dependencies: which can be removed, and which are still needed and why.
#[derive(Default)]
pub(crate) struct Packages {
    removable: Vec<Vec<u8>>,
    needed: Vec<(Vec<u8>, Need)>,
}

impl Packages {
    /// `is_tool_package` says whether a package only exists to serve the replaced tool. `need` says why a run still
    /// needs a package, if it does.
    #[optimize(size)]
    pub(crate) fn new(
        manifest: Option<&Manifest>,
        is_tool_package: &dyn Fn(&[u8]) -> bool,
        need: &dyn Fn(&[u8]) -> Option<Need>,
    ) -> Packages {
        let mut packages = Packages::default();
        let Some(manifest) = manifest else {
            return packages;
        };
        let mut staying = Vec::new();
        for name in manifest.dependencies() {
            let is_tool_package = is_tool_package(&name);
            let used = || run_by(&manifest.json, &name).filter(|_| is_tool_package);
            match need(&name).or_else(used) {
                Some(need) => packages.needed.push((name.clone(), need)),
                None if is_tool_package => {
                    packages.removable.push(name);
                    continue;
                }
                None => {}
            }
            staying.push(name);
        }
        // A package that stays keeps its own dependencies installed, and so on down the tree.
        while let Some(stays) = staying.pop().filter(|_| !packages.removable.is_empty()) {
            let Some(installed) = installed_package(&manifest.directory, &stays) else {
                continue;
            };
            let uses = required_by(&installed);
            let (still_needed, removable) = std::mem::take(&mut packages.removable)
                .into_iter()
                .partition(|it| uses.contains(it));
            packages.removable = removable;
            let still_needed: Vec<Vec<u8>> = still_needed;
            for name in still_needed {
                let need = Need::Dependent(stays.clone());
                packages.needed.push((name.clone(), need));
                staying.push(name);
            }
        }
        bun_lint::utils::sort::sort_by(&mut packages.needed, |a, b| a.0.cmp(&b.0));
        packages
    }

    #[optimize(size)]
    pub(crate) fn json(&self) -> Json {
        let needed = self.needed.iter().map(|(name, need)| {
            object(vec![
                (b"name", text(name)),
                (b"reason", text(need.key())),
                (b"by", need.by().map_or(Json::Null, text)),
            ])
        });
        let not_checked = NOT_CHECKED.iter().map(|it| text(it.as_bytes()));
        object(vec![
            (b"removable", texts(&self.removable)),
            (b"needed", Json::Array(needed.collect())),
            (b"not_checked", Json::Array(not_checked.collect())),
        ])
    }

    #[optimize(size)]
    pub(crate) fn write(&self, out: &mut Vec<u8>, colors: bool) {
        if self.removable.is_empty() && self.needed.is_empty() {
            return;
        }
        out.push(b'\n');
        if !self.removable.is_empty() {
            let names = self.removable.join(&b", "[..]);
            pretty!(
                out,
                colors,
                "<green>You can remove:<r> {}\n",
                BStr::new(&names)
            );
        }
        let mut groups: Vec<(&Need, Vec<&[u8]>)> = Vec::new();
        for (name, need) in &self.needed {
            match groups.iter_mut().find(|it| it.0 == need) {
                Some(group) => group.1.push(name),
                None => groups.push((need, vec![name])),
            }
        }
        for (at, (need, names)) in groups.iter().enumerate() {
            let label = if at == 0 {
                "Still needed:  "
            } else {
                "               "
            };
            pretty!(
                out,
                colors,
                "{} {} <d>({})<r>\n",
                label,
                BStr::new(&names.join(&b", "[..])),
                need.explanation(names.len())
            );
        }
        if !self.removable.is_empty() {
            pretty!(
                out,
                colors,
                "<d>Not checked:    {}<r>\n",
                NOT_CHECKED.join(", ")
            );
        }
    }
}
