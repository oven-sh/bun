use std::cmp::Ordering;
use std::io::Write as _;

use bstr::BStr;
use bun_ast::{Expr, Log, Source};
use bun_collections::{DynamicBitSet, StringHashMap, index_sort};
use bun_core::fmt::{PathSep, escape_control_chars, redacted};
use bun_core::{FileKind, Global, Output, strings};
use bun_install::isolated_install::store::entry::fmt_store_key;
use bun_install::lockfile::{Lockfile, package::PackageColumns as _, reachable, tree};
use bun_install::package_manager::{LogLevel, workspace_selection};
use bun_install::{DependencyID, PackageID, PackageManager, Resolution, ResolutionTag};
use bun_install_types::NodeLinker::NodeLinker;
use bun_parsers::json as JSON;
use bun_paths::Path;
use bun_resolver::fs::FileSystem;
use bun_sys::{self, Dir, Fd, File};

use crate::cli::package_manager_command::PackageManagerCommand;

const UNKNOWN_LICENSE: &[u8] = b"Unknown";
const MAX_SCAN_DEPTH: usize = 64;

struct PackageInfo {
    name: Option<Box<[u8]>>,
    version: Option<Box<[u8]>>,
    license: Box<[u8]>,
    homepage: Option<Box<[u8]>>,
    author: Option<Box<[u8]>>,
    description: Option<Box<[u8]>>,
    path: Box<[u8]>,
}

struct Entry {
    license: Box<[u8]>,
    name: Box<[u8]>,
    version: Box<[u8]>,
    path: Box<[u8]>,
    semver: Option<bun_semver::Version>,
    homepage: Option<Box<[u8]>>,
    author: Option<Box<[u8]>>,
    description: Option<Box<[u8]>>,
    dev_only: bool,
}

/// Lazily-scanned, sorted entry names of `node_modules/.bun/`; `None` until first needed.
pub(crate) struct BunStore {
    entries: Option<Vec<Box<[u8]>>>,
}

struct DiskIndex {
    entries: Option<StringHashMap<PackageInfo>>,
}

/// Where the hoisted layout has a package.
struct TreeLocation {
    tree_id: tree::Id,
    dep_id: DependencyID,
    /// Relative to the project.
    path: Box<[u8]>,
}

#[derive(Clone, Copy)]
pub(crate) struct LicensesFlags {
    pub(crate) dev_only: bool,
    pub(crate) long: bool,
}

pub(crate) struct PmLicensesCommand;

