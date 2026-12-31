use core::cmp::Ordering;
use core::fmt;
use std::borrow::Cow;

use bstr::BStr;

use bun_core::fmt::{PathFormatOptions, PathSep, fmt_path_u8 as fmt_path};
use bun_core::strings;
use bun_semver as semver;
use bun_semver::String;
use bun_semver::string::Buf as StringBuf;
use bun_semver::version::VersionInt;

use crate::dependency::{self, TagExt as _};
use crate::repository::{Repository, RepositoryExt as _, is_safe_resolved_tag};
use crate::versioned_url::VersionedURLType;

pub type Resolution = ResolutionType<u64>;

impl Resolution {
    /// True when this resolution can satisfy `dep_version`: npm ranges by
    /// semver, git/github by exact repo equality. Any other kind pairing
    /// (workspace, folder, tarball, dist-tag, …) never satisfies. This is
    /// the comparison the resolver's deferred-peer phase uses to bind peer
    /// edges against already-resolved packages.
    pub(crate) fn satisfies_dependency_version(
        &self,
        dep_version: &dependency::Version,
        dep_version_buf: &[u8],
        resolution_buf: &[u8],
    ) -> bool {
        if let Kind::Npm(resolved) = self.kind()
            && let dependency::Value::Npm(npm) = &dep_version.value
        {
            return npm
                .version
                .satisfies(resolved.version, dep_version_buf, resolution_buf);
        }

        if let Kind::Git(resolved) = self.kind()
            && let dependency::Value::Git(git) = &dep_version.value
        {
            return resolved.eql(git, resolution_buf, dep_version_buf);
        }

        if let Kind::Github(resolved) = self.kind()
            && let dependency::Value::Github(github) = &dep_version.value
        {
            return resolved.eql(github, resolution_buf, dep_version_buf);
        }

        false
    }

