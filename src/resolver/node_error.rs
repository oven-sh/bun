//! What Node.js says where a resolution fails.
//! https://github.com/nodejs/node/blob/v26.12.1/lib/internal/modules/esm/resolve.js

use bstr::BStr;
use bun_core::strings;
use bun_paths::Path;
use bun_sys::permission::namespaced;

use crate::dir_info::DirInfoRef;
use crate::package_json::{ExportsMap, PackageJSON, Resolution, Status};

pub struct NodeError {
    pub code: &'static str,
    pub message: String,
    pub location: Option<Location>,
    /// `error.requestPath` is the specifier.
    pub has_request_path: bool,
}

pub enum Location {
    /// `error.url`, as a path.
    Url(Box<[u8]>),
    /// `error.path`
    Path(Box<[u8]>),
}

#[derive(Clone, Copy)]
pub struct Importer<'a> {
    pub path: &'a [u8],
    pub is_esm: bool,
}

/// What the resolver came across since this was last reset.
#[derive(Default)]
pub struct Findings {
    pub(crate) refusal: Option<Box<Refusal>>,
    pub(crate) folder_without_entry_point: Option<DirInfoRef>,
    pub(crate) import_targets_package: bool,
    pub folder_with_unreadable_package_json: Option<&'static [u8]>,
    /// `require()` got the index file of this package.
    pub package_with_invalid_main: Option<&'static PackageJSON>,
    /// The entry point of this package came from its "main" or its index file.
    pub package_with_legacy_main: Option<&'static PackageJSON>,
    /// The text of DEP0166, up to the importer.
    pub double_slash_warning: Option<String>,
}

#[cold]
#[optimize(size)]
pub(crate) fn double_slash_warning(package: &PackageJSON, request: &[u8], target: &[u8]) -> String {
    let (field, map) = match request.starts_with(b"#") {
        true => ("imports", &package.imports),
        false => ("exports", &package.exports),
    };
    format!(
        "Use of deprecated double slash resolving \".{}\" for module request \"{}\" matched to \"{}\" in the \"{field}\" field module resolution of the package at {}",
        BStr::new(Path::from(target).into_portable().as_bytes()),
        BStr::new(request),
        BStr::new((map.as_ref().and_then(|map| map.key_for(request))).unwrap_or(request)),
        BStr::new(package.source.path.text),
    )
}

/// "exports" or "imports" led to no file.
pub(crate) struct Refusal {
    status: Status,
    package_json: Box<[u8]>,
    /// `.`, `./subpath` or `#name`
    request: Box<[u8]>,
    key: Box<[u8]>,
    /// [`Resolution::path`]
    detail: Box<[u8]>,
}

impl NodeError {
    pub fn new(code: &'static str, message: String) -> NodeError {
        NodeError {
            code,
            message,
            location: None,
            has_request_path: false,
        }
    }

    pub fn invalid_specifier(specifier: &[u8], reason: &str, importer: &[u8]) -> NodeError {
        let (specifier, importer) = (BStr::new(specifier), BStr::new(importer));
        NodeError::new(
            "ERR_INVALID_MODULE_SPECIFIER",
            format!("Invalid module \"{specifier}\" {reason} imported from {importer}"),
        )
    }

    pub fn encoded_separator(file: &[u8], importer: &[u8]) -> NodeError {
        let reason = "must not include encoded \"/\" or \"\\\" characters";
        NodeError::invalid_specifier(file, reason, importer)
    }

    pub fn missing_file(file: &[u8], importer: &[u8]) -> NodeError {
        let (path, importer) = (BStr::new(file), BStr::new(importer));
        NodeError {
            location: Some(Location::Url(file.into())),
            ..NodeError::new(
                "ERR_MODULE_NOT_FOUND",
                format!("Cannot find module '{path}' imported from {importer}"),
            )
        }
    }

