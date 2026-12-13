//! Reads a tsconfig.json and the files that it extends: `parseTSConfig` in esbuild's resolver.
//!
//! This doesn't use module resolution or `DirInfo`. The rules differ, and the caller is filling that cache under its lock.

use crate::package_json::{ConditionsMap, ESModule, ExportsMap, Package, Resolution, Status};
use crate::resolve_keeping_sep;
use crate::tsconfig_json::{JsonCache, TSConfigJSON};
use bstr::BStr;
use bun_ast::{E, ExprData, Loc, Log, Source};
use bun_core::{StackCheck, handle_oom, strings};
use bun_errno::SystemErrno;
use bun_options_types::tsconfig::TSJSX;
use bun_parsers::json_parser::ParsedJson;
use bun_paths::Path;
use bun_paths::portable::from_portable_rooted;
use bun_sys::{ExistsAtType, Fd};

/// A base is read once for each way that leads to it, and "extends" arrays multiply the ways.
const MAX_BASE_CONFIGS: usize = 256;

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum FollowedExtends {
    None,
    /// For a dependency. Most packages publish their tsconfig.json by accident.
    PlainChain,
    All,
}

pub struct TSConfigLoader<'a> {
    /// Moved to `callers_log` after each file: a log knows a source by its address, and these are freed.
    pub(crate) log: Log,
    callers_log: &'a Log,
    pub(crate) json_cache: &'a mut JsonCache,
    /// `${configDir}`: the directory of the file that no other extends.
    pub(crate) config_dir: &'a [u8],
    /// What is wrong with the latest "paths" unless a file that is still to come sets "baseUrl".
    pub(crate) warnings_without_base_url: Log,
    pub(crate) follows: FollowedExtends,
    /// `Resolver::warns_about_tsconfig`
    pub(crate) warns: bool,
    /// The files that are being parsed, each extending the next.
    visited: Vec<Box<[u8]>>,
    /// One of `visited` was found by the name of a package.
    is_in_package: bool,
    /// Each of `visited` is the only base of the one before, which is outside of node_modules and has its exact path.
    pub(crate) is_plain_chain: bool,
    /// The latest "jsx" of a plain chain. Projects rely on "preserve" keeping this one and no other.
    pub(crate) jsx_of_project: TSJSX,
    base_count: usize,
}

impl<'a> TSConfigLoader<'a> {
    pub fn new(log: &'a Log, json_cache: &'a mut JsonCache) -> Self {
        let new_log = || {
            let new = Log::init();
            new.level.set(log.level.get());
            new
        };
        Self {
            log: new_log(),
            callers_log: log,
            json_cache,
            config_dir: b"",
            warnings_without_base_url: new_log(),
            follows: FollowedExtends::None,
            warns: false,
            visited: Vec::new(),
            is_in_package: false,
            is_plain_chain: true,
            jsx_of_project: TSJSX::Preserve,
            base_count: 0,
        }
    }

    /// `None`: a syntax error, which is in the log.
    pub fn load(mut self, file: &'a [u8], contents: &[u8]) -> Option<Box<TSConfigJSON>> {
        self.config_dir = bun_paths::dirname(file).unwrap_or_default();
        let result = self.parse_tsconfig_from_source(file, contents);
        self.log.append_to(self.callers_log);
        let mut result = result?;
        if !result.has_base_url() {
            result.remove_paths_that_need_base_url();
            self.warnings_without_base_url.append_to(self.callers_log);
        }
        Some(result)
    }

    fn parse_tsconfig_from_source(
        &mut self,
        file: &[u8],
        contents: &[u8],
    ) -> Option<Box<TSConfigJSON>> {
        self.visited.push(file.into());
        let result = TSConfigJSON::parse(self, &Source::init_path_string(file, contents));
        self.visited.pop();
        result
    }