impl PmLicensesCommand {
    pub(crate) fn exec(
        pm: &mut PackageManager,
        positionals: &[&[u8]],
        original_cwd: &[u8],
        flags: LicensesFlags,
    ) -> crate::Result<()> {
        let log_level = pm.options.log_level;
        let not_silent = log_level != LogLevel::Silent;

        if positionals.len() > 1 {
            let subcommand = positionals[1];
            if !strings::eql_comptime(subcommand, b"list")
                && !strings::eql_comptime(subcommand, b"ls")
            {
                if not_silent {
                    Output::err_generic(
                        "unknown subcommand \"{s}\" for bun pm licenses",
                        (BStr::new(subcommand),),
                    );
                    bun_core::note!("did you mean 'bun pm licenses list'?");
                }
                Global::exit(1);
            }
            if positionals.len() > 2 {
                if not_silent {
                    Output::err_generic(
                        "bun pm licenses {s} does not take arguments",
                        (BStr::new(subcommand),),
                    );
                }
                Global::exit(1);
            }
        }

        let load = pm.load_lockfile_from_cwd::<true>();
        PackageManagerCommand::handle_load_lockfile_errors_for(&load, log_level, "list");
        let isolated =
            load.node_linker(&pm.lockfile, pm.options.node_linker) == NodeLinker::Isolated;

        let json_output = pm.options.json_output;
        let features = pm.options.local_package_features;
        let lockfile: &Lockfile = &pm.lockfile;

        if flags.dev_only && !features.dev_dependencies {
            if not_silent {
                Output::err_generic("--dev cannot be combined with --prod or --omit=dev", ());
            }
            Global::exit(1);
        }

        let top_level_dir = FileSystem::get().top_level_dir();
        if !bun_sys::exists_z(&Path::from_parts(&[top_level_dir, b"node_modules"])) {
            if not_silent {
                Output::err_generic("node_modules not found, nothing to list", ());
                bun_core::note!("run 'bun install' first");
            }
            Global::exit(1);
        }

        let filter_patterns = pm.options.filter_patterns;
        let (roots, follow_workspace_edges): (Vec<PackageID>, bool) = if filter_patterns.is_empty()
        {
            (
                vec![pm.root_package_id.get(lockfile, pm.workspace_name_hash)],
                true,
            )
        } else {
            let selection = workspace_selection::select_lockfile_workspaces(
                lockfile,
                filter_patterns,
                original_cwd,
                workspace_selection::RootSelection::Implicit,
            );
            if selection.ids.is_empty() {
                if not_silent {
                    Output::err_generic(
                        "{}",
                        (BStr::new(&workspace_selection::unmatched_message(
                            filter_patterns,
                        )),),
                    );
                }
                Global::exit(1);
            }
            if not_silent {
                workspace_selection::warn_unmatched(filter_patterns, &selection.unmatched_patterns);
            }
            (selection.ids, false)
        };

        // After the exits above so error output keeps a clean stdout.
        if pm.options.should_print_command_name() && !json_output {
            bun_core::pretty!(
                "<r><b>bun pm licenses <r><d>v{}<r>\n\n",
                Global::package_json_version_with_sha
            );
            Output::flush();
        }

        let options = reachable::Options {
            root: 0,
            dev: features.dev_dependencies,
            optional: features.optional_dependencies,
            peer: features.peer_dependencies,
            optional_peer: features.peer_dependencies,
            bundled: true,
            platform: Some((pm.options.cpu, pm.options.os, pm.options.libc)),
        };
        let resolutions = lockfile.buffers.resolutions.as_slice();
        let walk = if flags.dev_only {
            reachable::dev_packages_from
        } else {
            reachable::packages_from
        };
        let wanted = walk(
            lockfile,
            resolutions,
            &roots,
            follow_workspace_edges,
            options,
        );
        let production: Option<DynamicBitSet> =
            (!json_output && features.dev_dependencies).then(|| {
                reachable::packages_from(
                    lockfile,
                    resolutions,
                    &roots,
                    follow_workspace_edges,
                    reachable::Options {
                        dev: false,
                        ..options
                    },
                )
            });
        let locations = tree_locations(lockfile);

        let packages = &lockfile.packages;
        let pkg_names = packages.items_name();
        let pkg_resolution = packages.items_resolution();
        let buf = lockfile.buffers.string_bytes.as_slice();

        let log = Log::init();
        let mut store = BunStore::init();
        let mut disk = DiskIndex { entries: None };
        let mut entries: Vec<Entry> = Vec::new();
        // Packages whose installed copy is not the version in bun.lock. They are listed under the
        // version in the installed package.json.
        let mut other_versions: Vec<Entry> = Vec::new();
        let mut missing: usize = 0;
        let mut checked: usize = 0;

        for pkg_id in 0..packages.len() {
            if !wanted.is_set(pkg_id) {
                continue;
            }
            let resolution = &pkg_resolution[pkg_id];
            if matches!(
                resolution.tag,
                ResolutionTag::Root | ResolutionTag::Workspace | ResolutionTag::Symlink
            ) {
                continue;
            }
            checked += 1;

            let mut version: Vec<u8> = Vec::new();
            let _ = write!(&mut version, "{}", resolution.fmt(buf, PathSep::Posix));
            let is_npm = resolution.tag == ResolutionTag::Npm;

            let location = locations[pkg_id].as_ref();
            let in_own_entry = |store: &mut BunStore| {
                store.read_info(top_level_dir, pkg_names[pkg_id], resolution, buf, &log)
            };
            let is_other_version = |info: &mut PackageInfo| {
                is_npm
                    && (info.version.as_deref())
                        .is_some_and(|installed| installed[..] != version[..])
            };

            let mut info = if isolated {
                in_own_entry(&mut store)
            } else {
                None
            };

            let mut other_version: Option<PackageInfo> = None;
            if info.is_none() {
                if let Some(location) = location {
                    if isolated {
                        let alias = lockfile.buffers.dependencies[location.dep_id as usize].name;
                        info = store.find_nested(
                            top_level_dir,
                            lockfile,
                            location.tree_id,
                            alias.slice(buf),
                            |dir| read_package_info(dir, &log),
                        );
                    }
                    if info.is_none() {
                        let path = Path::from_parts(&[top_level_dir, &location.path]);
                        info = read_package_info(&path, &log);
                    }
                }
                other_version = info.take_if(is_other_version);
            }

            if info.is_none() && !isolated {
                info = in_own_entry(&mut store);
            }

            if info.is_none() && is_npm {
                let name = pkg_names[pkg_id].slice(buf);
                info = disk.take(top_level_dir, lockfile, &mut store, &log, name, &version);
            }

            let (info, list) = match (info, other_version) {
                (Some(info), _) => (info, &mut entries),
                (None, Some(info)) => {
                    if let Some(installed) = &info.version {
                        version = installed.to_vec();
                    }
                    (info, &mut other_versions)
                }
                (None, None) => {
                    missing += 1;
                    continue;
                }
            };

            list.push(Entry {
                license: info.license,
                name: pkg_names[pkg_id].slice(buf).into(),
                version: version.into_boxed_slice(),
                path: info.path,
                semver: is_npm.then(|| resolution.npm().version),
                homepage: info.homepage,
                author: info.author,
                description: info.description,
                dev_only: production.as_ref().is_some_and(|prod| !prod.is_set(pkg_id)),
            });
        }

        // A copy on disk that is already listed, for the bun.lock package it matches, is not listed
        // twice. The package it was found for counts as missing.
        for entry in other_versions {
            // The isolated linker gives a directory two paths: in the store, and through a link
            // to the store.
            let is_listed = |listed: &Entry| {
                listed.path == entry.path
                    || (listed.name == entry.name
                        && listed.version == entry.version
                        && is_same_directory(&listed.path, &entry.path))
            };
            if entries.iter().any(is_listed) {
                missing += 1;
            } else {
                entries.push(entry);
            }
        }

        index_sort::sort_slice_by(&mut entries, |a, b| {
            license_order(&a.license, &b.license)
                .then_with(|| a.name.cmp(&b.name))
                .then_with(|| match (a.semver, b.semver) {
                    (Some(x), Some(y)) => x.order(y, buf, buf),
                    (Some(_), None) => Ordering::Less,
                    (None, Some(_)) => Ordering::Greater,
                    (None, None) => Ordering::Equal,
                })
                .then_with(|| a.version.cmp(&b.version))
        });

        if json_output {
            print_json(&entries);
        } else {
            print_text(
                &entries,
                flags.long,
                checked,
                pm.options.should_print_command_name(),
            );
        }

        Output::flush();
        if missing > 0 && not_silent {
            if missing == 1 {
                bun_core::warn!("1 package in bun.lock is not installed and was skipped");
            } else {
                bun_core::warn!(
                    "{} packages in bun.lock are not installed and were skipped",
                    missing
                );
            }
            bun_core::note!("run 'bun install' first");
            Output::flush();
        }
        Ok(())
    }
}

