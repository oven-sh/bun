use bun_sort::SharedSort;
use core::fmt;
use std::borrow::Cow;

use crate::Error;
use bun_alloc::AllocError;
use bun_collections::{IdSet, StringHashMap, VecExt};
use bun_core::ZStr;
use bun_core::strings;
#[cfg(windows)]
use bun_paths::OSPath;
use bun_paths::{self as path, NameTooLong, Path, SEP};
use bun_semver::{ExternalString, String};
#[cfg(not(windows))]
use bun_sys::Mode;
use bun_sys::{self as sys, Fd};

use crate::PackageID;
use crate::bun_json::{Expr, ExprData};
use crate::dependency::{Behavior, Dependency, DependencyExt as _};
use crate::install::{DependencyID, ExternalStringList};
use crate::lockfile::Lockfile;
use crate::lockfile::package::PackageColumns as _;
use crate::lockfile::tree;
use crate::resolution;
#[cfg(windows)]
use crate::windows_shim::BinLinkingShim as WinBinLinkingShim;
#[cfg(windows)]
use crate::windows_shim::BinPathKind;
#[cfg(windows)]
use crate::windows_shim::Shebang as WinShimShebang;

bun_output::declare_scope!(BinLinker, hidden);

/// Normalized `bin` field in [package.json](https://docs.npmjs.com/cli/v8/configuring-npm/package-json#bin)
/// Can be a:
/// - file path (relative to the package root)
/// - directory (relative to the package root)
/// - map where keys are names of the binaries and values are file paths to the binaries
#[repr(C)]
#[derive(Clone, Copy)]
pub struct Bin {
    pub tag: Tag,
    pub(crate) _padding_tag: [u8; 3],

    // Written to disk byte for byte.
    pub(crate) value: Value,
}

impl Default for Bin {
    fn default() -> Self {
        Bin::init()
    }
}

impl Bin {
    pub(crate) fn eql(
        l: &Bin,
        r: &Bin,
        l_buf: &[u8],
        l_extern_strings: &[ExternalString],
        r_buf: &[u8],
        r_extern_strings: &[ExternalString],
    ) -> bool {
        match (l.kind(), r.kind()) {
            (Kind::None, Kind::None) => true,
            (Kind::File(l), Kind::File(r)) => l.eql(*r, l_buf, r_buf),
            (Kind::Dir(l), Kind::Dir(r)) => l.eql(*r, l_buf, r_buf),
            (Kind::NamedFile(l), Kind::NamedFile(r)) => {
                l[0].eql(r[0], l_buf, r_buf) && l[1].eql(r[1], l_buf, r_buf)
            }
            (Kind::Map(l), Kind::Map(r)) => {
                let l_list = l.get(l_extern_strings);
                let r_list = r.get(r_extern_strings);
                if l_list.len() != r_list.len() {
                    return false;
                }

                // assuming these maps are small without duplicate keys
                let mut i: usize = 0;
                'outer: while i < l_list.len() {
                    let mut j: usize = 0;
                    while j < r_list.len() {
                        if l_list[i].hash == r_list[j].hash {
                            if l_list[i + 1].hash != r_list[j + 1].hash {
                                return false;
                            }

                            i += 2;
                            continue 'outer;
                        }
                        j += 2;
                    }

                    // not found
                    return false;
                }

                true
            }
            (Kind::None | Kind::File(_) | Kind::Dir(_) | Kind::NamedFile(_) | Kind::Map(_), _) => {
                false
            }
        }
    }

    /// Named `clone_with_buffers` to avoid shadowing `Clone::clone`.
    pub(crate) fn clone_with_buffers<B: StringBuilder>(
        &self,
        buf: &[u8],
        prev_external_strings: &[ExternalString],
        extern_strings: &mut Vec<ExternalString>,
        builder: &mut B,
    ) -> Bin {
        match self.kind() {
            Kind::None => Bin::init(),
            Kind::File(file) => Bin::new(
                Tag::File,
                Value::init_file(builder.append_string(file.slice(buf))),
            ),
            Kind::NamedFile([name, target]) => Bin::new(
                Tag::NamedFile,
                Value::init_named_file([
                    builder.append_string(name.slice(buf)),
                    builder.append_string(target.slice(buf)),
                ]),
            ),
            Kind::Dir(dir) => Bin::new(
                Tag::Dir,
                Value::init_dir(builder.append_string(dir.slice(buf))),
            ),
            Kind::Map(map) => {
                let list = map.get(prev_external_strings);
                let off = extern_strings.len() as u32;
                extern_strings
                    .extend((list.iter()).map(|s| builder.append_external_string(s.slice(buf))));

                Bin::new(
                    Tag::Map,
                    Value::init_map(ExternalStringList::new(off, list.len() as u32)),
                )
            }
        }
    }

    /// Used for packages read from text lockfile / pnpm migration.
    pub(crate) fn parse_append(
        bin_expr: &Expr,
        buf: &mut bun_semver::string::Buf,
        extern_strings: &mut Vec<ExternalString>,
    ) -> Result<Bin, AllocError> {
        match &bin_expr.data {
            ExprData::EObject(o) => {
                let props = o.properties.slice();
                return Self::parse_append_object(
                    props.iter().map(|prop| {
                        (
                            prop.key.as_ref().and_then(Expr::as_utf8_string_literal),
                            prop.value.as_ref().and_then(Expr::as_utf8_string_literal),
                        )
                    }),
                    buf,
                    extern_strings,
                );
            }
            ExprData::EObjectJSON(o) => {
                let rows = o.get().properties();
                return Self::parse_append_object(
                    rows.iter()
                        .map(|row| (Some(row.key.slice()), row.value.as_str())),
                    buf,
                    extern_strings,
                );
            }
            _ => {}
        }
        if let Some(str_) = bin_expr.as_utf8_string_literal() {
            if !str_.is_empty() {
                return Ok(Bin::new(Tag::File, Value::init_file(buf.append(str_))));
            }
        }
        Ok(Bin::default())
    }

    fn parse_append_object<'a>(
        pairs: impl Iterator<Item = (Option<&'a [u8]>, Option<&'a [u8]>)> + Clone,
        buf: &mut bun_semver::string::Buf,
        extern_strings: &mut Vec<ExternalString>,
    ) -> Result<Bin, AllocError> {
        // npm (normalize-package-bin) skips an entry whose value is not a string.
        let mut entries = pairs.filter_map(|(key, value)| Some((key?, value?)));
        match entries.clone().count() {
            0 => {}
            1 => {
                if let Some((bin_name, value)) = entries.next() {
                    return Ok(Bin::new(
                        Tag::NamedFile,
                        Value::init_named_file([buf.append(bin_name), buf.append(value)]),
                    ));
                }
            }
            len => {
                let current_len = extern_strings.len();
                let num_props: usize = len * 2;
                extern_strings
                    .try_reserve_exact(num_props)
                    .map_err(|_| AllocError)?;
                for (key_str, value_str) in entries {
                    extern_strings.push(buf.append_external(key_str));
                    extern_strings.push(buf.append_external(value_str));
                }
                debug_assert!(extern_strings.len() == current_len + num_props);
                let new = &extern_strings[current_len..current_len + num_props];
                return Ok(Bin::new(
                    Tag::Map,
                    Value::init_map(ExternalStringList::init(extern_strings.as_slice(), new)),
                ));
            }
        }
        Ok(Bin::default())
    }

    pub(crate) fn parse_append_from_directories(
        bin_expr: &Expr,
        buf: &mut bun_semver::string::Buf,
    ) -> Bin {
        if let Some(bin_str) = bin_expr.as_utf8_string_literal() {
            return Bin::new(Tag::Dir, Value::init_dir(buf.append(bin_str)));
        }
        Bin::default()
    }

    /// On a single line if there is no `indent`.
    pub(crate) fn to_json<W: fmt::Write>(
        &self,
        indent: Option<&mut u32>,
        buf: &[u8],
        extern_strings: &[ExternalString],
        writer: &mut W,
        write_indent: fn(&mut W, &mut u32) -> fmt::Result,
    ) -> fmt::Result {
        debug_assert!(self.tag != Tag::None);
        let Some(indent) = indent else {
            match self.kind() {
                Kind::None => {}
                Kind::File(file) => {
                    write!(writer, "{}", file.fmt_json(buf, Default::default()))?;
                }
                Kind::NamedFile([name, target]) => {
                    writer.write_char('{')?;
                    write!(
                        writer,
                        " {}: {} ",
                        name.fmt_json(buf, Default::default()),
                        target.fmt_json(buf, Default::default()),
                    )?;
                    writer.write_char('}')?;
                }
                Kind::Dir(dir) => {
                    write!(writer, "{}", dir.fmt_json(buf, Default::default()))?;
                }
                Kind::Map(map) => {
                    writer.write_char('{')?;
                    let list = map.get(extern_strings);
                    let mut first = true;
                    let mut i: usize = 0;
                    while i < list.len() {
                        if !first {
                            writer.write_char(',')?;
                        }
                        first = false;
                        write!(
                            writer,
                            " {}: {}",
                            list[i].value.fmt_json(buf, Default::default()),
                            list[i + 1].value.fmt_json(buf, Default::default()),
                        )?;
                        i += 2;
                    }
                    writer.write_str(" }")?;
                }
            }

            return Ok(());
        };

        match self.kind() {
            Kind::None => {}
            Kind::File(file) => {
                write!(writer, "{}", file.fmt_json(buf, Default::default()))?;
            }
            Kind::NamedFile([name, target]) => {
                writer.write_str("{\n")?;
                *indent += 1;
                write_indent(writer, indent)?;
                writeln!(
                    writer,
                    "{}: {},",
                    name.fmt_json(buf, Default::default()),
                    target.fmt_json(buf, Default::default()),
                )?;
                *indent -= 1;
                write_indent(writer, indent)?;
                writer.write_char('}')?;
            }
            Kind::Dir(dir) => {
                write!(writer, "{}", dir.fmt_json(buf, Default::default()))?;
            }
            Kind::Map(map) => {
                writer.write_char('{')?;
                *indent += 1;

                let list = map.get(extern_strings);
                let mut any = false;
                let mut i: usize = 0;
                while i < list.len() {
                    if !any {
                        any = true;
                        writer.write_char('\n')?;
                    }
                    write_indent(writer, indent)?;
                    writeln!(
                        writer,
                        "{}: {},",
                        list[i].value.fmt_json(buf, Default::default()),
                        list[i + 1].value.fmt_json(buf, Default::default()),
                    )?;
                    i += 2;
                }
                if !any {
                    writer.write_char('}')?;
                    *indent -= 1;
                    return Ok(());
                }

                *indent -= 1;
                write_indent(writer, indent)?;
                writer.write_char('}')?;
            }
        }
        Ok(())
    }

    pub(crate) fn init() -> Bin {
        Bin::new(Tag::None, Value::init_none())
    }

    fn new(tag: Tag, value: Value) -> Bin {
        Bin {
            tag,
            _padding_tag: [0; 3],
            value,
        }
    }

    /// The tag, and the payload that it selects.
    #[inline]
    pub(crate) fn kind(&self) -> Kind<'_> {
        match self.tag {
            Tag::None => Kind::None,
            Tag::File => Kind::File(&self.value.0[0]),
            Tag::NamedFile => Kind::NamedFile(&self.value.0),
            Tag::Dir => Kind::Dir(&self.value.0[0]),
            Tag::Map => Kind::Map(&bun_core::cast_slice(core::slice::from_ref(&self.value))[0]),
        }
    }
}