    /// Returns which of a dependency's two names the entries of `trustedDependencies` are matched
    /// against.
    #[inline]
    pub fn trusted_name<T>(&self, by_alias: T, by_pkg_name: T) -> T {
        if self.tag == Tag::Npm {
            by_pkg_name
        } else {
            by_alias
        }
    }
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct ResolutionType<SemverInt: VersionInt> {
    pub tag: Tag,
    pub(crate) _padding: [u8; 7],
    pub(crate) value: Value<SemverInt>,
}

/// Compat alias for the stub-era flat `npm` field type. Identical layout to
/// `VersionedURLType<u64>` (`{ version, url }`); kept so existing
/// `Value { npm: NpmVersionInfo { .. } }` initializers keep resolving.
pub(crate) type NpmVersionInfo = VersionedURLType<u64>;

impl<SemverInt: VersionInt> Default for ResolutionType<SemverInt> {
    fn default() -> Self {
        Self {
            tag: Tag::Uninitialized,
            _padding: [0; 7],
            value: Value { uninitialized: () },
        }
    }
}

/// Rust-side equivalent of `bun.meta.Tagged(Value, Tag)` — a tagged view of `Value`
/// used by [`ResolutionType::init`] / [`value_init`] to construct a zero-padded union.
// `Tag` is a `#[repr(transparent)] struct Tag(u8)` with sparse `pub const`
// associated values; the derive maps `Self::Variant` → `Tag::Variant` by name.
#[derive(Clone, Copy, bun_core::EnumTag)]
#[enum_tag(existing = Tag)]
pub enum TaggedValue<SemverInt: VersionInt> {
    Uninitialized,
    Root,
    Npm(VersionedURLType<SemverInt>),
    Folder(String),
    LocalTarball(String),
    Github(Repository),
    Git(Repository),
    Symlink(String),
    Workspace(String),
    RemoteTarball(String),
    SingleFileModule(String),
}

/// What [`ResolutionType::kind`] returns: the tag, and the payload that it selects.
#[derive(Clone, Copy)]
pub enum Kind<'a, SemverInt: VersionInt> {
    Uninitialized,
    Root,
    Npm(&'a VersionedURLType<SemverInt>),
    Folder(&'a String),
    LocalTarball(&'a String),
    Github(&'a Repository),
    Git(&'a Repository),
    Symlink(&'a String),
    Workspace(&'a String),
    RemoteTarball(&'a String),
    SingleFileModule(&'a String),
    /// A byte that is no [`Tag`] constant.
    Unknown,
}

impl<SemverInt: VersionInt> ResolutionType<SemverInt> {
    /// Construct from a tagged value, e.g. `Resolution::init(TaggedValue::Npm(...))`.
    #[inline]
    pub(crate) fn init(value: TaggedValue<SemverInt>) -> Self {
        Self {
            tag: value.tag(),
            _padding: [0; 7],
            value: value_init(value),
        }
    }

    /// Convenience constructor for a root resolution.
    #[inline]
    pub(crate) fn init_root() -> Self {
        Self::init(TaggedValue::Root)
    }

    /// Convenience constructor for a symlink resolution.
    #[inline]
    pub(crate) fn init_symlink(s: String) -> Self {
        Self::init(TaggedValue::Symlink(s))
    }

    // ── Tag-checked union accessors ────────────────────────────────────────
    // Every `Value` payload is `Copy` (`String` handles, `Repository`,
    // `VersionedURLType`) and the union is zero-initialized, so reading the
    // wrong variant is well-defined garbage — the macro debug-asserts the tag.
    bun_core::extern_union_accessors! {
        tag: tag as Tag, value: value;
        Npm              => pub npm: VersionedURLType<SemverInt>, mut npm_mut;
        Folder           => pub folder: String;
        LocalTarball     => pub local_tarball: String;
        RemoteTarball    => pub remote_tarball: String;
        Workspace        => pub workspace: String;
        Symlink          => symlink: String;
        SingleFileModule => single_file_module: String;
        Git              => pub git: Repository, pub mut git_mut;
        Github           => github: Repository, pub mut github_mut;
    }

    /// With a plain `#[inline]` LLVM leaves a call and a jump table where one tag is tested.
    #[inline(always)]
    pub fn kind(&self) -> Kind<'_, SemverInt> {
        match self.tag {
            Tag::Uninitialized => Kind::Uninitialized,
            Tag::Root => Kind::Root,
            Tag::Npm => Kind::Npm(self.npm()),
            Tag::Folder => Kind::Folder(self.folder()),
            Tag::LocalTarball => Kind::LocalTarball(self.local_tarball()),
            Tag::Github => Kind::Github(self.github()),
            Tag::Git => Kind::Git(self.git()),
            Tag::Symlink => Kind::Symlink(self.symlink()),
            Tag::Workspace => Kind::Workspace(self.workspace()),
            Tag::RemoteTarball => Kind::RemoteTarball(self.remote_tarball()),
            Tag::SingleFileModule => Kind::SingleFileModule(self.single_file_module()),
            _ => Kind::Unknown,
        }
    }

    /// The `npm` payload to write to, if that is the tag.
    #[inline]
    pub(crate) fn try_npm_mut(&mut self) -> Option<&mut VersionedURLType<SemverInt>> {
        (self.tag == Tag::Npm).then(|| self.npm_mut())
    }

    pub(crate) fn can_enqueue_install_task(&self) -> bool {
        self.tag.can_enqueue_install_task()
    }

    pub(crate) fn from_text_lockfile(
        res_str: &[u8],
        string_buf: &mut StringBuf,
    ) -> Result<Self, FromTextLockfileError> {
        if res_str.starts_with(b"root:") {
            return Ok(Self::init(TaggedValue::Root));
        }

        if let Some(link) = strings::without_prefix_if_possible_comptime(res_str, b"link:") {
            let link = string_buf.append(link);
            return Ok(Self::init(TaggedValue::Symlink(link)));
        }

        if let Some(workspace) =
            strings::without_prefix_if_possible_comptime(res_str, b"workspace:")
        {
            let workspace = string_buf.append(workspace);
            return Ok(Self::init(TaggedValue::Workspace(workspace)));
        }

        if let Some(folder) = strings::without_prefix_if_possible_comptime(res_str, b"file:") {
            let folder = string_buf.append(folder);
            return Ok(Self::init(TaggedValue::Folder(folder)));
        }

        match dependency::VersionTag::infer(res_str) {
            dependency::VersionTag::Git => Ok(Self::init(TaggedValue::Git(
                Repository::parse_append_git(res_str, string_buf)?,
            ))),
            dependency::VersionTag::Github => Ok(Self::init(TaggedValue::Github(
                Repository::parse_append_github(res_str, string_buf)?,
            ))),
            dependency::VersionTag::Tarball => {
                if dependency::is_remote_tarball(res_str) {
                    return Ok(Self::init(TaggedValue::RemoteTarball(
                        string_buf.append(res_str),
                    )));
                }

                Ok(Self::init(TaggedValue::LocalTarball(
                    string_buf.append(res_str),
                )))
            }
            dependency::VersionTag::Npm => {
                let version_literal = string_buf.append(res_str);
                let parsed = semver::VersionType::<SemverInt>::parse(
                    version_literal.sliced(string_buf.bytes.as_slice()),
                );

                if !parsed.is_valid() {
                    return Err(FromTextLockfileError::UnexpectedResolution);
                }

                if parsed.version.major.is_none()
                    || parsed.version.minor.is_none()
                    || parsed.version.patch.is_none()
                {
                    return Err(FromTextLockfileError::UnexpectedResolution);
                }

                Ok(Self {
                    tag: Tag::Npm,
                    _padding: [0; 7],
                    value: Value {
                        npm: VersionedURLType {
                            version: parsed.version.min(),

                            // will fill this later
                            url: String::default(),
                        },
                    },
                })
            }

            // covered above
            dependency::VersionTag::Workspace => Err(FromTextLockfileError::UnexpectedResolution),
            dependency::VersionTag::Symlink => Err(FromTextLockfileError::UnexpectedResolution),
            dependency::VersionTag::Folder => Err(FromTextLockfileError::UnexpectedResolution),

            // even though it's a dependency type, it's not
            // possible for 'catalog:' to be written to the
            // lockfile for any resolution because the install
            // will fail it it's not successfully replaced by
            // a version
            dependency::VersionTag::Catalog => Err(FromTextLockfileError::UnexpectedResolution),

            // should not happen
            dependency::VersionTag::DistTag => Err(FromTextLockfileError::UnexpectedResolution),
            dependency::VersionTag::Uninitialized => {
                Err(FromTextLockfileError::UnexpectedResolution)
            }
        }
    }

    pub(crate) fn from_pnpm_lockfile(
        res_str: &[u8],
        string_buf: &mut StringBuf,
    ) -> Result<Resolution, FromPnpmLockfileError> {
        if let Some(user_repo_tar_committish) =
            strings::without_prefix_if_possible_comptime(res_str, b"https://codeload.github.com/")
        {
            let Some(user_end) = strings::index_of_char_usize(user_repo_tar_committish, b'/')
            else {
                return Err(FromPnpmLockfileError::InvalidPnpmLockfile);
            };
            let user = &user_repo_tar_committish[..user_end];
            let repo_tar_committish = &user_repo_tar_committish[user_end + 1..];

            let Some(repo_end) = strings::index_of_char_usize(repo_tar_committish, b'/') else {
                return Err(FromPnpmLockfileError::InvalidPnpmLockfile);
            };
            let repo = &repo_tar_committish[..repo_end];
            let tar_committish = &repo_tar_committish[repo_end + 1..];

            let Some(tar_end) = strings::index_of_char_usize(tar_committish, b'/') else {
                return Err(FromPnpmLockfileError::InvalidPnpmLockfile);
            };
            let committish = &tar_committish[tar_end + 1..];
            if !is_safe_resolved_tag(committish) {
                return Err(FromPnpmLockfileError::InvalidPnpmLockfile);
            }
            let committish = string_buf.append(committish);

            return Ok(Resolution::init(TaggedValue::Github(Repository {
                owner: string_buf.append(user),
                repo: string_buf.append(repo),
                committish,
                // `resolved` names the cache folder. As in the package-lock.json migration, it is
                // the full commit hash.
                resolved: committish,
                ..Default::default()
            })));
        }

        if let Some(path) = strings::without_prefix_if_possible_comptime(res_str, b"file:") {
            if res_str.ends_with(b".tgz") {
                return Ok(Resolution::init(TaggedValue::LocalTarball(
                    string_buf.append(path),
                )));
            }
            return Ok(Resolution::init(TaggedValue::Folder(
                string_buf.append(&bun_paths::from_portable(path)),
            )));
        }

        match dependency::VersionTag::infer(res_str) {
            dependency::VersionTag::Git => Ok(Resolution::init(TaggedValue::Git(
                Repository::parse_append_git(res_str, string_buf)?,
            ))),
            dependency::VersionTag::Github => Ok(Resolution::init(TaggedValue::Github(
                Repository::parse_append_github(res_str, string_buf)?,
            ))),
            dependency::VersionTag::Tarball => {
                if dependency::is_remote_tarball(res_str) {
                    return Ok(Resolution::init(TaggedValue::RemoteTarball(
                        string_buf.append(res_str),
                    )));
                }
                Ok(Resolution::init(TaggedValue::LocalTarball(
                    string_buf.append(res_str),
                )))
            }
            dependency::VersionTag::Npm => {
                let version_literal = string_buf.append(res_str);
                // This fn returns `Resolution` (= `ResolutionType<u64>`),
                // not `Self`, so parse at `u64` regardless of the impl's SemverInt.
                let parsed =
                    semver::Version::parse(version_literal.sliced(string_buf.bytes.as_slice()));

                if !parsed.is_valid() {
                    return Err(FromPnpmLockfileError::InvalidPnpmLockfile);
                }

                if parsed.version.major.is_none()
                    || parsed.version.minor.is_none()
                    || parsed.version.patch.is_none()
                {
                    return Err(FromPnpmLockfileError::InvalidPnpmLockfile);
                }

                Ok(Resolution::init(TaggedValue::Npm(VersionedURLType {
                    version: parsed.version.min(),
                    // set afterwards
                    url: String::default(),
                })))
            }

            dependency::VersionTag::Workspace => Err(FromPnpmLockfileError::InvalidPnpmLockfile),
            dependency::VersionTag::Symlink => Err(FromPnpmLockfileError::InvalidPnpmLockfile),
            dependency::VersionTag::Folder => Err(FromPnpmLockfileError::InvalidPnpmLockfile),
            dependency::VersionTag::Catalog => Err(FromPnpmLockfileError::InvalidPnpmLockfile),
            dependency::VersionTag::DistTag => Err(FromPnpmLockfileError::InvalidPnpmLockfile),
            dependency::VersionTag::Uninitialized => {
                Err(FromPnpmLockfileError::InvalidPnpmLockfile)
            }
        }
    }

    pub(crate) fn order(&self, rhs: &Self, lhs_buf: &[u8], rhs_buf: &[u8]) -> Ordering {
        if self.tag != rhs.tag {
            return self.tag.0.cmp(&rhs.tag.0);
        }

        match self.tag {
            Tag::Npm => self.npm().order(rhs.npm(), lhs_buf, rhs_buf),
            Tag::LocalTarball => self
                .local_tarball()
                .order(*rhs.local_tarball(), lhs_buf, rhs_buf),
            Tag::Folder => self.folder().order(*rhs.folder(), lhs_buf, rhs_buf),
            Tag::RemoteTarball => {
                self.remote_tarball()
                    .order(*rhs.remote_tarball(), lhs_buf, rhs_buf)
            }
            Tag::Workspace => self.workspace().order(*rhs.workspace(), lhs_buf, rhs_buf),
            Tag::Symlink => self.symlink().order(*rhs.symlink(), lhs_buf, rhs_buf),
            Tag::SingleFileModule => {
                self.single_file_module()
                    .order(*rhs.single_file_module(), lhs_buf, rhs_buf)
            }
            Tag::Git => self.git().order(rhs.git(), lhs_buf, rhs_buf),
            Tag::Github => self.github().order(rhs.github(), lhs_buf, rhs_buf),
            _ => Ordering::Equal,
        }
    }

    /// Named `clone_into` (not `clone`) to avoid shadowing `Clone::clone` now
    /// that `ResolutionType: Clone + Copy`.
    pub(crate) fn clone_into<B>(&self, buf: &[u8], builder: &mut B) -> Self
    where
        B: StringBuilderLike,
    {
        let value = match self.kind() {
            Kind::Npm(npm) => value_init(TaggedValue::Npm(npm.clone(buf, builder))),
            Kind::LocalTarball(tarball) => value_init(TaggedValue::LocalTarball(
                builder.append::<String>(tarball.slice(buf)),
            )),
            Kind::Folder(folder) => value_init(TaggedValue::Folder(
                builder.append::<String>(folder.slice(buf)),
            )),
            Kind::RemoteTarball(tarball) => value_init(TaggedValue::RemoteTarball(
                builder.append::<String>(tarball.slice(buf)),
            )),
            Kind::Workspace(workspace) => value_init(TaggedValue::Workspace(
                builder.append::<String>(workspace.slice(buf)),
            )),
            Kind::Symlink(symlink) => value_init(TaggedValue::Symlink(
                builder.append::<String>(symlink.slice(buf)),
            )),
            Kind::SingleFileModule(module) => value_init(TaggedValue::SingleFileModule(
                builder.append::<String>(module.slice(buf)),
            )),
            Kind::Git(git) => value_init(TaggedValue::Git(git.clone(buf, builder))),
            Kind::Github(github) => value_init(TaggedValue::Github(github.clone(buf, builder))),
            Kind::Root => value_init(TaggedValue::Root),
            Kind::Uninitialized => value_init(TaggedValue::Uninitialized),
            Kind::Unknown => panic!("Internal error: unexpected resolution tag: {}", self.tag.0),
        };
        Self {
            tag: self.tag,
            _padding: [0; 7],
            value,
        }
    }

    pub(crate) fn copy(&self) -> Self {
        match self.kind() {
            Kind::Npm(npm) => Self::init(TaggedValue::Npm(*npm)),
            Kind::LocalTarball(tarball) => Self::init(TaggedValue::LocalTarball(*tarball)),
            Kind::Folder(folder) => Self::init(TaggedValue::Folder(*folder)),
            Kind::RemoteTarball(tarball) => Self::init(TaggedValue::RemoteTarball(*tarball)),
            Kind::Workspace(workspace) => Self::init(TaggedValue::Workspace(*workspace)),
            Kind::Symlink(symlink) => Self::init(TaggedValue::Symlink(*symlink)),
            Kind::SingleFileModule(module) => Self::init(TaggedValue::SingleFileModule(*module)),
            Kind::Git(git) => Self::init(TaggedValue::Git(*git)),
            Kind::Github(github) => Self::init(TaggedValue::Github(*github)),
            Kind::Root => Self::init(TaggedValue::Root),
            Kind::Uninitialized => Self::init(TaggedValue::Uninitialized),
            Kind::Unknown => panic!("Internal error: unexpected resolution tag: {}", self.tag.0),
        }
    }

    pub fn fmt<'a>(
        &'a self,
        string_bytes: &'a [u8],
        path_sep: PathSep,
    ) -> Formatter<'a, SemverInt> {
        Formatter {
            resolution: self,
            buf: string_bytes,
            path_sep,
        }
    }

    pub fn fmt_store_path<'a>(&'a self, string_buf: &'a [u8]) -> StorePathFormatter<'a, SemverInt> {
        StorePathFormatter {
            res: self,
            string_buf,
        }
    }

    pub(crate) fn fmt_url<'a>(&'a self, string_bytes: &'a [u8]) -> URLFormatter<'a, SemverInt> {
        URLFormatter {
            resolution: self,
            buf: string_bytes,
        }
    }

    pub(crate) fn fmt_for_debug<'a>(
        &'a self,
        string_bytes: &'a [u8],
    ) -> DebugFormatter<'a, SemverInt> {
        DebugFormatter {
            resolution: self,
            buf: string_bytes,
        }
    }

    pub(crate) fn eql(&self, rhs: &Self, lhs_string_buf: &[u8], rhs_string_buf: &[u8]) -> bool {
        if self.tag != rhs.tag {
            return false;
        }

        match self.tag {
            Tag::Root => true,
            Tag::Npm => self.npm().eql(rhs.npm()),
            Tag::LocalTarball => {
                self.local_tarball()
                    .eql(*rhs.local_tarball(), lhs_string_buf, rhs_string_buf)
            }
            Tag::Folder => self
                .folder()
                .eql(*rhs.folder(), lhs_string_buf, rhs_string_buf),
            Tag::RemoteTarball => {
                self.remote_tarball()
                    .eql(*rhs.remote_tarball(), lhs_string_buf, rhs_string_buf)
            }
            Tag::Workspace => {
                self.workspace()
                    .eql(*rhs.workspace(), lhs_string_buf, rhs_string_buf)
            }
            Tag::Symlink => self
                .symlink()
                .eql(*rhs.symlink(), lhs_string_buf, rhs_string_buf),
            Tag::SingleFileModule => self.single_file_module().eql(
                *rhs.single_file_module(),
                lhs_string_buf,
                rhs_string_buf,
            ),
            Tag::Git => self.git().eql(rhs.git(), lhs_string_buf, rhs_string_buf),
            Tag::Github => self
                .github()
                .eql(rhs.github(), lhs_string_buf, rhs_string_buf),
            _ => unreachable!(),
        }
    }
}

// Local alias for the `bun_semver::StringBuilder` trait (`append<T>`),
// kept so dependents that named `resolution::StringBuilderLike` still resolve.
pub use bun_semver::StringBuilder as StringBuilderLike;

pub struct StorePathFormatter<'a, SemverInt: VersionInt> {
    res: &'a ResolutionType<SemverInt>,
    string_buf: &'a [u8],
    // opts: String.StorePathFormatter.Options,
}

impl<'a, SemverInt: VersionInt> fmt::Display for StorePathFormatter<'a, SemverInt> {
    fn fmt(&self, writer: &mut fmt::Formatter<'_>) -> fmt::Result {
        let string_buf = self.string_buf;
        let res = self.res;
        match res.kind() {
            Kind::Root => writer.write_str("root"),
            Kind::Npm(npm) => {
                let version = &npm.version;
                write!(
                    writer,
                    "{}.{}.{}",
                    version.major, version.minor, version.patch
                )?;
                for (sign, tag) in [('-', &version.tag.pre), ('+', &version.tag.build)] {
                    if !tag.value.is_empty() {
                        write!(writer, "{sign}{}", tag.value.fmt_store_path(string_buf))?;
                    }
                }
                Ok(())
            }
            Kind::LocalTarball(tarball) => {
                write!(writer, "{}", tarball.fmt_store_path(string_buf))
            }
            Kind::RemoteTarball(tarball) => {
                write!(writer, "{}", fmt_store_url(tarball.slice(string_buf)))
            }
            Kind::Folder(folder) => write!(writer, "{}", folder.fmt_store_path(string_buf)),
            Kind::Git(git) => write!(writer, "{}", git.fmt_store_path("git+", string_buf)),
            Kind::Github(github) => {
                write!(writer, "{}", github.fmt_store_path("github+", string_buf))
            }
            Kind::Workspace(workspace) => {
                write!(writer, "{}", workspace.fmt_store_path(string_buf))
            }
            Kind::Symlink(symlink) => write!(writer, "{}", symlink.fmt_store_path(string_buf)),
            Kind::SingleFileModule(module) => {
                write!(writer, "{}", module.fmt_store_path(string_buf))
            }
            _ => Ok(()),
        }
    }
}

/// Store path of a tarball or repository URL. The store path becomes a
/// directory name (realpaths, stack traces, `bun pm` output), so the userinfo
/// and the query string, which is where credentials go, are left out of it;
/// when either was present, the hash of the complete URL takes their place so
/// that URLs differing only in those parts still get separate entries:
/// `https://user:token@host/pkg.tgz?token=x` becomes
/// `https+++host+pkg.tgz+<16 hex>`. A URL without either part is spelled out
/// unchanged.
pub(crate) struct StoreURLFormatter<'a> {
    url: &'a [u8],
}

pub(crate) fn fmt_store_url(url: &[u8]) -> StoreURLFormatter<'_> {
    StoreURLFormatter { url }
}

/// Returns `(authority_start, host_start, query_start)`. The userinfo is
/// `authority_start..host_start`.
fn url_credential_offsets(url: &[u8]) -> (usize, usize, usize) {
    // RFC 3986: the authority ends at the first `/`, `?` or `#`, and the userinfo ends at the
    // authority's last `@`.
    let authority_start = match strings::index_of_char_usize(url, b':') {
        Some(colon) if url[colon + 1..].starts_with(b"//") => colon + b"://".len(),
        _ => 0,
    };
    let authority_end = strings::index_of_any(&url[authority_start..], b"/?#")
        .map_or(url.len(), |i| authority_start + i);
    let host_start = strings::last_index_of_char(&url[authority_start..authority_end], b'@')
        .map_or(authority_start, |at| authority_start + at + 1);
    let query_start = strings::index_of_char_usize(&url[host_start..], b'?')
        .map_or(url.len(), |i| host_start + i);
    (authority_start, host_start, query_start)
}

/// Appends a `scheme://` URL without its userinfo and query string. The `#fragment` is kept.
pub(crate) fn append_without_url_credentials(out: &mut Vec<u8>, specifier: &[u8]) {
    let (authority_start, host_start, query_start) = url_credential_offsets(specifier);
    if authority_start == 0 {
        out.extend_from_slice(specifier);
        return;
    }
    out.extend_from_slice(&specifier[..authority_start]);
    out.extend_from_slice(&specifier[host_start..query_start]);
    let query = &specifier[query_start..];
    if let Some(fragment) = strings::index_of_char_usize(query, b'#') {
        out.extend_from_slice(&query[fragment..]);
    }
}

/// Keeps the query string, because a registry may sign its tarball URLs.
pub(crate) fn append_without_url_userinfo(out: &mut Vec<u8>, url: &[u8]) {
    let (authority_start, host_start, _) = url_credential_offsets(url);
    out.extend_from_slice(&url[..authority_start]);
    out.extend_from_slice(&url[if authority_start == 0 { 0 } else { host_start }..]);
}

impl fmt::Display for StoreURLFormatter<'_> {
    fn fmt(&self, writer: &mut fmt::Formatter<'_>) -> fmt::Result {
        let url = self.url;
        let (authority_start, host_start, query_start) = url_credential_offsets(url);

        write!(
            writer,
            "{}{}",
            semver::string::fmt_store_path(&url[..authority_start]),
            semver::string::fmt_store_path(&url[host_start..query_start]),
        )?;
        if host_start != authority_start || query_start != url.len() {
            write!(writer, "+{:016x}", bun_wyhash::hash(url))?;
        }
        Ok(())
    }
}