/// Unknown last; otherwise case-insensitive ignoring a leading `(`, so identical licenses stay adjacent for grouping.
fn license_order(a: &[u8], b: &[u8]) -> Ordering {
    (a == UNKNOWN_LICENSE)
        .cmp(&(b == UNKNOWN_LICENSE))
        .then_with(|| {
            let a_key = a.strip_prefix(b"(").unwrap_or(a);
            let b_key = b.strip_prefix(b"(").unwrap_or(b);
            a_key
                .iter()
                .map(u8::to_ascii_lowercase)
                .cmp(b_key.iter().map(u8::to_ascii_lowercase))
        })
        .then_with(|| a.cmp(b))
}

fn tree_locations(lockfile: &Lockfile) -> Vec<Option<TreeLocation>> {
    let len = lockfile.packages.len();
    let mut out: Vec<Option<TreeLocation>> = Vec::new();
    out.resize_with(len, || None);
    let dependencies = lockfile.buffers.dependencies.as_slice();
    let resolutions = lockfile.buffers.resolutions.as_slice();
    let buf = lockfile.buffers.string_bytes.as_slice();

    let mut it = tree::Iterator::<{ tree::IteratorPathStyle::NodeModules }>::init(lockfile);
    while let Some(folder) = it.next(None) {
        for &dep_id in folder.dependencies {
            let pkg_id = resolutions[dep_id as usize];
            if (pkg_id as usize) >= len || out[pkg_id as usize].is_some() {
                continue;
            }
            let relative_path = folder.relative_path.as_bytes();
            let alias = dependencies[dep_id as usize].name.slice(buf);
            let location = Path::from_parts(&[relative_path, alias]);
            out[pkg_id as usize] = Some(TreeLocation {
                tree_id: folder.tree_id,
                dep_id,
                path: location.as_bytes().into(),
            });
        }
    }

    out
}

