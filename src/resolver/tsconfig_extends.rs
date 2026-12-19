//! Finds the file that "extends" names, as tsc does. The resolver is locked meanwhile, so this asks the disk itself.

use bun_ast::{E, ExprData, Log, Source};
use bun_core::{StackCheck, strings};
use bun_parsers::json_parser::ParsedJson;
use bun_paths::Path;
use bun_paths::portable::from_portable_rooted;
use bun_sys::{ExistsAtType, Fd};

use crate::package_json::{ConditionsMap, ESModule, ExportsMap, Package, Resolution, Status};

/// For an `extends` that is not the exact path of a file.
pub(crate) fn find_base_config(file_dir: &[u8], extends: &[u8]) -> Option<Path> {
    if strings::contains_char(extends, 0) {
        return None;
    }
    let specifier = &*bun_paths::to_portable(extends);
    let file = match specifier {
        b"." | b".." => return find_as_directory(&Path::resolve(&[file_dir, extends])),
        [b'#', ..] => find_in_imports(file_dir, specifier)?,
        _ if bun_paths::is_package_path(specifier) => find_in_package(file_dir, specifier)?,
        _ => return find_as_file(&crate::resolve_keeping_sep(&[file_dir, extends])),
    };
    // The paths in the config of a linked package start where it really is.
    let mut buf = bun_paths::path_buffer_pool::get();
    Some(bun_sys::realpath(&file, &mut buf).map_or(file, Path::from))
}

fn find_in_imports(file_dir: &[u8], specifier: &[u8]) -> Option<Path> {
    let package = Manifest::nearest(file_dir)?;
    let imports = package.imports.as_ref()?;
    let target = with_esm(&|esm| esm.resolve_imports(specifier, &imports.root));
    match target.status {
        Status::PackageResolve => find_in_package(&package.dir, &target.path),
        _ => package.file_of(&target),
    }
}

#[optimize(size)]
fn find_in_package(file_dir: &[u8], specifier: &[u8]) -> Option<Path> {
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

pub(crate) fn is_file(path: &Path) -> bool {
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
        conditions.put(condition, ());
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
        let contents = crate::cache::Fs::read_file_and_close(&file, Fd::INVALID).ok()?;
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