    /// The base config that `source` names at `loc`.
    pub(crate) fn extends(
        &mut self,
        source: &Source,
        extends: &[u8],
        loc: Loc,
        is_in_array: bool,
    ) -> Option<Box<TSConfigJSON>> {
        let name = BStr::new(extends);
        if self.base_count == MAX_BASE_CONFIGS || !StackCheck::init().is_safe_to_recurse() {
            self.warn(
                source,
                loc,
                format_args!("Too many base config files to read \"{name}\""),
            );
            return None;
        }
        self.base_count += 1;

        let file_dir = source.path.source_dir();
        let extends = &*bun_sys::converted_spelling(extends, from_portable_rooted);
        let exact_path = (!is_in_array && !source.path.is_node_module())
            .then(|| resolve_keeping_sep(&[file_dir, extends]));
        let (file, is_in_package) = if self.follows == FollowedExtends::PlainChain {
            (Path::from(exact_path.as_ref()?.as_bytes()), false)
        } else if let Some(file) = find_base_config_by_name(file_dir, extends) {
            (file, true)
        } else {
            // Unlike tsc, Bun also takes a name that is no package's, such as "base.json", for a relative path.
            (
                find_base_config_by_path(file_dir, extends),
                self.is_in_package,
            )
        };
        if self.visited.iter().any(|it| **it == *file.as_bytes()) {
            self.warn(
                source,
                loc,
                format_args!("Base config file \"{name}\" forms cycle"),
            );
            return None;
        }
        match read_file(&file) {
            Ok(contents) => {
                self.log.append_to(self.callers_log);
                let was_in_package = core::mem::replace(&mut self.is_in_package, is_in_package);
                let was_plain_chain = self.is_plain_chain;
                self.is_plain_chain &=
                    exact_path.is_some_and(|it| it.as_bytes() == file.as_bytes());
                let base = self.parse_tsconfig_from_source(&file, &contents);
                self.is_plain_chain = was_plain_chain;
                self.is_in_package = was_in_package;
                if is_in_package && self.log.has_errors() {
                    self.log.reset();
                    self.warn(
                        source,
                        loc,
                        format_args!("Cannot parse base config file \"{name}\""),
                    );
                    return None;
                }
                self.log.append_to(self.callers_log);
                let mut base = base?;
                base.is_base_url_from_package |= is_in_package;
                return Some(base);
            }
            Err(crate::Error::Sys(SystemErrno::ENOENT | SystemErrno::ENOTDIR)) => {
                self.warn(
                    source,
                    loc,
                    format_args!("Cannot find base config file \"{name}\""),
                );
            }
            Err(err) => self.warn(
                source,
                loc,
                format_args!("Cannot read base config file \"{name}\": {}", err.name()),
            ),
        }
        None
    }

    pub(crate) fn warns_about_options_in(&self, source: &Source) -> bool {
        let is_base = self.visited.len() > 1;
        (self.warns || !is_base) && !source.path.is_node_module()
    }

    /// A warning in a build, otherwise a debug message: programs are often deployed without their base configs.
    pub(crate) fn warn(&self, source: &Source, loc: Loc, text: core::fmt::Arguments<'_>) {
        if self.warns && !source.path.is_node_module() {
            (self.log).add_range_warning_fmt(Some(source), source.range_of_string(loc), text);
        } else {
            self.log.add_debug_fmt(Some(source), loc, text);
        }
    }
}

fn find_base_config_by_name(file_dir: &[u8], extends: &[u8]) -> Option<Path> {
    let specifier = &*bun_paths::to_portable(extends);
    let file = match specifier {
        [b'#', ..] => find_base_config_in_imports(file_dir, specifier),
        _ if bun_paths::is_package_path(specifier) => {
            find_base_config_in_package(file_dir, specifier)
        }
        _ => None,
    }?;
    // tsc resolves symlinks only here. esbuild does for every config file, which moves its "paths".
    let mut buf = bun_paths::path_buffer_pool::get();
    Some(bun_sys::realpath(&file, &mut buf).map_or(file, Path::from))
}

/// The file may not exist.
fn find_base_config_by_path(file_dir: &[u8], extends: &[u8]) -> Path {
    if matches!(extends, b"." | b"..") {
        return Path::resolve(&[file_dir, extends, b"tsconfig.json"]);
    }
    let mut file = resolve_keeping_sep(&[file_dir, extends]);
    if !file.ends_with(b".json") && !is_file(&file) {
        file.extend_from_slice(b".json");
    }
    file
}

fn find_base_config_in_imports(file_dir: &[u8], specifier: &[u8]) -> Option<Path> {
    let package = Manifest::nearest(file_dir)?;
    let imports = package.imports.as_ref()?;
    let target = with_esm(&|esm| esm.resolve_imports(specifier, &imports.root));
    match target.status {
        Status::PackageResolve => find_base_config_in_package(&package.dir, &target.path),
        _ => package.file_of(&target),
    }
}

