mod declarations;
mod entry_points;
mod package_files;
mod typed_files;

use bstr::BStr;
use bun_alloc::Arena;
use bun_ast::Expr;
use bun_bundler::options::default_root_dir;
use bun_core::{Global, Output, strings};
use bun_options_types::context::ContextData;
use bun_paths::{ParentEqual, Path, without_trailing_sep};

use super::entry_points::find_file;

pub(crate) use self::declarations::add_declaration_files;
pub(crate) use self::package_files::add_package_files;
pub(crate) use self::typed_files::{TypedOutputs, add_typed_files};
use super::configuration::{exit_without_entry_point, load_script_as_code};
use crate::cli::script_or_command::nearest_package_json;

const EXTERNAL_PACKAGE_FIELDS: [&[u8]; 3] = [
    b"dependencies",
    b"peerDependencies",
    b"optionalDependencies",
];

const URL_SYNTAX: &[u8] = b"#?%*";

#[derive(Debug, PartialEq, Eq)]
pub(super) enum LibraryError {
    OutdirHoldsProject { outdir: Vec<u8> },
    EntryPointInsideOutdir { entry_point: Vec<u8> },
    BackslashInEntryPoint { entry_point: Vec<u8> },
    UrlSyntaxInExport { path: Vec<u8> },
    UnparsablePackageJson { path: Vec<u8> },
    NoEntryPoint { directory: Vec<u8> },
}

impl LibraryError {
    fn write_message(&self, out: &mut Vec<u8>) {
        let mut write = |parts: &[&[u8]]| out.extend_from_slice(&parts.concat());
        match self {
            Self::OutdirHoldsProject { outdir } => write(&[
                b"--library writes a package.json into --outdir, so --outdir can't be the project folder (",
                outdir,
                b"). Use a folder inside it, such as --outdir=dist",
            ]),
            Self::EntryPointInsideOutdir { entry_point } => write(&[
                b"the entry point ",
                entry_point,
                b" is inside --outdir, where it would be overwritten. Choose another --outdir",
            ]),
            Self::BackslashInEntryPoint { entry_point } => write(&[
                b"the entry point ",
                entry_point,
                b" has a backslash in its name, which is a separator in package.json",
            ]),
            Self::UrlSyntaxInExport { path } => write(&[
                b"could not add ",
                bun_core::fmt::quote(path).to_string().as_bytes(),
                b" to \"exports\" in package.json: #, ?, % and * have a special meaning there",
            ]),
            Self::UnparsablePackageJson { path } => write(&[path, b" could not be parsed"]),
            Self::NoEntryPoint { directory } => write(&[
                b"No entry point. There is no \"exports\", \"module\" or \"main\" in package.json that is a source file, and no index.ts, index.tsx, index.mts or index.js in ",
                directory,
                b" or in its src folder",
            ]),
        }
    }

    #[cold]
    pub(super) fn exit(&self) -> ! {
        let mut message = Vec::new();
        self.write_message(&mut message);
        if let Self::NoEntryPoint { .. } = self {
            exit_without_entry_point("bun build", " --library", &message);
        }
        Output::err_generic("{}", (BStr::new(&message),));
        if let Self::UrlSyntaxInExport { .. } = self {
            bun_core::note!("Rename the entry point or its folder");
        }
        Global::exit(1);
    }
}

struct Project {
    directory: Vec<u8>,
    package_json: Option<PackageJsonFile>,
}

struct PackageJsonFile {
    path: Vec<u8>,
    contents: Vec<u8>,
}

impl Project {
    fn find(working_directory: &[u8]) -> Project {
        match nearest_package_json(working_directory) {
            Some((directory, path, contents)) => Project {
                directory: directory.to_vec(),
                package_json: Some(PackageJsonFile { path, contents }),
            },
            None => Project {
                directory: without_trailing_sep(working_directory).to_vec(),
                package_json: None,
            },
        }
    }

    // The result refers to `self` and to `arena`.
    fn parse_package_json(&self, arena: &Arena) -> Result<Option<Expr>, LibraryError> {
        let Some(file) = &self.package_json else {
            return Ok(None);
        };
        bun_ast::initialize_store();
        let source = bun_ast::Source::init_path_string(&file.path[..], &file.contents[..]);
        let log = bun_ast::Log::init();
        match bun_parsers::json::parse_package_json_utf8(&source, &log, arena) {
            Ok(root) => Ok(Some(root)),
            Err(_) => Err(LibraryError::UnparsablePackageJson {
                path: file.path.clone(),
            }),
        }
    }
}

fn absolute_path(working_directory: &[u8], path: &[u8]) -> Vec<u8> {
    Path::resolve(&[working_directory, path]).to_vec()
}

/// `path` with its links followed, as far as it exists.
fn real_path(path: &[u8]) -> Vec<u8> {
    let mut buffer = bun_paths::path_buffer_pool::get();
    for existing in bun_paths::ancestors::<u8>(path) {
        if let Ok(real) = bun_sys::realpath(&Path::from(existing), &mut buffer) {
            let below = bun_paths::strip_prefix(path, existing).unwrap_or_default();
            return absolute_path(real, below);
        }
    }
    path.to_vec()
}

struct Outdir {
    real_path: Vec<u8>,
}

impl Outdir {
    fn find(
        working_directory: &[u8],
        written: &[u8],
        project: &Project,
    ) -> Result<Outdir, LibraryError> {
        let path = absolute_path(working_directory, written);
        let outdir = Outdir {
            real_path: real_path(&path),
        };
        match outdir.is_on_the_way_to(&project.directory) {
            true => Err(LibraryError::OutdirHoldsProject { outdir: path }),
            false => Ok(outdir),
        }
    }