/// `tarball` is as package.json spells it.
fn local_tarball_path<'a>(tarball: &'a String, buf: &'a [u8]) -> Cow<'a, [u8]> {
    bun_paths::portable::from_portable_rooted(tarball.slice(buf))
}

pub struct URLFormatter<'a, SemverInt: VersionInt> {
    resolution: &'a ResolutionType<SemverInt>,

    buf: &'a [u8],
}

impl<'a, SemverInt: VersionInt> URLFormatter<'a, SemverInt> {
    /// Prefer this over the `Display` impl whenever the output is persisted to
    /// disk (yarn.lock, lockfile JSON): `core::fmt::Display` routes through
    /// `&str` and the `BStr` adapter is *lossy* on non-UTF-8 bytes (a Linux
    /// folder/tarball path under a Latin-1 directory would emit U+FFFD instead
    /// of the original byte). `write_to` pushes the lockfile string-buffer
    /// bytes through unchanged.
    pub(crate) fn write_to<W>(&self, writer: &mut W) -> Result<(), bun_core::Error>
    where
        W: bun_core::io::Write + ?Sized,
    {
        let buf = self.buf;
        let res = self.resolution;
        match res.kind() {
            Kind::Npm(npm) => writer.write_all(npm.url.slice(buf)),
            Kind::LocalTarball(tarball) => write!(
                writer,
                "{}",
                fmt_path(
                    &local_tarball_path(tarball, buf),
                    PathFormatOptions {
                        path_sep: PathSep::Posix,
                        ..Default::default()
                    },
                )
            ),
            Kind::Folder(folder) => writer.write_all(folder.slice(buf)),
            Kind::RemoteTarball(tarball) => writer.write_all(tarball.slice(buf)),
            // `Repository::format_as` still goes through `fmt::Write`
            // (and uses `BStr` internally); git/github URLs are ASCII in
            // practice so byte-exactness is preserved. A follow-up shard owns
            // `repository.rs` if that ever needs a byte-level path too.
            Kind::Git(git) => write!(writer, "{}", git.fmt("git+", buf)),
            Kind::Github(github) => write!(writer, "{}", github.fmt("github:", buf)),
            Kind::Workspace(workspace) => {
                writer.write_all(b"workspace:")?;
                writer.write_all(workspace.slice(buf))
            }
            Kind::Symlink(symlink) => {
                writer.write_all(b"link:")?;
                writer.write_all(symlink.slice(buf))
            }
            Kind::SingleFileModule(module) => {
                writer.write_all(b"module:")?;
                writer.write_all(module.slice(buf))
            }
            _ => Ok(()),
        }
    }
}