// The canonical
// `bun_semver::StringBuilder` trait (append<T> + provided
// append_string/append_external_string wrappers). Re-exported so
// `bin_real::StringBuilder` paths still resolve.
pub use bun_semver::StringBuilder;

/// By [`Tag`]: nothing, one `String`, two, or an `ExternalStringList` in place of the first.
#[repr(C, align(4))]
#[derive(Clone, Copy)]
pub(crate) struct Value([String; 2]);
bun_core::impl_no_uninit!(Value);

impl Value {
    #[inline]
    pub(crate) fn init_none() -> Value {
        Value([String::EMPTY; 2])
    }
    #[inline]
    pub(crate) fn init_file(file: String) -> Value {
        Value([file, String::EMPTY])
    }
    #[inline]
    pub(crate) fn init_named_file(named_file: [String; 2]) -> Value {
        Value(named_file)
    }
    #[inline]
    pub(crate) fn init_dir(dir: String) -> Value {
        Value([dir, String::EMPTY])
    }
    #[inline]
    pub(crate) fn init_map(map: ExternalStringList) -> Value {
        let mut v = Self::init_none();
        v.0[0].bytes.copy_from_slice(bun_core::bytes_of(&map));
        v
    }
}

#[repr(u8)]
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Tag {
    /// no bin field
    None = 0,

    /// "bin" is a string
    /// ```json
    /// "bin": "./bin/foo",
    /// ```
    File = 1,

    // Single-entry map
    ///```json
    /// "bin": {
    ///     "babel": "./cli.js",
    /// }
    ///```
    NamedFile = 2,

    /// "bin" is a directory
    ///```json
    /// "dirs": {
    ///     "bin": "./bin",
    /// }
    ///```
    Dir = 3,

    // "bin" is a map of more than one
    ///```json
    /// "bin": {
    ///     "babel": "./cli.js",
    ///     "babel-cli": "./cli.js",
    ///     "webpack-dev-server": "./cli.js",
    /// }
    ///```
    Map = 4,
}

/// What [`Bin::kind`] returns.
#[derive(Clone, Copy)]
pub(crate) enum Kind<'a> {
    None,
    File(&'a String),
    NamedFile(&'a [String; 2]),
    Dir(&'a String),
    Map(&'a ExternalStringList),
}

pub(crate) struct NamesIterator<'a> {
    pub(crate) bin: Bin,
    pub(crate) i: usize,
    pub(crate) done: bool,
    pub(crate) dir_iterator: Option<sys::dir_iterator::OwnedIterator>,
    pub(crate) package_name: String,
    /// Borrowed view of the destination `node_modules` directory fd; the
    /// caller owns the underlying `Dir`. Default is `Fd::INVALID`, which
    /// `next_in_dir()` never reaches.
    pub(crate) destination_node_modules: Fd,
    pub(crate) buf: bun_paths::path_buffer_pool::Guard,
    pub(crate) string_buffer: &'a [u8],
    pub(crate) extern_string_buf: &'a [ExternalString],
}

impl<'a> NamesIterator<'a> {
    fn next_in_dir(&mut self, dir: String) -> Result<Option<&[u8]>, Error> {
        if self.done {
            return Ok(None);
        }
        let iter = match &mut self.dir_iterator {
            Some(iter) => iter,
            unopened @ None => {
                let package_name = self.package_name.slice(self.string_buffer);
                let target = path::from_portable(dir.slice(self.string_buffer));
                let bin_dir = Path::join(&[package_name, &target]);
                let child_dir = sys::Dir::borrow(&self.destination_node_modules)
                    .open_at(&bin_dir)
                    .map_err(Error::from)?;
                unopened.insert(sys::dir_iterator::iterate_owned(child_dir))
            }
        };
        while let Some(entry) = iter.next().unwrap_or(None) {
            if !is_bin_entry(&entry) {
                continue;
            }
            self.i += 1;
            let name = entry.name.slice_u8();
            return Ok(Some(strings::copy(&mut self.buf[..], name)));
        }
        self.done = true;
        self.dir_iterator = None;
        Ok(None)
    }

    /// next filename, e.g. "babel" instead of "cli.js"
    pub(crate) fn next(&mut self) -> Result<Option<&[u8]>, Error> {
        let name: String = match self.bin.kind() {
            kind @ (Kind::File(_) | Kind::NamedFile(_)) => {
                if self.i > 0 {
                    return Ok(None);
                }
                self.i += 1;
                self.done = true;
                match kind {
                    Kind::NamedFile(&[name, _]) => name,
                    _ => self.package_name,
                }
            }
            Kind::Dir(&dir) => return self.next_in_dir(dir),
            Kind::Map(&map) => {
                if self.i >= map.len as usize {
                    return Ok(None);
                }
                let index = self.i;
                self.i += 2;
                self.done = self.i >= map.len as usize;
                map.get(self.extern_string_buf)[index].value
            }
            _ => return Ok(None),
        };

        let base = path::basename(name.slice(self.string_buffer));
        let base = base.strip_prefix(b".\\").unwrap_or(base);
        Ok(Some(strings::copy(&mut self.buf[..], base)))
    }
}

/// The order in which the packages in one `node_modules` link their bins. The first package to link
/// a name keeps it.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub struct LinkOrder<'a> {
    /// True if neither the root package nor a workspace declares the dependency.
    transitive: bool,
    /// A workspace, `file:` or `link:` directory, not a registry, tarball or git package.
    local_directory: bool,
    pub(crate) dependency_name: &'a [u8],
}

impl<'a> LinkOrder<'a> {
    pub(crate) fn new(
        direct: bool,
        resolution: resolution::Tag,
        dependency_name: &'a [u8],
    ) -> LinkOrder<'a> {
        LinkOrder {
            transitive: !direct,
            local_directory: matches!(
                resolution,
                resolution::Tag::Root
                    | resolution::Tag::Workspace
                    | resolution::Tag::Folder
                    | resolution::Tag::Symlink
            ),
            dependency_name,
        }
    }

    /// Returns true if a dependency of the root package or of a workspace counts as direct.
    pub(crate) fn declares(behavior: Behavior) -> bool {
        behavior.is_prod() || behavior.is_dev() || behavior.is_optional() || behavior.is_workspace()
    }

    /// Compares by package, because a hoisted package keeps the id of the first dependency that
    /// reached it.
    pub fn direct_packages(lockfile: &Lockfile) -> Result<IdSet<PackageID>, AllocError> {
        let pkgs = &lockfile.packages;
        let mut direct = IdSet::init_empty(pkgs.len())?;
        for ((resolution, dependencies), resolutions) in pkgs
            .items_resolution()
            .iter()
            .zip(pkgs.items_dependencies())
            .zip(pkgs.items_resolutions())
        {
            if !matches!(
                resolution.tag,
                resolution::Tag::Root | resolution::Tag::Workspace
            ) {
                continue;
            }
            for (dependency, &package_id) in dependencies
                .get(lockfile.buffers.dependencies.as_slice())
                .iter()
                .zip(resolutions.get(lockfile.buffers.resolutions.as_slice()))
            {
                if Self::declares(dependency.behavior)
                    && let Some(package_id) = package_id.within_set(&direct)
                {
                    direct.set(package_id);
                }
            }
        }
        Ok(direct)
    }
}