    pub fn directory_import(directory: &[u8], importer: &[u8]) -> NodeError {
        let (path, importer) = (BStr::new(directory), BStr::new(importer));
        NodeError {
            location: Some(Location::Url(directory.into())),
            ..NodeError::new(
                "ERR_UNSUPPORTED_DIR_IMPORT",
                format!(
                    "Directory import '{path}' is not supported resolving ES modules imported from {importer}"
                ),
            )
        }
    }

    pub fn invalid_package_json(
        path: &[u8],
        specifier: &[u8],
        importer: Importer<'_>,
    ) -> NodeError {
        let path = namespaced(path);
        let mut message = format!("Invalid package config {}", BStr::new(&path));
        if importer.is_esm {
            let (specifier, importer) = (BStr::new(specifier), BStr::new(importer.path));
            message += &format!(" while importing \"{specifier}\" from {importer}");
        }
        NodeError::new("ERR_INVALID_PACKAGE_CONFIG", message + ".")
    }

    fn import_not_defined(name: &[u8], package_json: Option<&[u8]>, importer: &[u8]) -> NodeError {
        if name == b"#" || name.ends_with(b"/") {
            let reason = "is not a valid internal imports specifier name";
            return NodeError::invalid_specifier(name, reason, importer);
        }
        let scope = package_json.map(|path| format!(" in package {}", BStr::new(path)));
        NodeError::new(
            "ERR_PACKAGE_IMPORT_NOT_DEFINED",
            format!(
                "Package import specifier \"{}\" is not defined{} imported from {}",
                BStr::new(name),
                scope.unwrap_or_default(),
                BStr::new(importer)
            ),
        )
    }
}

pub fn has_encoded_separator(path: &[u8]) -> bool {
    (crate::package_json::INVALID_PERCENT_CHARS.iter()).any(|it| strings::contains(path, it))
}

/// As `node`, the module loader refuses this `file:` URL.
pub fn refuses_encoded_separator(url: &[u8]) -> bool {
    bun_core::node_module_flags::pretends_to_be_node()
        && has_encoded_separator(&url[..strings::index_of_any(url, b"?#").unwrap_or(url.len())])
}

fn is_malformed(package_json: &Path) -> bool {
    bun_sys::File::read_from(bun_sys::Fd::cwd(), package_json).is_ok_and(|contents| {
        let arena = bun_alloc::Arena::new();
        let mut ast_memory = bun_ast::ASTMemoryAllocator::borrowing(&arena);
        let _ast_scope = ast_memory.enter();
        let source = bun_ast::Source::init_path_string(package_json.as_bytes(), &*contents);
        let log = bun_ast::Log::default();
        match bun_parsers::json::ParsedJson::parse_package_json(&source, &log) {
            Ok(json) => !json.root.is_object(),
            Err(error) => !matches!(error, bun_parsers::Error::StackOverflow),
        }
    })
}

fn is_valid_package_name(specifier: &[u8]) -> bool {
    crate::package_json::Package::parse_name(specifier).is_some_and(|name| {
        !name.starts_with(b".") && strings::index_of_any(name, b"%\\").is_none()
    })
}

impl Refusal {
    #[cold]
    pub(crate) fn new(
        resolution: &Resolution,
        package_json: &[u8],
        map: Option<&ExportsMap>,
        request: &[u8],
    ) -> Refusal {
        Refusal {
            status: resolution.status,
            package_json: package_json.into(),
            request: request.into(),
            key: (map.and_then(|map| map.key_for(request)).unwrap_or(request)).into(),
            detail: resolution.path.clone(),
        }
    }

    fn is_resolver_limit_error(&self) -> bool {
        use Status::{InvalidModuleSpecifier, InvalidPackageConfiguration};
        matches!(
            self.status,
            InvalidModuleSpecifier | InvalidPackageConfiguration
        ) && self.detail.is_empty()
    }