fn is_same_directory(a: &[u8], b: &[u8]) -> bool {
    let stat = |path: &[u8]| bun_sys::stat(&Path::from(path)).ok();
    let (Some(a), Some(b)) = (stat(a), stat(b)) else {
        return false;
    };
    // A filesystem without file ids reports 0, or all ones on Windows.
    a.st_ino != 0 && a.st_ino != !0 && a.st_ino == b.st_ino && a.st_dev == b.st_dev
}

fn read_package_info(dir: &[u8], log: &Log) -> Option<PackageInfo> {
    let path = Path::from_parts(&[dir, b"package.json"]);
    let contents = File::read_from(Fd::cwd(), &path).ok()?;
    bun_ast::initialize_store_or_reset();
    let source = Source::init_path_string(path.as_bytes(), contents.as_slice());
    Some(
        match JSON::parse_package_json_utf8(&source, log, crate::cli::cli_arena()) {
            Ok(json) => PackageInfo {
                name: string_field(&json, b"name"),
                version: string_field(&json, b"version"),
                license: license_of(&json),
                homepage: string_field(&json, b"homepage").or_else(|| repository_of(&json)),
                author: author_of(&json),
                description: string_field(&json, b"description"),
                path: dir.into(),
            },
            Err(_) => PackageInfo {
                name: None,
                version: None,
                license: UNKNOWN_LICENSE.into(),
                homepage: None,
                author: None,
                description: None,
                path: dir.into(),
            },
        },
    )
}

fn str_of(expr: &Expr) -> Option<&[u8]> {
    expr.as_string(crate::cli::cli_arena())
        .filter(|s| !s.is_empty())
}

fn string_field(json: &Expr, key: &[u8]) -> Option<Box<[u8]>> {
    json.get(key).and_then(|e| str_of(&e).map(Into::into))
}

fn string_or_type(expr: &Expr) -> Option<Box<[u8]>> {
    str_of(expr)
        .map(Into::into)
        .or_else(|| string_field(expr, b"type"))
        .or_else(|| string_field(expr, b"name"))
}