pub(crate) struct PriorityQueueContext<'a> {
    pub(crate) lockfile: &'a Lockfile,
    pub(crate) direct_packages: &'a IdSet<PackageID>,
}

impl PriorityQueueContext<'_> {
    fn link_order(&self, (dependency_id, package_id): QueuedBin) -> LinkOrder<'_> {
        let lockfile = self.lockfile;
        LinkOrder::new(
            self.direct_packages
                .is_set_allow_out_of_bound(package_id, false),
            lockfile.packages.items_resolution()[package_id].tag,
            lockfile.buffers.dependencies.as_slice()[dependency_id]
                .name
                .slice(lockfile.buffers.string_bytes.as_slice()),
        )
    }
}

impl bun_collections::PriorityCompare<QueuedBin> for PriorityQueueContext<'_> {
    #[inline]
    fn compare(&self, a: &QueuedBin, b: &QueuedBin) -> core::cmp::Ordering {
        self.link_order(*a).cmp(&self.link_order(*b))
    }
}

pub(crate) type QueuedBin = (DependencyID, PackageID);

// Min-heap keyed by `LinkOrder`.
pub(crate) type PriorityQueue = bun_collections::PriorityQueue<QueuedBin>;

// https://github.com/npm/npm-normalize-package-bin/blob/574e6d7cd21b2f3dee28a216ec2053c2551f7af9/lib/index.js#L38
fn normalized_bin_name(name: &[u8]) -> &[u8] {
    let name = match strings::last_index_of_any(name, b"/\\:") {
        Some(i) => &name[i + 1..],
        None => name,
    };

    // npm's `join('/', key).slice(1)` collapses `.`/`..` to empty; do the same
    // so the `.bin/<name>` destination cannot resolve outside `.bin/`.
    debug_assert!(strings::index_of_any(name, b"/\\:").is_none());
    if matches!(name, b"" | b"." | b"..") || crate::dependency::contains_control_character(name) {
        return b"";
    }

    name
}

/// True when a `bin` entry's target value would resolve outside the package
/// directory (absolute path or `..` traversal). The bin *value* is taken
/// verbatim from package.json, so without this check a malicious package could
/// point a bin link at (and chmod) an arbitrary file on disk (the bug class
/// npm fixed as CVE-2019-16775).
pub(crate) fn bin_target_escapes_package_dir(target: &[u8]) -> bool {
    // Windows drive-relative paths (`C:foo`, `C:..\evil`) are not "absolute"
    // (no separator after the colon) and their `C:..` component is not a bare
    // `..`, so they would slip past the depth walk below while still resolving
    // outside the package directory. A colon in the *first* component can only
    // be a drive prefix (or an NTFS alternate-data-stream on the leading
    // segment) — reject it. Colons in later components are left alone so Unix
    // filenames containing `:` keep working.
    if strings::split_any(target, b"/\\")
        .next()
        .is_some_and(|first| strings::contains_char(first, b':'))
    {
        return true;
    }
    // Normalizing can make any component the first.
    if cfg!(windows) && strings::contains_char(target, b':') {
        return true;
    }
    path::portable::climbs_out(target)
}

/// The OS stops reading a path at a NUL byte, so `..\0x` would open `..`.
pub(crate) fn path_climbs_out(path: &[u8]) -> bool {
    path::climbs_out(path) || strings::contains_char(path, 0)
}

/// The path that a `bin` or `directories.bin` value means, if it is one to link.
pub fn bin_target_in_package(target: &[u8]) -> Option<Cow<'_, [u8]>> {
    let target = path::from_portable(target);
    (!target.is_empty() && !bin_target_escapes_package_dir(&target)).then_some(target)
}

fn bin_target_needs_resolved_containment_check(target: &[u8]) -> bool {
    let mut components = path::components(target);
    let Some(first) = components.next() else {
        return false;
    };
    first == b"." || first == b".." || components.next().is_some()
}

/// A trailing separator would make `lchmod` follow a symlink.
fn bin_target_path(package_dir: &[u8], target: &[u8]) -> Path {
    Path::resolve(&[package_dir, target])
}

fn bin_dir_path(node_modules: &[u8]) -> Path {
    let mut path = Path::from(node_modules);
    path.push(b".bin");
    path
}

/// For the entries of `directories.bin`. A bin name never has a `\`, see `normalized_bin_name`.
fn is_bin_entry(entry: &sys::dir_iterator::IteratorResult<'_>) -> bool {
    matches!(entry.kind(), sys::EntryKind::SymLink | sys::EntryKind::File)
        && !strings::contains_char(entry.name.slice_u8(), b'\\')
}

#[cfg(windows)]
struct WindowsShimPaths {
    bunx: OSPath,
    exe: OSPath,
}

#[cfg(windows)]
impl WindowsShimPaths {
    fn new(abs_dest: &ZStr) -> Self {
        let mut bunx = OSPath::from(abs_dest);
        let mut exe = OSPath::from(&bunx);
        bunx.extend_from_slice(b".bunx");
        exe.extend_from_slice(b".exe");
        Self { bunx, exe }
    }
}

pub struct Linker<'a> {
    pub bin: Bin,

    /// The folder that has `target_package_name` in it. `None` means `node_modules_path`.
    pub target_node_modules_path: Option<&'a [u8]>,

    /// Usually will be the same as `package_name`.
    /// Used to support native bin linking.
    pub target_package_name: &'a [u8],

    /// The target's files may be hard links to those of a local folder.
    pub target_is_local: bool,

    // Hash map of seen destination paths for this `node_modules/.bin` folder. PackageInstaller will reset it before
    // linking each tree.
    pub seen: Option<&'a mut StringHashMap<()>>,

    pub node_modules_path: &'a ZStr,

    /// Used for generating relative paths
    pub package_name: &'a [u8],

    pub global_bin_path: &'a ZStr,

    pub string_buf: &'a [u8],
    pub extern_string_buf: &'a [ExternalString],

    /// Whether `node_modules_path` is a symlink (see `LinkedNodeModules`). `None` means not checked
    /// yet. Behind a symlink, a directory that has a bin's name is kept, and linking fails.
    pub is_behind_link: Option<bool>,

    pub err: Option<Error>,
    pub skipped_due_to_missing_bin: bool,
}

#[cfg(not(windows))]
static EXEC_MODE: bun_core::Once<Mode> = bun_core::Once::new();

/// The mode of a bin target, `0o777 & !umask`.
#[cfg(not(windows))]
fn exec_mode() -> Mode {
    EXEC_MODE.call(|| {
        let prev = sys::umask(0);
        sys::umask(prev);
        0o777 & !prev
    })
}

impl<'a> Linker<'a> {
    /// libc can only read the umask by setting it, so call this while the process has a single
    /// thread.
    pub fn ensure_umask() {
        #[cfg(not(windows))]
        exec_mode();
    }