// Kept for the ~dozen call sites that interpolate into
// `format_args!` for terminal/log output (Output::err, pretty_errorln, …),
// where lossy U+FFFD on the rare non-UTF-8 byte is acceptable. File-producing
// callers MUST use [`URLFormatter::write_to`] instead.
impl<'a, SemverInt: VersionInt> fmt::Display for URLFormatter<'a, SemverInt> {
    fn fmt(&self, writer: &mut fmt::Formatter<'_>) -> fmt::Result {
        let buf = self.buf;
        let res = self.resolution;
        match res.kind() {
            Kind::Npm(npm) => write!(writer, "{}", BStr::new(npm.url.slice(buf))),
            Kind::LocalTarball(tarball) => fmt_path(
                &local_tarball_path(tarball, buf),
                PathFormatOptions {
                    path_sep: PathSep::Posix,
                    ..Default::default()
                },
            )
            .fmt(writer),
            Kind::Folder(folder) => write!(writer, "{}", BStr::new(folder.slice(buf))),
            Kind::RemoteTarball(tarball) => {
                write!(writer, "{}", BStr::new(tarball.slice(buf)))
            }
            Kind::Git(git) => git.format_as("git+", buf, writer),
            Kind::Github(github) => github.format_as("github:", buf, writer),
            Kind::Workspace(workspace) => {
                write!(writer, "workspace:{}", BStr::new(workspace.slice(buf)))
            }
            Kind::Symlink(symlink) => write!(writer, "link:{}", BStr::new(symlink.slice(buf))),
            Kind::SingleFileModule(module) => {
                write!(writer, "module:{}", BStr::new(module.slice(buf)))
            }
            _ => Ok(()),
        }
    }
}