fn parse_license_field(field: &Expr) -> Option<Box<[u8]>> {
    if let Some(value) = string_or_type(field) {
        return Some(value);
    }

    let mut collected: Vec<Box<[u8]>> = Vec::new();
    let mut items = field.as_array()?;
    while let Some(item) = items.next() {
        if let Some(value) = string_or_type(&item) {
            collected.push(value);
        }
    }

    match collected.len() {
        0 => None,
        1 => collected.pop(),
        _ => {
            let joined = collected.join(&b" OR "[..]);
            Some([b"(".as_slice(), &joined, b")"].concat().into_boxed_slice())
        }
    }
}

fn license_of(json: &Expr) -> Box<[u8]> {
    json.get(b"license")
        .and_then(|field| parse_license_field(&field))
        .or_else(|| {
            json.get(b"licenses")
                .and_then(|field| parse_license_field(&field))
        })
        .unwrap_or_else(|| UNKNOWN_LICENSE.into())
}

fn repository_of(json: &Expr) -> Option<Box<[u8]>> {
    let repository = json.get(b"repository")?;
    str_of(&repository)
        .map(Into::into)
        .or_else(|| string_field(&repository, b"url"))
}

fn author_of(json: &Expr) -> Option<Box<[u8]>> {
    let author = json.get(b"author")?;
    if let Some(s) = str_of(&author) {
        return Some(s.into());
    }

    let mut out: Vec<u8> = Vec::new();
    if let Some(name) = author.get(b"name").as_ref().and_then(str_of) {
        out.extend_from_slice(name);
    }
    if let Some(email) = author.get(b"email").as_ref().and_then(str_of) {
        if !out.is_empty() {
            out.push(b' ');
        }
        out.push(b'<');
        out.extend_from_slice(email);
        out.push(b'>');
    }
    if let Some(url) = author.get(b"url").as_ref().and_then(str_of) {
        if !out.is_empty() {
            out.push(b' ');
        }
        out.push(b'(');
        out.extend_from_slice(url);
        out.push(b')');
    }

    (!out.is_empty()).then(|| out.into_boxed_slice())
}

impl BunStore {
    pub(crate) fn init() -> Self {
        Self { entries: None }
    }

    fn read_info(
        &mut self,
        top_level_dir: &[u8],
        pkg_name: bun_semver::String,
        resolution: &Resolution,
        buf: &[u8],
        log: &Log,
    ) -> Option<PackageInfo> {
        let entry = self.lookup(top_level_dir, pkg_name, resolution, buf)?;
        let dir = Path::from_parts(&[
            top_level_dir,
            b"node_modules/.bun",
            entry,
            b"node_modules",
            pkg_name.slice(buf),
        ]);
        read_package_info(&dir, log)
    }

    fn entries(&mut self, top_level_dir: &[u8]) -> &[Box<[u8]>] {
        self.entries.get_or_insert_with(|| {
            let listing = list_dir(&Path::from_parts(&[top_level_dir, b"node_modules/.bun"]));
            listing.into_iter().map(|(name, _)| name).collect()
        })
    }

    pub(crate) fn lookup(
        &mut self,
        top_level_dir: &[u8],
        pkg_name: bun_semver::String,
        resolution: &Resolution,
        buf: &[u8],
    ) -> Option<&[u8]> {
        let entries = self.entries(top_level_dir);
        if entries.is_empty() {
            return None;
        }

        let mut key: Vec<u8> = Vec::new();
        let _ = write!(&mut key, "{}", fmt_store_key(pkg_name, resolution, buf));

        let i = entries.partition_point(|e| e[..] < key[..]);
        let entry = entries.get(i)?;
        let exact = entry[..] == key[..];
        let peer_suffixed =
            entry.len() > key.len() && entry.starts_with(&key) && entry[key.len()] == b'+';
        (exact || peer_suffixed).then_some(&entry[..])
    }