    fn is_behind_link(known: &mut Option<bool>, node_modules_path: &ZStr) -> bool {
        *known.get_or_insert_with(|| {
            crate::prune::LinkedNodeModules::is_at(node_modules_path) == Some(true)
        })
    }

    fn make_bin_dir(&self) {
        let _ = sys::Dir::cwd().make_path(&bin_dir_path(self.node_modules_path));
    }

    /// The global bin directory also has files that Bun didn't create, so only a link into
    /// `global_owner` is removed.
    fn unlink_bin_or_shim(abs_dest: &ZStr, global_owner: Option<&[u8]>) {
        #[cfg(not(windows))]
        {
            if let Some(owner) = global_owner {
                let mut link_buf = path::path_buffer_pool::get();
                match sys::readlink(abs_dest, link_buf.as_mut_slice()) {
                    Ok(len) if Self::link_leads_into(abs_dest, &link_buf[..len], owner) => {}
                    _ => return,
                }
            }
            let _ = sys::unlink(abs_dest);
        }

        #[cfg(windows)]
        {
            let shim_paths = WindowsShimPaths::new(abs_dest);
            let had_bunx_file = sys::unlink_w(&shim_paths.bunx).is_ok();
            // An `.exe` without its `.bunx` is a program, `bun.exe` for one.
            if global_owner.is_some() && !had_bunx_file {
                return;
            }
            let _ = sys::unlink_w(&shim_paths.exe);
        }
    }

    /// Returns true if the symlink at `abs_dest` with the target `link` points into `abs_dir`. The
    /// check is lexical.
    #[cfg(not(windows))]
    pub(crate) fn link_leads_into(abs_dest: &ZStr, link: &[u8], abs_dir: &[u8]) -> bool {
        let resolved = Path::resolve(&[path::dirname(abs_dest).unwrap_or_default(), link]);
        path::is_parent_or_equal(abs_dir, &resolved) == path::ParentEqual::Parent
    }

    fn link_bin_or_create_shim(
        &mut self,
        abs_target: &ZStr,
        abs_dest: &ZStr,
        global: bool,
        target_needs_resolved_containment_check: bool,
    ) {
        debug_assert!(path::is_absolute(abs_target.as_bytes()));
        debug_assert!(path::is_absolute(abs_dest.as_bytes()));
        debug_assert!(abs_target.as_bytes()[abs_target.as_bytes().len() - 1] != SEP);
        debug_assert!(abs_dest.as_bytes()[abs_dest.as_bytes().len() - 1] != SEP);

        // First, because in such a directory the target can look missing.
        if abs_dest.len() >= path::MAX_PATH_BYTES {
            self.err.get_or_insert_with(|| NameTooLong.into());
            return;
        }

        // Skip if the target does not exist. This is important because placing a dangling
        // shim in path might break a postinstall
        #[cfg(not(windows))]
        let Ok(target_stat) = sys::stat(abs_target) else {
            self.skipped_due_to_missing_bin = true;
            return;
        };

        if target_needs_resolved_containment_check {
            #[cfg(not(windows))]
            if self.resolved_target_parent_escapes_package_dir(abs_target) {
                return;
            }
        }

        if let Some(seen) = self.seen.as_deref() {
            // Skip seen destinations for this tree
            // https://github.com/npm/cli/blob/22731831e22011e32fa0ca12178e242c2ee2b33d/node_modules/bin-links/lib/link-gently.js#L30
            if seen.contains_key(abs_dest.as_bytes()) {
                // The name is taken, and `bunx <this package>` starts the file itself.
                #[cfg(not(windows))]
                self.make_executable(abs_target, &target_stat);
                return;
            }
        }

        #[cfg(windows)]
        if !sys::exists(abs_target) {
            self.skipped_due_to_missing_bin = true;
            return;
        }

        if let Some(seen) = self.seen.as_deref_mut() {
            seen.fetch_put(abs_dest.as_bytes(), ());
        }

        bun_core::analytics::Features::binlinks_inc();

        #[cfg(not(windows))]
        let result = self.create_symlink(abs_target, abs_dest, global);
        #[cfg(windows)]
        let result = match sys::File::openat(Fd::cwd(), abs_target, sys::O::RDONLY, 0) {
            Ok(target) => self.create_windows_shim(&target, abs_target, abs_dest, global),
            Err(err) => match crate::Error::from(err) {
                // ignore directories, creating a shim for one won't do anything
                crate::Error::Sys(bun_errno::SystemErrno::EISDIR) => Ok(()),
                err => Err(err),
            },
        };

        // The package's other bins are still linked, and the first error is reported.
        if let Err(err) = result {
            self.err.get_or_insert(err);
            #[cfg(windows)]
            Self::unlink_bin_or_shim(
                abs_dest,
                (global || Self::is_behind_link(&mut self.is_behind_link, self.node_modules_path))
                    .then_some(&b""[..]),
            );
            if let Some(seen) = self.seen.as_deref_mut() {
                seen.remove(abs_dest.as_bytes());
            }
            return;
        }

        #[cfg(not(windows))]
        self.make_executable(abs_target, &target_stat);
    }

    #[cfg(not(windows))]
    fn make_executable(&self, abs_target: &ZStr, target_stat: &sys::Stat) {
        let mode = exec_mode();
        if (target_stat.st_mode as Mode) & 0o777 != mode && self.may_change(abs_target) {
            let _ = sys::lchmod(abs_target, mode);
        }
        self.try_normalize_shebang(abs_target, target_stat.st_size as u64);
    }

    /// In a linked or local folder, true only for the bins of that folder's package.json.
    #[cfg(not(windows))]
    fn may_change(&self, abs_target: &ZStr) -> bool {
        let Ok(dir) = self.target_package_dir() else {
            return false;
        };
        if !self.target_is_local && !crate::package_install::is_link(&dir) {
            return true;
        }
        let json_path = Path::from_parts(&[&dir, b"package.json"]);
        let Ok(bytes) = sys::File::read_from(Fd::cwd(), &json_path) else {
            return false;
        };
        let source = bun_ast::Source::init_path_string(json_path.as_bytes(), bytes.as_slice());
        bun_ast::initialize_store();
        let Ok(json) =
            crate::bun_json::ParsedJson::parse_package_json(&source, &bun_ast::Log::init())
        else {
            return false;
        };
        let names = |value: &Expr, path: &[u8]| {
            (value
                .as_utf8_string_literal()
                .and_then(bin_target_in_package))
            .is_some_and(|target| bin_target_path(&dir, &target)[..] == *path)
        };
        let mut is_declared = (json.root.get(b"directories"))
            .and_then(|directories| directories.get(b"bin"))
            .is_some_and(|bins| names(&bins, path::dirname(abs_target).unwrap_or_default()));
        if let Some(bin) = json.root.get(b"bin") {
            is_declared |= names(&bin, abs_target);
            bin.for_each_property(|_, _, value| is_declared |= names(&value, abs_target));
        }
        is_declared
    }

    #[cfg(not(windows))]
    fn try_normalize_shebang(&self, abs_target: &ZStr, size: u64) {
        let mut shebang_buf = [0u8; 2048];

        // any error here is ignored
        let chunk_len = 'brk: {
            let Ok(bin_for_reading) = sys::File::openat(Fd::cwd(), abs_target, sys::O::RDONLY, 0)
            else {
                return;
            };
            let Ok(mut read) = bin_for_reading.read(&mut shebang_buf) else {
                return;
            };
            // `size` tells the end of a small file from a short read, without a second read.
            if (read as u64) < size.min(shebang_buf.len() as u64) {
                let Ok(rest) = bin_for_reading.read_all(&mut shebang_buf[read..]) else {
                    return;
                };
                read += rest;
            }
            break 'brk read;
        };
        let chunk = &shebang_buf[0..chunk_len];

        // 123 4 5
        // #!a\r\n
        if !matches!(chunk, [b'#', b'!', _, _, _, ..]) {
            return;
        }

        let Some(newline) = strings::index_of_char(chunk, b'\n') else {
            return;
        };
        let newline = newline as usize;
        let chunk_without_newline = &chunk[0..newline];
        if chunk_without_newline.last() != Some(&b'\r') || !self.may_change(abs_target) {
            // Nothing to do!
            return;
        }
        bun_output::scoped_log!(
            BinLinker,
            "Normalizing shebang for {}",
            bstr::BStr::new(abs_target.as_bytes())
        );