pub struct Formatter<'a, SemverInt: VersionInt> {
    resolution: &'a ResolutionType<SemverInt>,
    buf: &'a [u8],
    path_sep: PathSep,
}

impl<'a, SemverInt: VersionInt> Formatter<'a, SemverInt> {
    fn local_tarball(&self, tarball: &'a String) -> Cow<'a, [u8]> {
        match self.path_sep {
            PathSep::Any => tarball.slice(self.buf).into(),
            PathSep::Auto | PathSep::Posix => local_tarball_path(tarball, self.buf),
        }
    }

    /// See [`URLFormatter::write_to`] for rationale — `Display` is lossy on
    /// non-UTF-8 path bytes; this writes the lockfile string-buffer slices
    /// verbatim via `write_all`.
    pub(crate) fn write_to<W>(&self, writer: &mut W) -> Result<(), bun_core::Error>
    where
        W: bun_core::io::Write + ?Sized,
    {
        let buf = self.buf;
        let res = self.resolution;
        match res.kind() {
            Kind::Npm(npm) => write!(writer, "{}", npm.version.fmt(buf)),
            Kind::LocalTarball(tarball) => write!(
                writer,
                "{}",
                fmt_path(
                    &self.local_tarball(tarball),
                    PathFormatOptions {
                        path_sep: self.path_sep,
                        ..Default::default()
                    },
                )
            ),
            Kind::Folder(folder) => write!(
                writer,
                "{}",
                fmt_path(
                    folder.slice(buf),
                    PathFormatOptions {
                        path_sep: self.path_sep,
                        ..Default::default()
                    },
                )
            ),
            Kind::RemoteTarball(tarball) => writer.write_all(tarball.slice(buf)),
            Kind::Git(git) => write!(writer, "{}", git.fmt("git+", buf)),
            Kind::Github(github) => write!(writer, "{}", github.fmt("github:", buf)),
            Kind::Workspace(workspace) => {
                writer.write_all(b"workspace:")?;
                write!(
                    writer,
                    "{}",
                    fmt_path(
                        workspace.slice(buf),
                        PathFormatOptions {
                            path_sep: self.path_sep,
                            ..Default::default()
                        },
                    )
                )
            }
            Kind::Symlink(symlink) => {
                writer.write_all(b"link:")?;
                write!(
                    writer,
                    "{}",
                    fmt_path(
                        symlink.slice(buf),
                        PathFormatOptions {
                            path_sep: self.path_sep,
                            ..Default::default()
                        },
                    )
                )
            }
            Kind::SingleFileModule(module) => {
                writer.write_all(b"module:")?;
                writer.write_all(module.slice(buf))
            }
            _ => Ok(()),
        }
    }
}

// Kept for terminal/log call sites (Output::err, tree printer, …).
// Persisted-to-disk callers (Yarn.rs) MUST use [`Formatter::write_to`].
impl<'a, SemverInt: VersionInt> fmt::Display for Formatter<'a, SemverInt> {
    fn fmt(&self, writer: &mut fmt::Formatter<'_>) -> fmt::Result {
        let buf = self.buf;
        let res = self.resolution;
        match res.kind() {
            Kind::Npm(npm) => npm.version.fmt(buf).fmt(writer),
            Kind::LocalTarball(tarball) => fmt_path(
                &self.local_tarball(tarball),
                PathFormatOptions {
                    path_sep: self.path_sep,
                    ..Default::default()
                },
            )
            .fmt(writer),
            Kind::Folder(folder) => fmt_path(
                folder.slice(buf),
                PathFormatOptions {
                    path_sep: self.path_sep,
                    ..Default::default()
                },
            )
            .fmt(writer),
            Kind::RemoteTarball(tarball) => {
                write!(writer, "{}", BStr::new(tarball.slice(buf)))
            }
            Kind::Git(git) => git.format_as("git+", buf, writer),
            Kind::Github(github) => github.format_as("github:", buf, writer),
            Kind::Workspace(workspace) => write!(
                writer,
                "workspace:{}",
                fmt_path(
                    workspace.slice(buf),
                    PathFormatOptions {
                        path_sep: self.path_sep,
                        ..Default::default()
                    },
                )
            ),
            Kind::Symlink(symlink) => write!(
                writer,
                "link:{}",
                fmt_path(
                    symlink.slice(buf),
                    PathFormatOptions {
                        path_sep: self.path_sep,
                        ..Default::default()
                    },
                )
            ),
            Kind::SingleFileModule(module) => {
                write!(writer, "module:{}", BStr::new(module.slice(buf)))
            }
            _ => Ok(()),
        }
    }
}

pub struct DebugFormatter<'a, SemverInt: VersionInt> {
    resolution: &'a ResolutionType<SemverInt>,
    buf: &'a [u8],
}