    /// Calls `each` with the `node_modules` that a package with `bundleDependencies` has in its
    /// tarball, for each such package that has an entry. The copy of a `file:` folder has none.
    fn for_each_shipped_node_modules(
        &mut self,
        top_level_dir: &[u8],
        lockfile: &Lockfile,
        mut each: impl FnMut(&mut Path),
    ) {
        if self.entries(top_level_dir).is_empty() {
            return;
        }
        let buf = lockfile.buffers.string_bytes.as_slice();
        let names = lockfile.packages.items_name();
        let resolutions = lockfile.packages.items_resolution();
        for pkg_id in 0..lockfile.packages.len() {
            let resolution = &resolutions[pkg_id];
            if resolution.tag == ResolutionTag::Folder
                || !has_bundled_dependencies(lockfile, pkg_id)
            {
                continue;
            }
            let name = names[pkg_id];
            let Some(entry) = self.lookup(top_level_dir, name, resolution, buf) else {
                continue;
            };
            each(&mut Path::from_parts(&[
                top_level_dir,
                b"node_modules/.bun",
                entry,
                b"node_modules",
                name.slice(buf),
                b"node_modules",
            ]));
        }
    }

    /// A package that another package ships (`bundleDependencies`) has no entry of its own. It is
    /// inside the entry of that other package, where the hoisted layout has it: `alias` in tree
    /// `tree_id`. `probe` gets each directory that can be it, nearest owner first. Only a package
    /// with `bundleDependencies` has a `node_modules` in its entry.
    pub(crate) fn find_nested<T>(
        &mut self,
        top_level_dir: &[u8],
        lockfile: &Lockfile,
        tree_id: tree::Id,
        alias: &[u8],
        mut probe: impl FnMut(&Path) -> Option<T>,
    ) -> Option<T> {
        let buf = lockfile.buffers.string_bytes.as_slice();
        let mut owner = lockfile.tree_owner(tree_id)?;
        if self.entries(top_level_dir).is_empty() {
            return None;
        }
        // From the `node_modules` of `owner`.
        let mut below: Vec<u8> = alias.to_vec();
        let mut top_name = alias;
        loop {
            let name = lockfile.packages.items_name()[owner.package_id as usize];
            let resolution = &lockfile.packages.items_resolution()[owner.package_id as usize];
            if matches!(
                resolution.tag,
                ResolutionTag::Root | ResolutionTag::Workspace | ResolutionTag::Symlink
            ) {
                return None;
            }
            if has_bundled_dependencies(lockfile, owner.package_id as usize)
                && let Some(entry) = self.lookup(top_level_dir, name, resolution, buf)
            {
                let mut dir = Path::from_parts(&[
                    top_level_dir,
                    b"node_modules/.bun",
                    entry,
                    b"node_modules",
                ]);
                // The `node_modules` of a `file:` folder is not copied. What the folder ships is
                // linked beside the copy of the folder, unless it has the name of that copy.
                if resolution.tag != ResolutionTag::Folder || top_name == name.slice(buf) {
                    dir.push(name.slice(buf));
                    dir.push(b"node_modules");
                }
                dir.push(&below);
                if let Some(found) = probe(&dir) {
                    return Some(found);
                }
            }
            top_name = lockfile.buffers.dependencies[owner.dependency_id as usize]
                .name
                .slice(buf);
            below = Path::from_parts(&[top_name, b"node_modules", &below]).to_vec();
            owner = lockfile.tree_owner(owner.parent)?;
        }
    }
}

fn has_bundled_dependencies(lockfile: &Lockfile, pkg_id: usize) -> bool {
    let rows = lockfile.packages.items_dependencies()[pkg_id];
    (rows.get(lockfile.buffers.dependencies.as_slice()).iter()).any(|row| row.behavior.is_bundled())
}

