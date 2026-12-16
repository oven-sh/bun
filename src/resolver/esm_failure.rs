//! Why "exports" or "imports" led to no file.

use bun_ast::{Data, ImportKind, Range, range_data};
use bun_core::StackCheck;
use bun_core::fmt::quote;
use bun_paths::Path;

use crate::package_json::{ESModule, Package, PackageJSON, Resolution, Status};
use crate::resolver::Resolver;
use crate::result::MatchResult;

pub struct EsmFailure {
    pub(crate) resolution: Resolution,
    /// Where and what was looked up: "./x" in "exports" or "#x" in "imports".
    /// `None` for a package that an executable has looked up in itself.
    pub(crate) lookup: Option<(&'static PackageJSON, Box<[u8]>)>,
}

impl EsmFailure {
    pub fn status(&self) -> Status {
        self.resolution.status
    }
}

impl Resolver<'_> {
    /// The notes for the error about `import_path`, which is what was resolved last.
    #[cold]
    #[optimize(size)]
    pub fn explain_esm_failure(&mut self, import_path: &[u8], kind: ImportKind) -> Box<[Data]> {
        let Some(EsmFailure {
            resolution,
            lookup: Some((package_json, key)),
        }) = self.esm_failure.take()
        else {
            return Box::default();
        };
        let json_path = package_json.source.path.text;
        let pretty_json_path = Path::relative(bun_core::top_level_dir(), json_path).into_portable();
        let json = quote(&pretty_json_path);
        let mut target = Path::from(&resolution.path[..]).into_portable();
        if target.starts_with(b"/") && resolution.status != Status::InvalidPackageTarget {
            target.prepend(b".");
        }
        let (path, to) = (quote(&key), quote(&target));

        let mut notes = vec![match resolution.status {
            Status::InvalidModuleSpecifier => format!("The path {path} is invalid for {json}"),
            Status::InvalidPackageTarget if !target.is_empty() => {
                format!("The package target {to} in {json} is invalid")
            }
            Status::InvalidPackageConfiguration | Status::InvalidPackageTarget => {
                format!("The package configuration in {json} has an invalid value")
            }
            Status::Undefined
            | Status::Null
            | Status::PackagePathNotExported
            | Status::PackagePathDisabled => {
                format!("The path {path} is not exported by {json}")
            }
            Status::PackageImportNotDefined => {
                format!("The package import {path} is not defined in the \"imports\" map of {json}")
            }
            Status::UndefinedNoConditionsMatch => {
                let conditions = self.opts.conditions.of_exports(kind).keys().iter();
                let active: Vec<String> = conditions.map(|it| quote(it).to_string()).collect();
                let active = active.join(", ");
                format!(
                    "None of the conditions for {path} in {json} match the active conditions ({active})"
                )
            }
            Status::UnsupportedDirectoryImport => {
                format!("Importing the directory {to} is forbidden by {json}")
            }
            Status::Exact
            | Status::ExactEndsWithStar
            | Status::Inexact
            | Status::PackageResolve
            | Status::ModuleNotFound => {
                format!("The module {to} that {json} names was not found on the file system")
            }
        }];

        // Try to resolve it using the old algorithm, and do a reverse lookup of that file
        let wanted: &[u8] = match resolution.status {
            Status::UnsupportedDirectoryImport => &target,
            _ => &key,
        };
        let package_dir = bun_paths::dirname_or_root(json_path);
        let mut found = MatchResult::default();
        if !import_path.starts_with(b"#")
            && let Some(name) = Package::parse_name(import_path)
            && import_path.strip_prefix(name) == key.strip_prefix(b".")
            && (self.load_as_file_or_directory(
                &Path::resolve(&[package_dir, wanted]),
                kind,
                &mut found,
            ))
            .is_success()
            && let Some(file) = bun_paths::strip_prefix(found.path_pair.primary.text, package_dir)
            && let file = [b"/", &*bun_paths::to_portable(file)].concat()
            && let Some(subpath) =
                self.esm_package_exports_reverse_resolve(package_json, &file, kind)
        {
            notes.push(format!(
                "Import from {} to get the file {}",
                quote(&[name, &subpath].concat()),
                quote(&[b".", &file[..]].concat()),
            ));
        }

        let notes = notes.into_iter();
        notes
            .map(|text| range_data(None, Range::NONE, text.into_bytes()))
            .collect()
    }

    /// The subpath under which `file` is exported. Neither starts with the ".".
    fn esm_package_exports_reverse_resolve(
        &self,
        package_json: &PackageJSON,
        file: &[u8],
        kind: ImportKind,
    ) -> Option<Vec<u8>> {
        let exports = package_json.exports.as_ref()?;
        let mut esm = ESModule {
            conditions: self.opts.conditions.of_exports(kind),
            debug_logs: None,
            stack_check: StackCheck::init(),
        };
        core::iter::once(Vec::new())
            .chain(exports.written_subpaths().into_iter().map(<[u8]>::to_vec))
            .chain(exports.subpaths_by_pattern(file))
            .find(|subpath| {
                let found = esm.resolve(b"/", &[b".", &subpath[..]].concat(), &exports.root);
                matches!(found.status, Status::Exact | Status::ExactEndsWithStar)
                    && *bun_paths::to_portable(&found.path) == *file
            })
    }
}
