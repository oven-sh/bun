//! Why "exports" or "imports" led to no file.

use bun_ast::{Data, ImportKind, Range, range_data};
use bun_core::fmt::quote;
use bun_paths::Path;

use crate::package_json::{PackageJSON, Resolution, Status};
use crate::resolver::Resolver;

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
    /// The notes for the error about what was resolved last.
    #[cold]
    #[optimize(size)]
    pub fn explain_esm_failure(&mut self, kind: ImportKind) -> Box<[Data]> {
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

        let note = match resolution.status {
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
        };
        // esbuild also looks for the file, to suggest its exported path. It caches per build; here a miss would outlive it.
        Box::new([range_data(None, Range::NONE, note.into_bytes())])
    }
}
