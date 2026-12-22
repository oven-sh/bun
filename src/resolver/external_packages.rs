//! What a build knows of the packages that `--external` leaves on disk.

use bun_ast::Log;
use bun_collections::StringSet;
use bun_paths::dirname;
use bun_sort::SharedSort;

use crate::package_json::Package;
use crate::resolver::Resolver;

impl Resolver<'_> {
    /// The names of the packages that those named by `--external` depend on, directly or through others. Sorted.
    #[cold]
    pub fn find_dependencies_of_external_packages(&mut self) -> Vec<Vec<u8>> {
        // A name that leads nowhere is no error of the build.
        let _unread_log = self.log.set_for_scope(Log::default());
        // An executable looks for external packages from the working directory.
        let working_directory = self.fs().top_level_dir_without_trailing_slash();
        let external = self.opts.external.node_modules.keys().iter();
        let mut to_find: Vec<(Vec<u8>, Vec<u8>)> = external
            .filter_map(|name| Package::parse_name(name))
            .map(|name| (working_directory.to_vec(), name.to_vec()))
            .collect();
        let mut seen_folders = StringSet::new();
        let mut names = Vec::new();
        while let Some((importer, name)) = to_find.pop() {
            let Some(folder) = self.find_package_at_or_above(&importer, &name) else {
                continue;
            };
            if seen_folders.contains(&folder) {
                continue;
            }
            seen_folders.insert(&folder);
            let manifest = self
                .read_dir_info_ignore_error(&folder)
                .and_then(|directory| directory.package_json);
            let Some(manifest) = manifest else {
                continue;
            };
            for dependency in manifest.list_dependency_names() {
                names.push(dependency.clone());
                to_find.push((folder.clone(), dependency));
            }
        }
        names.shared_sort();
        names.dedup();
        names
    }

    fn find_package_at_or_above(&mut self, folder: &[u8], package: &[u8]) -> Option<Vec<u8>> {
        let mut folders = core::iter::successors(Some(folder), |&folder| {
            dirname(folder).filter(|above| above.len() < folder.len())
        });
        folders.find_map(|folder| self.find_folder_of_package(folder, package))
    }
}