        // We have to do an atomic replace here, use a randomly generated
        // filename in the same folder, read the entire original file
        // contents using bun.sys.File.readFrom, then write the temporary file, then
        // overwite the old one with the new one via bun.sys.renameat. And
        // always unlink the old one. If it fails for any reason then exit
        // early.
        let mut tmpname_buf = [0u8; 1024];
        let Ok(tmpname) = path::fs::FileSystem::tmpname(
            path::basename(abs_target.as_bytes()),
            &mut tmpname_buf,
            bun_wyhash::hash(chunk_without_newline),
        ) else {
            return;
        };

        let original_contents;
        let content: &[u8] = if chunk.len() >= shebang_buf.len() {
            // Partial read. Need to read the rest of the file.
            let Ok(contents) = sys::File::read_from(Fd::cwd(), abs_target) else {
                return;
            };
            original_contents = contents;
            &original_contents
        } else {
            chunk
        };

        // Get original file permissions to preserve them (including setuid/setgid/sticky bits)
        let Ok(original_stat) = sys::fstatat(Fd::cwd(), abs_target) else {
            return;
        };
        let original_mode: Mode = original_stat.st_mode as Mode;

        // Create temporary file path
        let mut tmppath = Path::from(abs_target);
        tmppath.set_basename(tmpname);

        // Write to temporary file with corrected content
        let Ok(tmp) = sys::Tmpfile::open(
            Fd::cwd(),
            tmppath,
            sys::O::WRONLY | sys::O::CREAT | sys::O::TRUNC,
            original_mode,
        ) else {
            return;
        };
        {
            let tmpfile = &tmp.file;
            // Write the corrected shebang (without \r)
            if tmpfile
                .write_all(&chunk_without_newline[0..chunk_without_newline.len() - 1])
                .is_err()
            {
                return;
            }
            if tmpfile.write_all(b"\n").is_err() {
                return;
            }

            // Write the rest of the file (after the newline)
            if content.len() > newline + 1 {
                if tmpfile.write_all(&content[newline + 1..]).is_err() {
                    return;
                }
            }

            // Reapply original permissions (umask was applied during openat, so we need to restore)
            if sys::fchmodat(
                Fd::cwd(),
                tmp.name(),
                (original_stat.st_mode & 0o777) as Mode,
                0,
            )
            .is_err()
            {
                return;
            }
        }