    /// Whether `path` ends in this folder or leaves it again by a link.
    fn is_on_the_way_to(&self, path: &[u8]) -> bool {
        bun_paths::ancestors::<u8>(path)
            .any(|it| bun_paths::strip_prefix(&real_path(it), &self.real_path).is_some())
    }
}

fn find_default_entry_points(
    working_directory: &[u8],
    outdir: &[u8],
) -> Result<Vec<Box<[u8]>>, LibraryError> {
    let project = Project::find(working_directory);
    let outdir = Outdir::find(working_directory, outdir, &project)?;
    let arena = Arena::new();
    let package_json = project.parse_package_json(&arena)?;
    let found = entry_points::find_entry_points(&project.directory, package_json.as_ref(), &outdir);
    if found.is_empty() {
        return Err(LibraryError::NoEntryPoint {
            directory: project.directory,
        });
    }
    Ok(found)
}

fn find_external_packages(
    working_directory: &[u8],
    outdir: &[u8],
    entry_points: &[Box<[u8]>],
) -> Result<Vec<Box<[u8]>>, LibraryError> {
    let project = Project::find(working_directory);
    let outdir = Outdir::find(working_directory, outdir, &project)?;
    let is_overwritten = |entry_point: &[u8]| {
        outdir.is_on_the_way_to(&absolute_path(working_directory, entry_point))
    };
    if let Some(entry_point) = entry_points.iter().find(|it| is_overwritten(it)) {
        return Err(LibraryError::EntryPointInsideOutdir {
            entry_point: entry_point.to_vec(),
        });
    }
    let has_backslash =
        |entry_point: &[u8]| strings::contains_char(bun_paths::basename(entry_point), b'\\');
    if let Some(entry_point) = entry_points.iter().find(|it| has_backslash(it)) {
        return Err(LibraryError::BackslashInEntryPoint {
            entry_point: entry_point.to_vec(),
        });
    }
    let arena = Arena::new();
    let mut packages: Vec<Box<[u8]>> = Vec::new();
    if let Some(package_json) = project.parse_package_json(&arena)? {
        for field in EXTERNAL_PACKAGE_FIELDS {
            if let Some(dependencies) = package_json.get(field) {
                dependencies.for_each_property(|name, _, _| packages.push(name.into()));
            }
        }
    }
    Ok(packages)
}

/// `default_root_dir` misses it from nine entry points on, and for two spellings of one folder.
fn find_shared_folder(working_directory: &[u8], entry_points: &[Box<[u8]>]) -> Option<Vec<u8>> {
    // Only the resolver knows where a folder, a package or a name without an extension leads.
    let files = (entry_points.iter()).map(|it| find_file(working_directory, it));
    let files: Vec<Box<[u8]>> = files.collect::<Option<_>>()?;
    let shared = bun_paths::common_ancestor(files.iter().map(|it| bun_paths::dirname_or_root(it)))?;
    let default = absolute_path(working_directory, default_root_dir(entry_points));
    // From further up, an index file in `default` would lose ".", and names could have the folder of the checkout.
    let holds = |a: &[u8], b: &[u8]| bun_paths::is_parent_or_equal(a, b) != ParentEqual::Unrelated;
    let holds_default = holds(shared, &default) || holds(&real_path(shared), &real_path(&default));
    (!holds_default).then(|| shared.to_vec())
}

#[cold]
pub(crate) fn configure_library(ctx: &mut ContextData) {
    let working_directory = ctx.args.absolute_working_dir.as_deref().unwrap_or_default();
    // After a link, `..` leads to another folder for the system than for the checks.
    if bun_paths::components(&ctx.bundler_options.outdir).any(|it| it == b"..") {
        let outdir = absolute_path(working_directory, &ctx.bundler_options.outdir);
        let outdir = Path::relative(working_directory, &outdir);
        let outdir: &[u8] = if outdir.is_empty() { b"." } else { &outdir };
        ctx.bundler_options.outdir = outdir.into();
    }
    ctx.args.entry_points = bun_bundler::entry_point_globs::expand(&ctx.args.entry_points, None);
    if ctx.args.entry_points.is_empty() {
        let found = find_default_entry_points(working_directory, &ctx.bundler_options.outdir);
        ctx.args.entry_points = found.unwrap_or_else(|error| error.exit());
    }
    if ctx.bundler_options.root_dir.is_empty()
        && let Some(folder) = find_shared_folder(working_directory, &ctx.args.entry_points)
    {
        ctx.bundler_options.root_dir = folder.into();
    }
    let packages = find_external_packages(
        working_directory,
        &ctx.bundler_options.outdir,
        &ctx.args.entry_points,
    );
    ctx.args
        .external
        .extend(packages.unwrap_or_else(|error| error.exit()));
    load_script_as_code(ctx);
}

/// `write_package_json` knows all names, but the JavaScript is in `outdir` by then.
#[cold]
pub(crate) fn check_names_of_entry_points(ctx: &ContextData, root_directory: &[u8]) {
    let working_directory = ctx.args.absolute_working_dir.as_deref().unwrap_or_default();
    let is_in_name = |it: &[u8]| strings::contains(&ctx.bundler_options.entry_naming, it);
    for entry_point in &ctx.args.entry_points {
        let source = real_path(&absolute_path(working_directory, entry_point));
        let path = bun_paths::strip_prefix(&source, root_directory).unwrap_or_default();
        if strings::index_of_any(path, URL_SYNTAX).is_some()
            && is_in_name(b"[dir]")
            && is_in_name(b"[name]")
            && declarations::declaration_path(path).is_some()
            && bun_sys::exists(&source)
        {
            let path = bun_paths::to_portable(path).to_vec();
            LibraryError::UrlSyntaxInExport { path }.exit();
        }
    }
}
