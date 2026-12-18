//! The object form of the "browser" field in package.json.

use bun_core::strings;
use bun_paths::Path;
use bun_resolve_builtins::{Alias, Cfg};

use crate::dir_info::DirInfoRef;
use crate::is_package_path;
use crate::resolver::Resolver;

#[derive(Clone, Copy)]
pub(crate) enum BrowserPathKind {
    AbsolutePath,
    PackagePath,
}

#[derive(Clone, Copy)]
pub(crate) enum Remapped {
    /// `"./file.js": false`
    Disabled,
    /// `path` is resolved from `scope`, the directory of the package.json.
    To {
        scope: DirInfoRef,
        path: &'static [u8],
    },
}

/// The spelling under which [`Resolver::check_browser_map`] finds `key`. "./pkg" and "pkg" stay different keys.
pub(crate) fn normalize_key(key: &[u8]) -> Vec<u8> {
    let key = strings::replace_char(key, b'\\', b'/');
    if is_package_path(&key) {
        return key.into_owned();
    }
    let path = Path::join(&[b".", &key]).into_portable();
    [b"./", bun_paths::without_trailing_sep(&path)].concat()
}

/// `file` without what `specifier` leaves out of it, if that is its path from the "browser" map of `dir`.
pub(crate) fn path_as_spelled_in_scope<'a>(
    dir: DirInfoRef,
    specifier: &[u8],
    file: &'a [u8],
) -> Option<&'a [u8]> {
    let scope = dir.get_enclosing_browser_scope()?;
    let in_scope = bun_paths::to_portable(bun_paths::strip_prefix(file, scope.abs_path)?);
    let left_out = in_scope.strip_prefix(&*bun_paths::to_portable(specifier))?;
    let extension = left_out.strip_prefix(b"/index").unwrap_or(left_out);
    (left_out.is_empty() || extension == bun_paths::extension(file))
        .then(|| &file[..file.len() - left_out.len()])
}

impl Resolver<'_> {
    pub(crate) fn check_browser_map(
        &self,
        resolve_dir_info: DirInfoRef,
        input_path: &[u8],
        kind: BrowserPathKind,
    ) -> Option<Remapped> {
        if !self.care_about_browser_field {
            return None;
        }

        // There must be an enclosing directory with a "package.json" file with a "browser" map
        let scope = resolve_dir_info.get_enclosing_browser_scope()?;
        let browser_map = &scope.package_json?.browser_map;
        let extensions = self.opts.ext_order_slice(self.extension_order);

        let check_path = |parts: &[&[u8]], implicit_extensions: &[Box<[u8]>]| {
            let check_file = |path: &mut Vec<u8>| {
                browser_map.get(&path[..]).or_else(|| {
                    let len = path.len();
                    implicit_extensions.iter().find_map(|ext| {
                        path.extend_from_slice(ext);
                        let remapped = browser_map.get(&path[..]);
                        path.truncate(len);
                        remapped
                    })
                })
            };
            let mut path = parts.concat();
            check_file(&mut path).or_else(|| {
                // If that failed, try assuming this is a directory and looking for an "index" file
                path.pop_if(|last| *last == b'/');
                path.extend_from_slice(b"/index");
                check_file(&mut path)
            })
        };
        let in_scope = |path: &[u8]| Path::relative(scope.abs_path, path).into_portable();

        // First try the import path as a package path, then as a relative path
        let remapped = match kind {
            BrowserPathKind::AbsolutePath => {
                let path = in_scope(input_path);
                if path.is_empty() {
                    // No bundler supports remapping ".", so we don't either
                    return None;
                }
                check_path(&[&path], extensions).or_else(|| check_path(&[b"./", &path], extensions))
            }
            BrowserPathKind::PackagePath => {
                let path = bun_paths::to_portable(input_path);
                check_path(&[&path], extensions).or_else(|| {
                    // Browserify lets "require('pkg')" match "./pkg" beside the importer, but not
                    // "./pkg.js", and not in the map of a package that contains the importer's.
                    let dir = in_scope(resolve_dir_info.abs_path);
                    if strings::split(&dir, b"/").any(|name| name == b"node_modules") {
                        return None;
                    }
                    let slash: &[u8] = if dir.is_empty() { b"" } else { b"/" };
                    check_path(&[b"./", &dir, slash, &path], &[])
                })
            }
        }?;

        Some(match &**remapped {
            b"" => Remapped::Disabled,
            path => Remapped::To { scope, path },
        })
    }

    /// Unlike in esbuild, the key "crypto" is for that module and not for a "pkg/crypto" that exists.
    pub(crate) fn check_browser_map_for_subpath(
        &mut self,
        dir: DirInfoRef,
        abs_path: &[u8],
        kind: bun_ast::ImportKind,
    ) -> Option<Remapped> {
        let remapped = self.check_browser_map(dir, abs_path, BrowserPathKind::AbsolutePath)?;
        let scope = dir.get_enclosing_browser_scope()?;
        let browser_map = &scope.package_json?.browser_map;
        let path: &[u8] = &Path::relative(scope.abs_path, abs_path).into_portable();
        let extensions = self.opts.ext_order_slice(self.extension_order);
        // The key applies as usual unless it could be the name of a module. "./crypto" is a path.
        if browser_map.get(path).is_none()
            // "crypto.js" is a file.
            || extensions.iter().any(|ext| path.ends_with(ext))
            // "lib/a" is a path, and "fs/promises" a module.
            || (strings::contains_char(path, b'/') && !Alias::has(path, bun_ast::Target::Node, Cfg::default()))
            // Nothing else could load, as with `"addon.node": false` for a file that is not shipped.
            || !self.load_as_file_or_directory(abs_path, kind, &mut Default::default()).is_success()
        {
            return Some(remapped);
        }

        // The file can have a key of its own, like "./crypto.js".
        let of_file = (self.load_as_file(abs_path, self.extension_order))
            .and_then(|file| self.check_browser_map(dir, file.path, BrowserPathKind::AbsolutePath));
        match of_file {
            Some(Remapped::To { .. }) => of_file,
            // What replaces the module stands in for a disabled file.
            Some(Remapped::Disabled) => Some(remapped),
            // Ignore the key and load the file, unless there is a "./crypto" key too.
            None => browser_map
                .get(&[b"./", path].concat()[..])
                .map(|_| remapped),
        }
    }
}