        // Atomic replace: rename temp file to original
        let _ = tmp.close().rename_to(Fd::cwd(), abs_target);
    }

    #[cfg(windows)]
    fn create_windows_shim(
        &mut self,
        target: &sys::File,
        abs_target: &ZStr,
        abs_dest: &ZStr,
        global: bool,
    ) -> Result<(), Error> {
        let mut shim_buf = [0u16; 32768];
        let mut read_in_buf = [0u8; WinShimShebang::MAX_SHEBANG_INPUT_LENGTH];
        let shim_paths = WindowsShimPaths::new(abs_dest);
        let foreign_exe_exists = (global
            || Self::is_behind_link(&mut self.is_behind_link, self.node_modules_path))
            && sys::exists_os_path(&shim_paths.exe, false);

        // An `.exe` without its `.bunx` is a program, `bun.exe` for one.
        if foreign_exe_exists && !sys::exists_os_path(&shim_paths.bunx, false) {
            return Err(crate::Error::Sys(bun_errno::SystemErrno::EEXIST));
        }

        let open_bunx_file = || {
            sys::File::openat_os_path(
                Fd::invalid(),
                &shim_paths.bunx,
                sys::O::WRONLY | sys::O::CREAT | sys::O::TRUNC,
                0o664,
            )
        };
        let bunx_file = match open_bunx_file() {
            Ok(f) => f,
            Err(err) => {
                let err: crate::Error = err.into();
                if err != crate::Error::Sys(bun_errno::SystemErrno::ENOENT) || global {
                    return Err(err);
                }

                self.make_bin_dir();
                open_bunx_file()?
            }
        };

        let rel_target = Path::relative(path::dirname(abs_dest).unwrap_or_default(), abs_target);

        // The shim resolves `bin_path` relative to the parent of its directory. Other targets are
        // absolute.
        let (bin_path, bin_path_kind) =
            match strings::without_prefix_if_possible_comptime(rel_target.as_bytes(), b"..\\") {
                Some(rel_to_parent) => (rel_to_parent, BinPathKind::Relative),
                None => (abs_target.as_bytes(), BinPathKind::Absolute),
            };

        let bin_path_w: &[u16] = &OSPath::from(bin_path);

        // Loop-fill via `read_all` so a short read can't truncate the shebang sniff.
        let shebang = match target.read_all(&mut read_in_buf) {
            Ok(read) if read > 0 => WinShimShebang::parse(&read_in_buf[0..read], bin_path_w),
            _ => WinShimShebang::parse_from_bin_path(bin_path_w),
        };

        let shim = WinBinLinkingShim {
            bin_path: bin_path_w,
            bin_path_kind,
            shebang,
        };

        let Some(metadata) = shim_buf.get_mut(..shim.encoded_length() / 2) else {
            return Err(crate::Error::InvalidBinContent);
        };
        if shim.encode_into(metadata).is_err() {
            return Err(crate::Error::InvalidBinContent);
        }

        bunx_file.write_all(bun_core::slice_as_bytes(metadata))?;

        if let Err(err) = sys::File::write_file_os_path(
            Fd::invalid(),
            &shim_paths.exe,
            crate::windows_shim::embedded_executable_data(),
        ) {
            let err: crate::Error = err.into();
            // exe is most likely running. bunx file has already been updated, ignore error
            if err != crate::Error::Sys(bun_errno::SystemErrno::EBUSY) {
                return Err(err);
            }
        }

        Ok(())
    }

    /// The OS follows a relative target from the link's real directory, which differs from
    /// `abs_dest_dir` below a symlink such as `node_modules/<workspace>`.
    #[cfg(not(windows))]
    fn relative_target_in_other_folder(
        &self,
        abs_dest_dir: &[u8],
        abs_target: &ZStr,
    ) -> Result<Path, Error> {
        let dest_dir = Path::from(abs_dest_dir);
        let mut dest_buf = path::path_buffer_pool::get();
        if !sys::exists(&dest_dir) {
            self.make_bin_dir();
        }
        let real_dest_dir = sys::realpath(&dest_dir, &mut dest_buf)?;
        if real_dest_dir == abs_dest_dir {
            return Ok(Path::relative(abs_dest_dir, abs_target));
        }

        let target_dir = Path::from(path::dirname(abs_target).unwrap_or_default());
        let mut target_buf = path::path_buffer_pool::get();
        let real_target_dir = sys::realpath(&target_dir, &mut target_buf)?;
        let real_target = Path::from_parts(&[real_target_dir, path::basename(abs_target)]);
        Ok(Path::relative(real_dest_dir, &real_target))
    }

    #[cfg(not(windows))]
    fn create_symlink(
        &mut self,
        abs_target: &ZStr,
        abs_dest: &ZStr,
        global: bool,
    ) -> Result<(), Error> {
        let abs_dest_dir = path::dirname(abs_dest).unwrap_or_default();
        // A package and the `.bin` beside it are below the same symlinks.
        let rel_target: &ZStr = &if global || self.target_node_modules_path.is_none() {
            Path::relative(abs_dest_dir, abs_target)
        } else {
            self.relative_target_in_other_folder(abs_dest_dir, abs_target)?
        };

        let mut result = sys::symlink_running_executable(rel_target, abs_dest);

        // `.bin` hasn't been created yet. The global bin dir is not created here.
        if !global && matches!(&result, Err(err) if err.get_errno() == sys::Errno::ENOENT) {
            self.make_bin_dir();
            result = sys::symlink_running_executable(rel_target, abs_dest);
        }

        let Err(err) = result else {
            return Ok(());
        };
        let errno = err.get_errno();
        if !matches!(
            errno,
            sys::Errno::EEXIST | sys::Errno::EPERM | sys::Errno::EACCES | sys::Errno::EOPNOTSUPP
        ) {
            return Err(err.into());
        }

        // Either the name is taken or the directory is read-only. Look at what's there to find out.
        let mut existing = path::path_buffer_pool::get();
        match sys::readlink(abs_dest, existing.as_mut_slice()) {
            Ok(len) if existing[..len] == *rel_target.as_bytes() => return Ok(()),
            Ok(len) => {
                // The global bin directory also has files that Bun didn't put there, such as `bun`
                // itself.
                if global
                    && !Self::link_leads_into(abs_dest, &existing[..len], self.node_modules_path)
                {
                    return Err(Error::Sys(bun_errno::SystemErrno::EEXIST));
                }
                let _ = sys::unlink(abs_dest);
            }
            Err(readlink_err) => match readlink_err.get_errno() {
                // A file or a directory.
                sys::Errno::EINVAL if global => {
                    return Err(Error::Sys(bun_errno::SystemErrno::EEXIST));
                }
                // pnpm writes its commands as files, so a file is replaced. `unlink` fails on a directory.
                sys::Errno::EINVAL
                    if Self::is_behind_link(&mut self.is_behind_link, self.node_modules_path) =>
                {
                    // If an existing entry isn't the problem, linking would just fail again.
                    if errno != sys::Errno::EEXIST {
                        return Err(err.into());
                    }
                    if sys::unlink(abs_dest).is_err() {
                        return Err(Error::Sys(bun_errno::SystemErrno::EEXIST));
                    }
                }
                sys::Errno::EINVAL => {
                    let _ = sys::delete_tree_absolute(abs_dest.as_bytes());
                }
                // Removed in the meantime.
                sys::Errno::ENOENT if errno == sys::Errno::EEXIST => {}
                // The name is free and the directory is writable, so this file system doesn't
                // support symlinks (e.g. Android's shared storage).
                sys::Errno::ENOENT
                    if !global
                        && sys::access(&Path::from(abs_dest_dir), sys::posix::W_OK).is_ok() =>
                {
                    bun_core::run_once! {{
                        bun_core::warn!(
                            "{}: cannot create symlinks in {}, skipping bin links",
                            bstr::BStr::new(err.name()),
                            bstr::BStr::new(abs_dest_dir),
                        );
                        bun_core::Output::flush();
                    }}
                    return Ok(());
                }
                _ => return Err(err.into()),
            },
        }

        Ok(sys::symlink_running_executable(rel_target, abs_dest)?)
    }

    #[cfg(not(windows))]
    fn resolved_target_parent_escapes_package_dir(&self, abs_target: &ZStr) -> bool {
        let Ok(package_dir) = self.target_package_dir() else {
            return true;
        };
        let package_dir: &ZStr = &package_dir;

        #[cfg(any(target_os = "linux", target_os = "android"))]
        {
            if let Some(escapes) = Self::target_escapes_beneath_package_dir(package_dir, abs_target)
            {
                return escapes;
            }
        }

        let mut real_package_dir_buf = path::path_buffer_pool::get();
        let real_package_dir = match sys::realpath(package_dir, &mut *real_package_dir_buf) {
            Ok(resolved) => resolved,
            Err(_) => return true,
        };

        let Some(target_parent) = path::dirname(abs_target) else {
            return true;
        };
        let mut real_parent_buf = path::path_buffer_pool::get();
        let real_parent = match sys::realpath(&Path::from(target_parent), &mut *real_parent_buf) {
            Ok(resolved) => resolved,
            Err(_) => return true,
        };

        matches!(
            path::is_parent_or_equal(real_package_dir, real_parent),
            path::ParentEqual::Unrelated
        )
    }

    #[cfg(any(target_os = "linux", target_os = "android"))]
    fn target_escapes_beneath_package_dir(package_dir: &ZStr, abs_target: &ZStr) -> Option<bool> {
        let rel = bun_paths::strip_prefix(abs_target, package_dir)?;
        if rel.is_empty() {
            return None;
        }
        let Some(rel_parent) = path::dirname(rel) else {
            return Some(false);
        };
        let Ok(dir) = sys::open_dir_absolute(package_dir).map(sys::Dir::from_fd) else {
            return Some(true);
        };
        let flags = sys::O::PATH | sys::O::CLOEXEC;
        let opened = sys::openat2_beneath(dir.fd(), &Path::from(rel_parent), flags, 0);
        match opened.map(sys::Dir::from_fd) {
            Ok(_) => Some(false),
            Err(err) => match err.get_errno() {
                sys::Errno::ENOSYS
                | sys::Errno::EPERM
                | sys::Errno::EAGAIN
                | sys::Errno::EINVAL => None,
                _ => Some(true),
            },
        }
    }

    /// True when the native binlink optimization has redirected the link
    /// target into a different package than the one that declared the
    /// `bin` field (e.g. `@anthropic-ai/claude-code` -> `@anthropic-ai/claude-code-linux-x64`).
    fn is_native_binlink_redirect(&self) -> bool {
        !strings::eql(self.target_package_name, self.package_name)
    }

    /// Resolve the absolute target for a bin entry inside `package_dir`.
    ///
    /// When redirected into a platform-specific optional dependency (native
    /// binlink optimization), the platform package may lay the binary out
    /// differently than the root package's `bin` field expects. esbuild
    /// mirrors the path exactly (`bin/esbuild` in both) but other packages
    /// ship the binary at the package root under the bin name (e.g.
    /// `@anthropic-ai/claude-code` has `bin/claude.exe` in the root package
    /// but `claude` at the root of `@anthropic-ai/claude-code-linux-x64`,
    /// which has no `bin` field of its own).
    ///
    /// All candidates come from the root package's `bin` entry - its
    /// value (`target`) and its key (`bin_name`):
    ///   1. `<package_dir>/<target>` - the path from the root `bin` field
    ///   2. `<package_dir>/<bin_name>` - the bin name at package root
    ///   3. `<package_dir>/<basename(target)>` - the target's filename at
    ///      package root (`@anthropic-ai/claude-code-win32-x64` ships
    ///      `claude.exe` at root while the root package's `bin` is
    ///      `bin/claude.exe`)
    ///   4. `<package_dir>/<bin_name>.exe` - esbuild ships `esbuild.exe` at
    ///      the root of `@esbuild/win32-x64` while the root package's `bin`
    ///      is the extensionless `bin/esbuild`. Not `#[cfg(windows)]`-gated
    ///      so the redirect still resolves when cross-installing with
    ///      `--os win32`.
    ///
    /// Falls through to (1) when nothing exists so the existing
    /// `skipped_due_to_missing_bin` retry-without-redirect path still fires.
    fn resolve_bin_target(&self, package_dir: &[u8], target: &[u8], bin_name: &[u8]) -> Path {
        if !self.is_native_binlink_redirect() {
            return bin_target_path(package_dir, target);
        }

        let target_basename = path::basename(target);
        let in_subdir = target_basename.len() != target.len();
        let exe_name: Vec<u8> =
            if !bin_name.is_empty() && !strings::has_suffix_comptime(bin_name, b".exe") {
                [bin_name, b".exe"].concat()
            } else {
                Vec::new()
            };
        let at_root = if in_subdir { target_basename } else { b"" };
        for candidate in [target, bin_name, at_root, &exe_name] {
            if !candidate.is_empty()
                && !path_climbs_out(candidate)
                && let abs_target = bin_target_path(package_dir, candidate)
                && sys::exists_z(&abs_target)
            {
                return abs_target;
            }
        }

        // Nothing found; return the primary so `link_bin_or_create_shim` sets
        // `skipped_due_to_missing_bin` and the caller retries without the
        // redirect.
        bin_target_path(package_dir, target)
    }

    /// Checks the length, because a target that `stat` rejects is skipped as missing.
    fn target_package_dir(&self) -> Result<Path, NameTooLong> {
        let node_modules_path = (self.target_node_modules_path).unwrap_or(self.node_modules_path);
        Path::from_parts(&[node_modules_path, self.target_package_name]).check_len()
    }

    /// `.bin`, or the global bin directory.
    fn destination_dir(&self, global: bool) -> Result<Path, NameTooLong> {
        if global {
            Path::from(self.global_bin_path).check_len()
        } else {
            bin_dir_path(self.node_modules_path).check_len()
        }
    }

    // target: what the symlink points to. destination: where the symlink exists on disk.
    pub fn link(&mut self, global: bool) {
        if let Err(err) = self.try_link(global) {
            self.err = Some(err);
        }
    }

    fn try_link(&mut self, global: bool) -> Result<(), Error> {
        let package_dir = self.target_package_dir()?;
        let mut dest_dir = self.destination_dir(global)?;
        let (bin, string_buf, extern_string_buf) =
            (self.bin, self.string_buf, self.extern_string_buf);

        debug_assert!(bin.tag != Tag::None);

        let mut link_named = |this: &mut Self, name: &[u8], target: &[u8]| {
            let Some(target) = bin_target_in_package(target).filter(|_| !name.is_empty()) else {
                return;
            };
            let abs_target = this.resolve_bin_target(&package_dir, &target, name);
            this.link_bin_or_create_shim(
                &abs_target,
                &dest_dir.push_scoped(name),
                global,
                bin_target_needs_resolved_containment_check(&target),
            );
        };

        match bin.kind() {
            Kind::None => {}
            Kind::File(file) => {
                let name = Dependency::unscoped_package_name(self.package_name);
                link_named(self, name, file.slice(string_buf));
            }
            Kind::NamedFile([name, target]) => {
                let name = normalized_bin_name(name.slice(string_buf));
                link_named(self, name, target.slice(string_buf));
            }
            Kind::Map(map) => {
                for i in (map.begin()..map.end()).step_by(2) {
                    let name = normalized_bin_name(extern_string_buf[i as usize].slice(string_buf));
                    let target = extern_string_buf[(i + 1) as usize].slice(string_buf);
                    link_named(self, name, target);
                }
            }
            Kind::Dir(dir) => {
                let Some(target) = bin_target_in_package(dir.slice(string_buf)) else {
                    return Ok(());
                };
                let mut abs_target_dir = bin_target_path(&package_dir, &target);

                let target_dir = match sys::open_dir_absolute(&abs_target_dir) {
                    Ok(d) => sys::Dir::from_fd(d),
                    // https://github.com/npm/cli/blob/366c07e2f3cb9d1c6ddbd03e624a4d73fbd2676e/node_modules/bin-links/lib/link-gently.js#L43
                    Err(err) if err.get_errno() == sys::Errno::ENOENT => {
                        self.skipped_due_to_missing_bin = true;
                        return Ok(());
                    }
                    Err(err) => return Err(err.into()),
                };

                let mut iter = sys::iterate_dir(target_dir.fd());
                while let Some(entry) = iter.next().unwrap_or(None) {
                    if !is_bin_entry(&entry) {
                        continue;
                    }
                    let entry_name = entry.name.slice_u8();
                    let abs_target = abs_target_dir.push_scoped(entry_name);
                    let abs_dest = dest_dir.push_scoped(entry_name);
                    self.link_bin_or_create_shim(&abs_target, &abs_dest, global, true);
                }
            }
        }
        Ok(())
    }

    pub fn unlink(&mut self, global: bool) {
        if let Err(err) = self.try_unlink(global) {
            self.err = Some(err);
        }
    }

    fn try_unlink(&self, global: bool) -> Result<(), Error> {
        let package_dir = self.target_package_dir()?;
        let mut dest_dir = self.destination_dir(global)?;
        let (bin, string_buf, extern_string_buf) =
            (self.bin, self.string_buf, self.extern_string_buf);

        debug_assert!(bin.tag != Tag::None);

        let mut unlink_name = |name: &[u8]| {
            if !name.is_empty() {
                let owner = global.then_some(package_dir.as_bytes());
                Self::unlink_bin_or_shim(&dest_dir.push_scoped(name), owner);
            }
        };

        match bin.kind() {
            Kind::None => {}
            Kind::File(_) => unlink_name(Dependency::unscoped_package_name(self.package_name)),
            Kind::NamedFile([name, _]) => {
                unlink_name(normalized_bin_name(name.slice(string_buf)));
            }
            Kind::Map(map) => {
                for i in (map.begin()..map.end()).step_by(2) {
                    let name = extern_string_buf[i as usize].slice(string_buf);
                    unlink_name(normalized_bin_name(name));
                }
            }
            Kind::Dir(dir) => {
                let target = path::from_portable(dir.slice(string_buf));
                if target.is_empty() {
                    return Ok(());
                }
                let abs_target_dir = bin_target_path(&package_dir, &target);
                let target_dir = sys::Dir::from_fd(sys::open_dir_absolute(&abs_target_dir)?);

                let mut iter = sys::iterate_dir(target_dir.fd());
                while let Some(entry) = iter.next().unwrap_or(None) {
                    if is_bin_entry(&entry) {
                        unlink_name(entry.name.slice_u8());
                    }
                }
            }
        }
        Ok(())
    }
}