impl<'a, SemverInt: VersionInt> fmt::Display for DebugFormatter<'a, SemverInt> {
    fn fmt(&self, writer: &mut fmt::Formatter<'_>) -> fmt::Result {
        writer.write_str("Resolution{ .")?;
        writer.write_str(self.resolution.tag.name().unwrap_or("invalid"))?;
        writer.write_str(" = ")?;
        match self.resolution.kind() {
            Kind::Npm(npm) => npm.version.fmt(self.buf).fmt(writer)?,
            Kind::LocalTarball(tarball) => {
                write!(writer, "{}", BStr::new(tarball.slice(self.buf)))?
            }
            Kind::Folder(folder) => write!(writer, "{}", BStr::new(folder.slice(self.buf)))?,
            Kind::RemoteTarball(tarball) => {
                write!(writer, "{}", BStr::new(tarball.slice(self.buf)))?
            }
            Kind::Git(git) => git.format_as("git+", self.buf, writer)?,
            Kind::Github(github) => github.format_as("github:", self.buf, writer)?,
            Kind::Workspace(workspace) => {
                write!(writer, "workspace:{}", BStr::new(workspace.slice(self.buf)))?
            }
            Kind::Symlink(symlink) => {
                write!(writer, "link:{}", BStr::new(symlink.slice(self.buf)))?
            }
            Kind::SingleFileModule(module) => {
                write!(writer, "module:{}", BStr::new(module.slice(self.buf)))?
            }
            _ => writer.write_str("{}")?,
        }
        writer.write_str(" }")
    }
}