/// Sorted by name: readdir order differs per filesystem and `DiskIndex` keeps the first copy it sees.
fn list_dir(path: &[u8]) -> Vec<(Box<[u8]>, FileKind)> {
    let mut out: Vec<(Box<[u8]>, FileKind)> = Vec::new();
    let Ok(dir) = Dir::open(path) else {
        return out;
    };
    let mut iter = bun_sys::iterate_dir(dir.fd());
    while let Ok(Some(entry)) = iter.next() {
        out.push((entry.name.slice_u8().into(), entry.kind));
    }
    index_sort::sort_slice_unstable_by(&mut out, |a, b| a.0.cmp(&b.0));
    out
}

fn disk_key(name: &[u8], version: &[u8]) -> Vec<u8> {
    [name, b"@", version].concat()
}

impl DiskIndex {
    fn take(
        &mut self,
        top_level_dir: &[u8],
        lockfile: &Lockfile,
        store: &mut BunStore,
        log: &Log,
        name: &[u8],
        version: &[u8],
    ) -> Option<PackageInfo> {
        let entries = self.entries.get_or_insert_with(|| {
            let mut entries = StringHashMap::default();
            let mut node_modules = Path::from_parts(&[top_level_dir, b"node_modules"]);
            Self::scan_node_modules(&mut node_modules, 0, log, &mut entries);
            // A tarball can have a package at another depth than bun.lock has it.
            store.for_each_shipped_node_modules(top_level_dir, lockfile, |node_modules| {
                Self::scan_node_modules(node_modules, 1, log, &mut entries);
            });
            entries
        });
        entries.remove(&disk_key(name, version)[..])
    }

    fn scan_node_modules(
        path: &mut Path,
        depth: usize,
        log: &Log,
        out: &mut StringHashMap<PackageInfo>,
    ) {
        for (name, kind) in list_dir(path) {
            if name.starts_with(b".") || (depth > 0 && kind == FileKind::SymLink) {
                continue;
            }
            let mut entry_path = path.push_scoped(&name);
            if !name.starts_with(b"@") {
                Self::scan_package(&mut entry_path, depth, log, out);
            } else {
                for (scoped_name, scoped_kind) in list_dir(&entry_path) {
                    if scoped_name.starts_with(b".")
                        || (depth > 0 && scoped_kind == FileKind::SymLink)
                    {
                        continue;
                    }
                    Self::scan_package(&mut entry_path.push_scoped(&scoped_name), depth, log, out);
                }
            }
        }
    }

    fn scan_package(
        path: &mut Path,
        depth: usize,
        log: &Log,
        out: &mut StringHashMap<PackageInfo>,
    ) {
        if let Some(info) = read_package_info(path, log) {
            if let (Some(name), Some(version)) = (&info.name, &info.version) {
                let key = disk_key(name, version);
                if !out.contains_key(&key[..]) {
                    let _ = out.put(&key, info);
                }
            }
        }
        if depth < MAX_SCAN_DEPTH {
            Self::scan_node_modules(&mut path.push_scoped(b"node_modules"), depth + 1, log, out);
        }
    }
}

fn plural(n: usize) -> &'static str {
    if n == 1 { "" } else { "s" }
}