/// The installers only link the bins of packages that the command names or installs. This links
/// the bins of the remaining global packages, skipping any name that is already taken.
pub(crate) fn link_free_global_bins(lockfile: &Lockfile, global_bin_path: &ZStr) {
    let pkgs = &lockfile.packages;
    let (Some(dependencies), Some(resolutions)) = (
        pkgs.items_dependencies().first(),
        pkgs.items_resolutions().first(),
    ) else {
        return;
    };
    let string_buf = lockfile.buffers.string_bytes.as_slice();
    let dependencies = dependencies.get(lockfile.buffers.dependencies.as_slice());
    let resolutions = resolutions.get(lockfile.buffers.resolutions.as_slice());
    let placed: Vec<(&[u8], crate::PackageID)> = (dependencies.iter().zip(resolutions))
        .filter_map(|(dependency, id)| Some((dependency.name.slice(string_buf), id.get()?)))
        .collect();
    link_free_bins(lockfile, b"node_modules", Some(global_bin_path), &placed);
}

/// Adds every entry of the `bin_path` folder to `seen`. The linker skips destinations in `seen`,
/// so it leaves those entries untouched.
fn see_names_in(bin_path: &[u8], seen: &mut StringHashMap<()>) -> sys::Maybe<()> {
    let bin_dir = sys::Dir::open(bin_path)?;
    let mut bin_path = Path::from(bin_path);
    let mut iter = sys::iterate_dir(bin_dir.fd());
    while let Some(entry) = iter.next().unwrap_or(None) {
        let name = entry.name.slice_u8();
        #[cfg(windows)]
        let name = (name.strip_suffix(b".bunx"))
            .or_else(|| name.strip_suffix(b".exe"))
            .unwrap_or(name);
        seen.put(&bin_path.push_scoped(name), ());
    }
    Ok(())
}

/// Calls `see_names_in` on the `.bin` folder of `node_modules`. A missing `.bin` adds nothing.
pub(crate) fn see_linked_names(node_modules: &[u8], seen: &mut StringHashMap<()>) {
    let _ = see_names_in(&bin_dir_path(node_modules), seen);
}

/// Links the bins of the packages in `placed`, in order, skipping names that are already taken.
/// `placed` pairs each package with its folder name in `node_modules`.
pub(crate) fn link_free_bins(
    lockfile: &Lockfile,
    node_modules: &[u8],
    global_bin_path: Option<&ZStr>,
    placed: &[(&[u8], crate::PackageID)],
) {
    let mut node_modules_path = Path::from_top_level_dir();
    node_modules_path.push(node_modules);

    let mut seen: StringHashMap<()> = StringHashMap::default();
    match global_bin_path {
        // The linker creates a missing `.bin`, but never a missing global bin folder.
        Some(bin_path) if see_names_in(bin_path, &mut seen).is_err() => return,
        Some(_) => {}
        None => see_linked_names(&node_modules_path, &mut seen),
    }

    for &(folder, package_id) in placed {
        let Some(&bin) = lockfile.packages.items_bin().get(package_id) else {
            continue;
        };
        if bin.tag == Tag::None {
            continue;
        }
        Linker {
            bin,
            target_node_modules_path: None,
            target_package_name: folder,
            target_is_local: lockfile.is_local_folder(package_id),
            seen: Some(&mut seen),
            node_modules_path: &node_modules_path,
            package_name: folder,
            global_bin_path: global_bin_path.unwrap_or(ZStr::EMPTY),
            string_buf: lockfile.buffers.string_bytes.as_slice(),
            extern_string_buf: lockfile.buffers.extern_strings.as_slice(),
            is_behind_link: Some(false),
            err: None,
            skipped_due_to_missing_bin: false,
        }
        .link(global_bin_path.is_some());
    }
}

/// Bins of a package's dependency that the hoisted tree gives to another package.
#[derive(Clone)]
pub struct BinConflict {
    package_id: PackageID,
    alias: String,
    node_modules: Box<[u8]>,
    names: Vec<Box<[u8]>>,
}