    #[optimize(size)]
    pub(crate) fn to_error(&self, importer: Importer<'_>) -> NodeError {
        let is_imports = self.request.starts_with(b"#");
        let field = if is_imports { "imports" } else { "exports" };
        let folder = bun_paths::dirname_or_root(&self.package_json);
        let file = || Path::from_parts(&[folder, &self.detail]);
        let is_own =
            bun_paths::is_parent_or_equal(folder, importer.path) == bun_paths::ParentEqual::Parent;
        let from = match importer.is_esm || is_own {
            true => format!(" imported from {}", BStr::new(importer.path)),
            false => String::new(),
        };
        let (package_json, request) = (BStr::new(&self.package_json), BStr::new(&self.request));
        let key = BStr::new(&self.key);
        match self.status {
            Status::InvalidModuleSpecifier if has_encoded_separator(&self.detail) => {
                NodeError::encoded_separator(&file(), importer.path)
            }
            Status::InvalidModuleSpecifier if strings::contains_char(&self.key, b'*') => {
                NodeError::new(
                    "ERR_INVALID_MODULE_SPECIFIER",
                    format!(
                        "Invalid module \"{request}\" request is not a valid match in pattern \"{key}\" for the \"{field}\" resolution of {package_json}{from}"
                    ),
                )
            }
            Status::InvalidPackageTarget => {
                let target =
                    bun_core::fmt::format_json_string_utf8(&self.detail, Default::default());
                let what = match &*self.key {
                    b"." => format!("\"exports\" main target {target} defined"),
                    _ => format!("\"{field}\" target {target} defined for '{key}'"),
                };
                let hint = match is_imports || matches!(*self.detail, [] | [b'.', b'/', ..]) {
                    true => "",
                    false => "; targets must start with \"./\"",
                };
                NodeError::new(
                    "ERR_INVALID_PACKAGE_TARGET",
                    format!("Invalid {what} in the package config {package_json}{from}{hint}"),
                )
            }
            Status::InvalidPackageConfiguration if !is_imports && *self.detail == *b"{" => {
                NodeError::new(
                    "ERR_INVALID_PACKAGE_CONFIG",
                    format!(
                        "Invalid package config {package_json}. \"exports\" cannot contain some keys starting with '.' and some not. The exports object must either be an object of package subpath keys or an object of main entry condition name keys only."
                    ),
                )
            }
            Status::UnsupportedDirectoryImport if importer.is_esm => {
                NodeError::directory_import(&file(), importer.path)
            }
            Status::ModuleNotFound if importer.is_esm => {
                NodeError::missing_file(&file(), importer.path)
            }
            Status::ModuleNotFound | Status::UnsupportedDirectoryImport => NodeError {
                location: Some(Location::Path(folder.into())),
                ..NodeError::new(
                    "MODULE_NOT_FOUND",
                    format!("Cannot find module '{}'", BStr::new(file().as_bytes())),
                )
            },
            _ if is_imports => {
                NodeError::import_not_defined(request, Some(package_json), importer.path)
            }
            _ => NodeError::new(
                "ERR_PACKAGE_PATH_NOT_EXPORTED",
                match &*self.request {
                    b"." => format!("No \"exports\" main defined in {package_json}{from}"),
                    _ => format!(
                        "Package subpath '{request}' is not defined by \"exports\" in {package_json}{from}"
                    ),
                },
            ),
        }
    }
}