/// Re-export of the lower-tier `#[repr(C)]` union — `bun_install_types` owns the
/// data definition so the resolver-side `hooks::Resolution` and the install-side
/// [`ResolutionType`] share the SAME nominal `value` type. Sharing the nominal
/// type (rather than a layout-identical local duplicate) lets
/// `auto_installer::resolution_from_hooks` copy `value` by plain assignment
/// instead of `transmute`. Constructors that need the install-side
/// zero-padded-init contract live below as free fns ([`value_zero`] /
/// [`value_init`]) since inherent impls on a foreign type are forbidden.
pub type Value<SemverInt> = bun_install_types::resolver_hooks::ResolutionValue<SemverInt>;

#[inline]
fn value_zero<SemverInt: VersionInt>() -> Value<SemverInt> {
    // SAFETY: all-zero is a valid Value — every variant is POD with a valid
    // all-zero representation (Semver String, Repository, VersionedURLType are
    // all #[repr(C)] with no NonNull/NonZero fields).
    unsafe { bun_core::ffi::zeroed_unchecked() }
}

/// To avoid undefined memory between union values, we must zero initialize the union first.
fn value_init<SemverInt: VersionInt>(field: TaggedValue<SemverInt>) -> Value<SemverInt> {
    let mut value = value_zero::<SemverInt>();
    match field {
        TaggedValue::Uninitialized => value.uninitialized = (),
        TaggedValue::Root => value.root = (),
        TaggedValue::Npm(v) => value.npm = v,
        TaggedValue::Folder(v) => value.folder = v,
        TaggedValue::LocalTarball(v) => value.local_tarball = v,
        TaggedValue::Github(v) => value.github = v,
        TaggedValue::Git(v) => value.git = v,
        TaggedValue::Symlink(v) => value.symlink = v,
        TaggedValue::Workspace(v) => value.workspace = v,
        TaggedValue::RemoteTarball(v) => value.remote_tarball = v,
        TaggedValue::SingleFileModule(v) => value.single_file_module = v,
    }
    value
}