/// Finds the bins of `dependency_id`'s dependencies that its scripts would find in a package that
/// it does not depend on. `tree_id` is the hoisted tree it is placed in.
pub fn find_bin_conflicts(
    lockfile: &Lockfile,
    direct_packages: &IdSet<PackageID>,
    tree_id: tree::Id,
    dependency_id: DependencyID,
) -> Vec<BinConflict> {
    let buffers = &lockfile.buffers;
    let trees = buffers.trees.as_slice();
    let hoisted = buffers.hoisted_dependencies.as_slice();
    let dependencies = buffers.dependencies.as_slice();
    let resolutions = buffers.resolutions.as_slice();
    let string_buf = buffers.string_bytes.as_slice();

    // The trees that the package resolves its dependencies in, nearest first.
    let alias = dependencies[dependency_id].name.slice(string_buf);
    let nested_id = trees.find_id(|tree| {
        tree.owner.is_some_and(|owner| {
            owner.parent == tree_id && owner.folder_name(dependencies, string_buf) == alias
        }) && !tree.is_unlinked_member(trees, hoisted, dependencies)
    });
    let ancestors: Vec<tree::Id> = (nested_id.into_iter())
        .chain(tree::ancestors(trees, Some(tree_id)).map(|(id, _)| id))
        .collect();

    let Some(package_id) = resolutions[dependency_id].get() else {
        return Vec::new();
    };
    let mut conflicts = dependency_bins(lockfile, package_id, &ancestors);
    if conflicts.is_empty() {
        return conflicts;
    }

    let rows = lockfile.packages.items_dependencies()[package_id];
    let is_own =
        |owner: PackageID| owner == package_id || rows.ids().any(|row| resolutions[row] == owner);
    let owners: Vec<StringHashMap<PackageID>> = (ancestors.iter().enumerate())
        .map(|(i, &id)| {
            let mut owners = bin_owners(lockfile, direct_packages, id, package_id);
            // The package that a tree is nested in may link its dependencies into the tree's `.bin`.
            if Some(id) != nested_id
                && !lockfile.is_importer_tree_id(id)
                && let Some(owner) = trees[id].owner
                && let Some(parent_id) = resolutions[owner.dependency_id].get()
            {
                for bins in dependency_bins(lockfile, parent_id, &ancestors[i..]) {
                    if !is_own(bins.package_id) {
                        for name in &bins.names {
                            owners.put(name, bins.package_id);
                        }
                    }
                }
            }
            owners
        })
        .collect();

    conflicts.retain_mut(|conflict| {
        conflict.names.retain(|name| {
            (owners.iter())
                .find_map(|owners| owners.get(&**name).copied())
                .is_some_and(|owner| !is_own(owner))
        });
        !conflict.names.is_empty()
    });
    conflicts
}

/// All bins of the dependencies of `package_id`, which resolve in `ancestors`.
fn dependency_bins(
    lockfile: &Lockfile,
    package_id: PackageID,
    ancestors: &[tree::Id],
) -> Vec<BinConflict> {
    let buffers = &lockfile.buffers;
    let trees = buffers.trees.as_slice();
    let hoisted = buffers.hoisted_dependencies.as_slice();
    let dependencies = buffers.dependencies.as_slice();
    let resolutions = buffers.resolutions.as_slice();
    let string_buf = buffers.string_bytes.as_slice();
    let bins = lockfile.packages.items_bin();
    let Some(rows) = (lockfile.packages.items_dependencies()).get(package_id) else {
        return Vec::new();
    };

    let mut result = Vec::new();
    for row in rows.ids() {
        let Some(dependency_package_id) = resolutions[row].within(bins) else {
            continue;
        };
        if bins[dependency_package_id].tag == Tag::None {
            continue;
        }
        let name_hash = dependencies[row].name_hash;
        let Some((placed_in, placed)) = ancestors.iter().find_map(|&tree_id| {
            let tree = &trees[tree_id];
            (tree.dependencies.get(hoisted).iter())
                .find(|&&id| dependencies[id].name_hash == name_hash)
                .map(|&id| (tree_id, id))
        }) else {
            continue;
        };
        if resolutions[placed] != dependency_package_id {
            continue;
        }
        let Some(node_modules) =
            crate::package_installer::abs_node_modules_path(lockfile, string_buf, placed_in)
        else {
            continue;
        };
        let alias = dependencies[placed].name;
        let mut names = Vec::new();
        for_each_bin_name(
            lockfile,
            dependency_package_id,
            alias,
            &node_modules,
            |name| names.push(Box::from(name)),
        );
        result.push(BinConflict {
            package_id: dependency_package_id,
            alias,
            node_modules: Box::from(node_modules.as_bytes()),
            names,
        });
    }
    result
}

/// The package other than `excluded` that is first in `LinkOrder` for each name in a tree's `.bin`.
fn bin_owners(
    lockfile: &Lockfile,
    direct_packages: &IdSet<PackageID>,
    tree_id: tree::Id,
    excluded: PackageID,
) -> StringHashMap<PackageID> {
    let buffers = &lockfile.buffers;
    let string_buf = buffers.string_bytes.as_slice();
    let mut owners: StringHashMap<PackageID> = StringHashMap::default();
    let Some(node_modules) =
        crate::package_installer::abs_node_modules_path(lockfile, string_buf, tree_id)
    else {
        return owners;
    };
    let bins = lockfile.packages.items_bin();
    let package_resolutions = lockfile.packages.items_resolution();
    let tree = &buffers.trees.as_slice()[tree_id];
    let mut packages: Vec<(LinkOrder, PackageID, &String)> = (tree
        .dependencies
        .get(buffers.hoisted_dependencies.as_slice())
        .iter())
    .filter_map(|&dependency_id| {
        let package_id = buffers.resolutions.as_slice()[dependency_id].within(bins)?;
        let bin = &bins[package_id];
        let alias = &buffers.dependencies.as_slice()[dependency_id].name;
        let order = LinkOrder::new(
            direct_packages.is_set_allow_out_of_bound(package_id, false),
            package_resolutions[package_id].tag,
            alias.slice(string_buf),
        );
        (bin.tag != Tag::None && package_id != excluded).then_some((order, package_id, alias))
    })
    .collect();
    packages.shared_sort_by_key(|&(order, ..)| order);
    for (_, package_id, alias) in packages {
        for_each_bin_name(lockfile, package_id, *alias, &node_modules, |name| {
            owners.entry_ref(name).or_insert(package_id);
        });
    }
    owners
}

/// Only the names in `directories.bin` are read from disk.
fn for_each_bin_name(
    lockfile: &Lockfile,
    package_id: PackageID,
    alias: String,
    node_modules: &[u8],
    mut callback: impl FnMut(&[u8]),
) {
    let bin = lockfile.packages.items_bin()[package_id];
    let string_buf = lockfile.buffers.string_bytes.as_slice();
    let dir = match bin.kind() {
        Kind::Dir(dir)
            if bin_target_escapes_package_dir(&path::from_portable(dir.slice(string_buf))) =>
        {
            return;
        }
        Kind::Dir(_) => match sys::Dir::open(node_modules) {
            Ok(dir) => Some(dir),
            Err(_) => return,
        },
        _ => None,
    };
    let mut names = NamesIterator {
        bin,
        i: 0,
        done: false,
        dir_iterator: None,
        package_name: alias,
        destination_node_modules: dir.as_ref().map_or(Fd::INVALID, |dir| dir.fd()),
        buf: path::path_buffer_pool::get(),
        string_buffer: string_buf,
        extern_string_buf: lockfile.buffers.extern_strings.as_slice(),
    };
    while let Ok(Some(name)) = names.next() {
        let name = normalized_bin_name(name);
        if !name.is_empty() {
            callback(name);
        }
    }
}

/// Links `conflicts` into the `node_modules/.bin` of `cwd`, except for names in `env_path`.
pub(crate) fn link_conflicting_bins(
    lockfile: &Lockfile,
    conflicts: &[BinConflict],
    cwd: &[u8],
    env_path: &[u8],
) -> Result<(), Error> {
    if conflicts.is_empty() {
        return Ok(());
    }
    let node_modules_path = Path::from_parts(&[cwd, b"node_modules"]);
    let mut bin_dir = bin_dir_path(&node_modules_path);
    let mut seen: StringHashMap<()> = StringHashMap::default();
    for conflict in conflicts {
        for_each_bin_name(
            lockfile,
            conflict.package_id,
            conflict.alias,
            &conflict.node_modules,
            |name| {
                let is_conflict = (conflict.names.iter()).any(|conflict| **conflict == *name)
                    && bun_which::which(env_path, cwd, name).is_none();
                if !is_conflict {
                    seen.put(&bin_dir.push_scoped(name), ());
                }
            },
        );
        let package_name = (conflict.alias).slice(lockfile.buffers.string_bytes.as_slice());
        let mut linker = Linker {
            bin: lockfile.packages.items_bin()[conflict.package_id],
            target_node_modules_path: Some(&conflict.node_modules),
            target_package_name: package_name,
            target_is_local: lockfile.is_local_folder(conflict.package_id),
            seen: Some(&mut seen),
            node_modules_path: &node_modules_path,
            package_name,
            global_bin_path: ZStr::EMPTY,
            string_buf: lockfile.buffers.string_bytes.as_slice(),
            extern_string_buf: lockfile.buffers.extern_strings.as_slice(),
            is_behind_link: None,
            err: None,
            skipped_due_to_missing_bin: false,
        };
        linker.link(false);
        if let Some(err) = linker.err {
            return Err(err);
        }
    }
    Ok(())
}