impl crate::Resolver<'_> {
    /// `None` if there is no more to say than "not found".
    #[cold]
    pub fn explain_failure(
        &mut self,
        specifier: &[u8],
        importer: Importer<'_>,
    ) -> Option<NodeError> {
        if let Some(folder) = self.findings.folder_with_unreadable_package_json {
            let path = Path::from_parts(&[folder, b"package.json"]);
            let error = bun_sys::File::read_from(bun_sys::Fd::cwd(), &path).err()?;
            let path = namespaced(&path);
            let (path, reason) = (BStr::new(&path), error.uv_code_label()?.1);
            let message = format!("Cannot read package config {path}: {reason}.");
            return Some(NodeError::new("ERR_INVALID_PACKAGE_CONFIG", message));
        }
        if let Some(refusal) = &self.findings.refusal
            && *refusal.request != *b"#"
        {
            return (!refusal.is_resolver_limit_error()).then(|| refusal.to_error(importer));
        }
        let is_package = crate::is_package_path(specifier);
        if let Some(folder) = self.findings.folder_without_entry_point {
            let package_json = Path::from_parts(&[folder.abs_path, b"package.json"]);
            if folder.package_json.is_none() && is_malformed(&package_json) {
                let error = NodeError::invalid_package_json(&package_json, specifier, importer);
                return Some(error);
            }
            let main = folder.package_json.map_or(&b""[..], PackageJSON::main);
            let entry_point = if main.is_empty() { b"index.js" } else { main };
            let entry_point = Path::resolve(&[folder.abs_path, entry_point]);
            let entry_point = BStr::new(entry_point.as_bytes());
            if !importer.is_esm {
                return (!main.is_empty()).then(|| NodeError {
                    location: Some(Location::Path(package_json.as_bytes().into())),
                    has_request_path: true,
                    ..NodeError::new(
                        "MODULE_NOT_FOUND",
                        format!(
                            "Cannot find module '{entry_point}'. Please verify that the package.json has a valid \"main\" entry"
                        ),
                    )
                });
            }
            if crate::package_json::Package::parse_name(specifier) == Some(specifier) && is_package
            {
                let importer = BStr::new(importer.path);
                let message =
                    format!("Cannot find package '{entry_point}' imported from {importer}");
                return Some(NodeError::new("ERR_MODULE_NOT_FOUND", message));
            }
            let mut folder = Path::from(bun_paths::without_trailing_sep(folder.abs_path));
            folder.copy_trailing_sep_from(specifier);
            return Some(NodeError::directory_import(&folder, importer.path));
        }
        if self.findings.import_targets_package {
            return None;
        }
        if specifier.starts_with(b"#") {
            let scope = self.package_scope(importer.path);
            let has_imports = scope.is_some_and(|it| it.imports.is_some());
            let scope = scope.map(|it| it.source.path.text);
            return (importer.is_esm || has_imports)
                .then(|| NodeError::import_not_defined(specifier, scope, importer.path));
        }
        (importer.is_esm && is_package && !is_valid_package_name(specifier)).then(|| {
            NodeError::invalid_specifier(specifier, "is not a valid package name", importer.path)
        })
    }

    /// The nearest package.json above `file`, up to a `node_modules` folder.
    pub fn package_scope(&mut self, file: &[u8]) -> Option<&'static PackageJSON> {
        let mut folder = bun_paths::ancestors(file)
            .skip(1)
            .find_map(|folder| self.read_dir_info_ignore_error(folder));
        while let Some(it) = folder.filter(|it| !it.is_node_modules()) {
            if it.package_json.is_some() {
                return it.package_json;
            }
            folder = it.parent;
        }
        None
    }

    /// Where the package.json of the package that `specifier` starts with is, or would be.
    pub fn package_json_path(
        &mut self,
        specifier: &[u8],
        importer: &[u8],
    ) -> Result<Path, NodeError> {
        let name = crate::package_json::Package::parse_name(specifier)
            .filter(|_| is_valid_package_name(specifier))
            .ok_or_else(|| {
                NodeError::invalid_specifier(specifier, "is not a valid package name", importer)
            })?;
        if let Some(own) = self.package_scope(importer)
            && own.exports.is_some()
            && *own.name == *name
        {
            return Ok(Path::from(own.source.path.text));
        }
        for folder in bun_paths::ancestors(importer).skip(1) {
            let mut package = Path::from_parts(&[folder, b"node_modules", name]);
            if !strings::contains_char(&package, 0)
                && bun_sys::directory_exists_at(bun_sys::Fd::cwd(), &package).unwrap_or(false)
            {
                package.push(b"package.json");
                return Ok(package);
            }
        }
        let (name, importer) = (BStr::new(name), BStr::new(importer));
        let message = format!("Cannot find package '{name}' imported from {importer}");
        Err(NodeError::new("ERR_MODULE_NOT_FOUND", message))
    }
}