// Tag is non-exhaustive — values outside the named set are valid (lockfile
// bytes may carry unknown tags, and every match has a fallback arm).
// A `#[repr(u8)] enum` would be UB for such values, so Tag is a transparent
// u8 newtype with associated consts. Const patterns (structural `PartialEq`) keep
// `match tag { Tag::Npm => ... }` working, and the `_` arms in callers stay live.
#[repr(transparent)]
#[derive(Clone, Copy, PartialEq, Eq, Debug, core::marker::ConstParamTy)]
pub struct Tag(pub u8);

#[allow(non_upper_case_globals)]
impl Tag {
    pub(crate) const Uninitialized: Tag = Tag(0);
    pub const Root: Tag = Tag(1);
    pub const Npm: Tag = Tag(2);
    pub const Folder: Tag = Tag(4);

    pub(crate) const LocalTarball: Tag = Tag(8);

    pub(crate) const Github: Tag = Tag(16);

    pub(crate) const Git: Tag = Tag(32);

    pub const Symlink: Tag = Tag(64);

    pub const Workspace: Tag = Tag(72);

    pub(crate) const RemoteTarball: Tag = Tag(80);

    // This is a placeholder for now.
    // But the intent is to eventually support URL imports at the package manager level.
    //
    // There are many ways to do it, but perhaps one way to be maximally compatible is just removing the protocol part of the URL.
    //
    // For example, bun would transform this input:
    //
    //   import _ from "https://github.com/lodash/lodash/lodash.min.js";
    //
    // Into:
    //
    //   import _ from "github.com/lodash/lodash/lodash.min.js";
    //
    // github.com would become a package, with it's own package.json
    // This is similar to how Go does it, except it wouldn't clone the whole repo.
    // There are more efficient ways to do this, e.g. generate a .bun file just for all URL imports.
    // There are questions of determinism, but perhaps that's what Integrity would do.
    pub(crate) const SingleFileModule: Tag = Tag(100);
}

impl Tag {
    pub(crate) fn is_git(self) -> bool {
        self == Tag::Git || self == Tag::Github
    }

    /// The root, a workspace, or a `file:` folder package: a package.json on
    /// disk rather than content fetched from a registry, git host, or tarball.
    /// These get `local_package_features`.
    pub(crate) fn is_local_package(self) -> bool {
        self == Tag::Root || self == Tag::Workspace || self == Tag::Folder
    }

    /// The path or URL can serve different bytes tomorrow, so it's cached under the integrity that
    /// bun.lock records.
    pub(crate) fn is_tarball(self) -> bool {
        self == Tag::LocalTarball || self == Tag::RemoteTarball
    }

    /// `Uninitialized` only exists before a package is appended, and nothing produces
    /// `SingleFileModule`.
    pub(crate) fn belongs_in_lockfile(self) -> bool {
        matches!(
            self,
            Tag::Root
                | Tag::Npm
                | Tag::Folder
                | Tag::LocalTarball
                | Tag::Github
                | Tag::Git
                | Tag::Symlink
                | Tag::Workspace
                | Tag::RemoteTarball
        )
    }

    pub(crate) fn can_enqueue_install_task(self) -> bool {
        self == Tag::Npm
            || self == Tag::LocalTarball
            || self == Tag::RemoteTarball
            || self == Tag::Git
            || self == Tag::Github
    }

    /// Returns the snake_case tag name, or `None` for an unnamed
    /// (non-exhaustive) value.
    pub(crate) fn name(self) -> Option<&'static str> {
        Some(match self {
            Tag::Uninitialized => "uninitialized",
            Tag::Root => "root",
            Tag::Npm => "npm",
            Tag::Folder => "folder",
            Tag::LocalTarball => "local_tarball",
            Tag::Github => "github",
            Tag::Git => "git",
            Tag::Symlink => "symlink",
            Tag::Workspace => "workspace",
            Tag::RemoteTarball => "remote_tarball",
            Tag::SingleFileModule => "single_file_module",
            _ => return None,
        })
    }
}

#[derive(thiserror::Error, Debug, strum::IntoStaticStr)]
pub enum FromTextLockfileError {
    #[error("out of memory")]
    OutOfMemory,
    #[error("unexpected resolution")]
    UnexpectedResolution,
}

bun_core::oom_from_alloc!(FromTextLockfileError);

#[derive(thiserror::Error, Debug, strum::IntoStaticStr)]
pub enum FromPnpmLockfileError {
    #[error("out of memory")]
    OutOfMemory,
    #[error("invalid pnpm lockfile")]
    InvalidPnpmLockfile,
}

bun_core::oom_from_alloc!(FromPnpmLockfileError);