/// Where esbuild's order differs from tsc's, this has tsc's, to find the file that `bun check` finds.
#[optimize(size)]
fn find_base_config_in_package(file_dir: &[u8], specifier: &[u8]) -> Option<Path> {
    let name = Package::parse_name(specifier).filter(|name| !name.is_empty())?;
    let subpath = [b".", specifier.strip_prefix(name)?].concat();
    let find_in_node_modules = |dir: &[u8]| {
        let package_dir = Path::resolve(&[dir, b"node_modules", name]);
        let package = Manifest::read(&package_dir);
        if let Some(package) = package.as_ref().filter(|it| it.exports.is_some()) {
            return package.exported_file(&subpath);
        }
        let path = Path::resolve(&[&package_dir, &subpath]);
        let find_in_tsconfig_field = || {
            let package = package
                .filter(|_| subpath == b".")
                .or_else(|| Manifest::read(&path))?;
            let path = Path::resolve(&[&path, &from_portable_rooted(&package.tsconfig?)]);
            find_as_file(&path).or_else(|| find_as_directory(&path))
        };
        (find_as_file(&path).or_else(find_in_tsconfig_field)).or_else(|| find_as_directory(&path))
    };
    bun_paths::ancestors(file_dir)
        .filter(|dir| bun_paths::basename(dir) != b"node_modules")
        .find_map(find_in_node_modules)
        .or_else(|| {
            Manifest::nearest(file_dir)
                .filter(|it| it.name.as_deref() == Some(name))?
                .exported_file(&subpath)
        })
}

fn find_as_file(path: &[u8]) -> Option<Path> {
    let mut file = Path::from(path);
    if !file.ends_with(b".json") {
        file.extend_from_slice(b".json");
    }
    Some(file).filter(is_file)
}

fn find_as_directory(path: &[u8]) -> Option<Path> {
    Some(Path::from_parts(&[path, b"tsconfig.json"])).filter(is_file)
}

fn read_file(path: &[u8]) -> crate::CrateResult<Vec<u8>> {
    if strings::contains_char(path, 0) {
        return Err(SystemErrno::ENOENT.into());
    }
    crate::cache::Fs::read_file_and_close(path, Fd::INVALID)
}

fn is_file(path: &Path) -> bool {
    !strings::contains_char(path, 0)
        && matches!(
            bun_sys::exists_at_type(Fd::cwd(), path),
            Ok(ExistsAtType::File)
        )
}

/// With tsc's conditions and not a resolver's, because every resolver of the process shares the result.
fn with_esm(resolve: &dyn Fn(&mut ESModule<'_>) -> Resolution) -> Resolution {
    let mut conditions = ConditionsMap::default();
    for condition in [&b"default"[..], b"node", b"require", b"types"] {
        handle_oom(conditions.put(condition, ()));
    }
    resolve(&mut ESModule {
        debug_logs: None,
        conditions: &conditions,
        stack_check: StackCheck::init(),
    })
}

/// The fields of a package.json that lead to a base config. A `PackageJSON` would never be freed.
struct Manifest {
    dir: Path,
    name: Option<Box<[u8]>>,
    tsconfig: Option<Box<[u8]>>,
    exports: Option<ExportsMap>,
    imports: Option<ExportsMap>,
}

impl Manifest {
    fn nearest(dir: &[u8]) -> Option<Manifest> {
        bun_paths::ancestors(dir).find_map(Manifest::read)
    }

    fn read(dir: &[u8]) -> Option<Manifest> {
        let file = Path::from_parts(&[dir, b"package.json"]);
        let contents = read_file(&file).ok()?;
        let source = Source::init_path_string(file.as_bytes(), &contents[..]);
        let ignored = Log::init();
        let json = ParsedJson::parse_package_json(&source, &ignored).ok()?;
        let ExprData::EObjectJSON(object) = &json.root.data else {
            return None;
        };
        let string = |key: &[u8]| E::ObjectJSON::get(object, key)?.as_str().map(Box::from);
        let map =
            |key: &[u8]| ExportsMap::parse(&source, &ignored, json.root.as_property(key)?.expr);
        Some(Manifest {
            dir: Path::from(dir),
            name: string(b"name"),
            tsconfig: string(b"tsconfig"),
            exports: map(b"exports"),
            imports: map(b"imports"),
        })
    }

    fn exported_file(&self, subpath: &[u8]) -> Option<Path> {
        let exports = self.exports.as_ref()?;
        self.file_of(&with_esm(&|esm| esm.resolve(b"/", subpath, &exports.root)))
    }

    fn file_of(&self, resolution: &Resolution) -> Option<Path> {
        let is_found = matches!(
            resolution.status,
            Status::Exact | Status::ExactEndsWithStar | Status::Inexact
        );
        let path = bun_paths::without_leading_sep(&resolution.path);
        (is_found && path.ends_with(b".json"))
            .then(|| Path::resolve(&[&self.dir, path]))
            .filter(is_file)
    }
}