fn print_text(entries: &[Entry], long: bool, checked: usize, summary: bool) {
    if entries.is_empty() {
        bun_core::pretty!("No packages to list");
        if summary {
            bun_core::pretty!(
                " <d>(checked {} package{} in bun.lock)<r> ",
                checked,
                plural(checked)
            );
            Output::print_start_end_stdout(
                bun_core::start_time(),
                bun_core::time::nano_timestamp(),
            );
        }
        bun_core::pretty!("\n");
        return;
    }

    let mut licenses = 0;
    for group in entries.chunk_by(|a, b| a.license == b.license) {
        if licenses > 0 {
            Output::print(format_args!("\n"));
        }
        licenses += 1;
        bun_core::prettyln!(
            "<b>{}<r> <d>({})<r>",
            escape_control_chars(&group[0].license),
            group.len()
        );
        for (i, entry) in group.iter().enumerate() {
            let last = i + 1 == group.len();
            bun_core::pretty!(
                "<d>{}<r> {}<d>@{}<r>",
                if last { "└──" } else { "├──" },
                bun_core::fmt::escape_control_chars(&entry.name),
                bun_core::fmt::for_terminal(BStr::new(&entry.version))
            );
            if entry.dev_only {
                bun_core::pretty!(" <d>(dev)<r>");
            }
            Output::print(format_args!("\n"));
            if long {
                for field in [&entry.author, &entry.description, &entry.homepage]
                    .into_iter()
                    .flatten()
                {
                    if last {
                        bun_core::prettyln!("    <d>{}<r>", escape_control_chars(field));
                    } else {
                        bun_core::prettyln!("<d>│   {}<r>", escape_control_chars(field));
                    }
                }
            }
        }
    }

    if summary {
        bun_core::pretty!(
            "\n<b>{}<r> package{} across {} license{} <d>(checked {} package{} in bun.lock)<r> ",
            entries.len(),
            plural(entries.len()),
            licenses,
            plural(licenses),
            checked,
            plural(checked)
        );
        Output::print_start_end_stdout(bun_core::start_time(), bun_core::time::nano_timestamp());
        bun_core::pretty!("\n");
    }
}

fn json_string(out: &mut Vec<u8>, s: &[u8]) {
    let _ = write!(
        out,
        "{}",
        bun_core::fmt::format_json_string_utf8(s, Default::default())
    );
}

fn print_json(entries: &[Entry]) {
    let mut out: Vec<u8> = Vec::new();

    if entries.is_empty() {
        out.extend_from_slice(b"{}\n");
        let _ = Output::writer().write_all(&out);
        return;
    }

    out.extend_from_slice(b"{\n");
    let by_license = entries.chunk_by(|a, b| a.license == b.license);
    for (license_index, same_license) in by_license.enumerate() {
        let license = &same_license[0].license;

        if license_index > 0 {
            out.extend_from_slice(b",\n");
        }
        out.extend_from_slice(b"  ");
        json_string(&mut out, license);
        out.extend_from_slice(b": [");

        let by_name = same_license.chunk_by(|a, b| a.name == b.name);
        for (name_index, same_name) in by_name.enumerate() {
            if name_index > 0 {
                out.push(b',');
            }
            out.extend_from_slice(b"\n    {\n      \"name\": ");
            json_string(&mut out, &same_name[0].name);
            let mut kept: Vec<&Entry> = Vec::new();
            for entry in same_name {
                if kept
                    .last()
                    .is_none_or(|previous| previous.version != entry.version)
                {
                    kept.push(entry);
                }
            }
            out.extend_from_slice(b",\n      \"versions\": [");
            for (i, entry) in kept.iter().enumerate() {
                if i > 0 {
                    out.extend_from_slice(b", ");
                }
                let version = redacted(BStr::new(&entry.version)).to_string();
                json_string(&mut out, version.as_bytes());
            }
            out.extend_from_slice(b"],\n      \"paths\": [");
            for (i, entry) in kept.iter().enumerate() {
                if i > 0 {
                    out.extend_from_slice(b", ");
                }
                json_string(&mut out, &entry.path);
            }
            out.extend_from_slice(b"],\n      \"license\": ");
            json_string(&mut out, license);
            let newest = &same_name[same_name.len() - 1];
            let extra: [(&[u8], &Option<Box<[u8]>>); 3] = [
                (b"author", &newest.author),
                (b"description", &newest.description),
                (b"homepage", &newest.homepage),
            ];
            for (key, value) in extra {
                if let Some(value) = value {
                    out.extend_from_slice(b",\n      \"");
                    out.extend_from_slice(key);
                    out.extend_from_slice(b"\": ");
                    json_string(&mut out, value);
                }
            }
            out.extend_from_slice(b"\n    }");
        }

        out.extend_from_slice(b"\n  ]");
    }
    out.extend_from_slice(b"\n}\n");

    let _ = Output::writer().write_all(&out);
}
