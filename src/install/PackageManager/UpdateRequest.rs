use crate::lockfile::package::PackageColumns as _;

use bun_ast::Log;
use bun_core::fmt::PushFmt as _;
use bun_core::strings;
use bun_core::{Global, Output};
use bun_js_parser as js_ast;
use bun_semver::{SlicedString, String as SemverString, string::Builder as StringBuilder};

use super::NpmAliasMap;
use bun_install::dependency::{self, DependencyExt as _};
use bun_install::{Dependency, Lockfile, PackageID, PackageManager, PackageNameHash};
// `lockfile.packages.items_name()` is provided by an extension trait on
// `MultiArrayList<Package>`.
pub struct UpdateRequest {
    // CLI positionals are
    // process-lifetime, hence `&'static`.
    pub name: &'static [u8],
    pub(crate) name_hash: PackageNameHash,
    pub version: dependency::Version,
    pub(crate) source: VersionSource<'static>,
    pub failed: bool,
    /// A pattern such as `my-*` matched this name. It asks for the dependencies with that name. A
    /// name that the user typed also asks for the ones that install its package by another name.
    pub(crate) is_from_pattern: bool,
    /// This must be cloned to handle when the AST store resets.
    /// ARENA-owned (AST `Expr.Data` store);
    /// only valid while the store that allocated it is alive.
    pub(crate) e_string: Option<bun_ast::StoreRef<js_ast::E::String>>,
}

/// Where `UpdateRequest::version` comes from.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum VersionSource<'a> {
    /// Parsed from this CLI positional.
    Cli(&'a [u8]),
    /// Copied from a lockfile row, which resolves to this package.
    Lockfile(Option<PackageID>),
}

impl Default for UpdateRequest {
    fn default() -> Self {
        Self {
            name: b"",
            name_hash: 0,
            version: dependency::Version::default(),
            source: VersionSource::Cli(b""),
            failed: false,
            is_from_pattern: false,
            e_string: None,
        }
    }
}

pub(crate) type Array = Vec<UpdateRequest>;

/// name_hash -> first position in PackageManager::update_requests; rebuilt by set_update_requests, read once per lockfile row during resolution.
#[derive(Default)]
pub struct UpdateRequestIndex(
    bun_collections::HashMap<
        PackageNameHash,
        u32,
        bun_collections::IdentityContext<PackageNameHash>,
    >,
);

/// Leaks `b`.
pub(crate) fn anchor_cli_bytes(b: Box<[u8]>) -> &'static [u8] {
    bun_core::asan::ignore_object(b.as_ptr().cast());
    Box::leak(b)
}

impl UpdateRequest {
    /// `lockfile` is the receiver of the last `Lockfile::bind_update_requests`, if there was one.
    pub(crate) fn version_buf<'a>(&self, lockfile: &'a Lockfile) -> &'a [u8] {
        self.version_buf_or(&lockfile.buffers.string_bytes)
    }

    fn version_buf_or<'a>(&self, string_buf: &'a [u8]) -> &'a [u8] {
        match self.source {
            VersionSource::Cli(input) => input,
            VersionSource::Lockfile(_) => string_buf,
        }
    }

    pub(crate) fn package_id(&self) -> Option<PackageID> {
        match self.source {
            VersionSource::Cli(_) => None,
            VersionSource::Lockfile(package_id) => package_id,
        }
    }

    pub(crate) fn literal<'a>(&'a self, lockfile: &'a Lockfile) -> &'a [u8] {
        self.version.literal.slice(self.version_buf(lockfile))
    }

    #[inline]
    pub(crate) fn is_aliased(&self) -> bool {
        !self.name.is_empty()
    }

    #[inline]
    pub(crate) fn matches(&self, dependency: &Dependency, string_buf: &[u8]) -> bool {
        if self.name.is_empty() {
            self.name_hash
                == StringBuilder::string_hash(dependency.version.literal.slice(string_buf))
        } else {
            self.name_hash == dependency.name_hash && self.name == dependency.name.slice(string_buf)
        }
    }

    /// For a request without a name, `matches` only compares the hash of what it asks for. This also
    /// compares the text, for a caller that replaces the dependency it finds.
    pub(crate) fn matches_exactly(&self, dependency: &Dependency, string_buf: &[u8]) -> bool {
        self.matches(dependency, string_buf)
            && (!self.name.is_empty()
                || (self.version.literal).slice(self.version_buf_or(string_buf))
                    == dependency.version.literal.slice(string_buf))
    }

    pub(crate) fn get_name<'a>(&'a self, lockfile: &'a Lockfile) -> &'a [u8] {
        if self.is_aliased() {
            self.name
        } else {
            self.literal(lockfile)
        }
    }

    /// `self.package_id()` must be less than `lockfile.packages.len`.
    pub(crate) fn get_name_in_lockfile<'a>(&self, lockfile: &'a Lockfile) -> Option<&'a [u8]> {
        Some(lockfile.str(&lockfile.packages.items_name()[self.package_id()?]))
    }

    /// It is incorrect to call this function before `bind_update_requests` because
    /// resolved_name should be populated if possible.
    pub(crate) fn get_resolved_name<'a>(&'a self, lockfile: &'a Lockfile) -> &'a [u8] {
        if self.is_aliased() {
            self.name
        } else if let Some(name) = self.get_name_in_lockfile(lockfile) {
            name
        } else {
            self.literal(lockfile)
        }
    }

    /// The request for the dependencies named `name`, which a pattern matched.
    pub(crate) fn from_pattern(name: &'static [u8]) -> UpdateRequest {
        let name_hash = StringBuilder::string_hash(name);
        let no_version = &name[name.len()..];
        let version = Dependency::parse_with_optional_tag(
            SemverString::init(name, name),
            name_hash,
            no_version,
            None,
            &SlicedString::init(name, no_version),
            None,
            None,
        );
        UpdateRequest {
            name,
            name_hash,
            version: version.unwrap_or_default(),
            source: VersionSource::Cli(name),
            is_from_pattern: true,
            ..UpdateRequest::default()
        }
    }

    pub(crate) fn parse(
        aliases: &mut NpmAliasMap,
        log: &Log,
        positionals: &[&[u8]],
        update_requests: &mut Array,
        subcommand: Subcommand,
    ) {
        // first one is always either:
        // add
        // remove
        'outer: for positional in positionals {
            let (request, _) = Self::parse_positional(Some(aliases), log, positional, subcommand);
            for prev in update_requests.iter() {
                if prev.name_hash == request.name_hash && prev.name == request.name {
                    continue 'outer;
                }
            }
            update_requests.push(request);
        }
    }

    /// Also returns the buffer that the strings of `version` point into.
    pub fn parse_positional(
        mut aliases: Option<&mut NpmAliasMap>,
        log: &Log,
        positional: &[u8],
        subcommand: Subcommand,
    ) -> (UpdateRequest, &'static [u8]) {
        let mut input: Vec<u8> = strings::trim(positional, b" \n\r\t").to_vec();
        if cfg!(windows) || !input.starts_with(b"/") {
            input = strings::replace_owned(&input, b"\\\\", b"/");
        }
        bun_paths::to_portable_in_place(&mut input);
        match subcommand {
            Subcommand::Link | Subcommand::Unlink => {
                if !input.starts_with(b"link:") {
                    let mut buf = Vec::with_capacity(input.len() * 2 + 6);
                    buf.push_fmt(format_args!("{0}@link:{0}", bstr::BStr::new(&input)));
                    input = buf;
                }
            }
            _ => {}
        }

        let input: &'static [u8] = anchor_cli_bytes(input.into_boxed_slice());

        let mut value: &'static [u8] = input;
        let mut alias: Option<&'static [u8]> = None;
        if !Dependency::is_tarball(input) && strings::is_npm_package_name(input) {
            alias = Some(input);
            value = &input[input.len()..];
        } else if input.len() > 1 {
            if let Some(at) = strings::index_of_char(&input[1..], b'@') {
                let name = &input[0..at as usize + 1];
                if strings::is_npm_package_name(name) {
                    alias = Some(name);
                    value = &input[at as usize + 2..];
                }
            }
        }

        let placeholder = SemverString::from(b"@@@");
        let Some(mut version) = Dependency::parse_with_optional_tag(
            if let Some(name) = alias {
                SemverString::init(input, name)
            } else {
                placeholder
            },
            alias.map(StringBuilder::string_hash),
            value,
            None,
            &SlicedString::init(input, value),
            Some(log),
            aliases.as_deref_mut(),
        )
        .filter(|_| dependency::nameless_npm_alias(value).is_none()) else {
            exit_with_unrecognised_format(positional);
        };
        // scp-style `user@host:path/repo`, where `user` was split off as the alias
        if alias.is_some_and(|alias| !strings::contains_char(alias, b'/'))
            && version.tag() == dependency::version::Tag::Git
        {
            if let Some(ver) = Dependency::parse_with_optional_tag(
                placeholder,
                None,
                input,
                None,
                &SlicedString::init(input, input),
                Some(log),
                aliases,
            )
            .filter(|ver| {
                matches!(
                    ver.tag(),
                    dependency::version::Tag::Git | dependency::version::Tag::Github
                )
            }) {
                alias = None;
                version = ver;
            }
        }
        if match &version.value {
            dependency::Value::DistTag(dist_tag) => dist_tag.name.eql(placeholder, input, input),
            dependency::Value::Npm(npm) => npm.name.eql(placeholder, input, input),
            _ => false,
        } {
            exit_with_unrecognised_format(positional);
        }

        let mut request = UpdateRequest {
            version,
            source: VersionSource::Cli(input),
            ..UpdateRequest::default()
        };
        if let Some(name) = alias {
            request.name = anchor_cli_bytes(name.to_vec().into_boxed_slice());
            request.name_hash = StringBuilder::string_hash(name);
        } else {
            request.name_hash = StringBuilder::string_hash(request.version.literal.slice(input));
        }
        (request, input)
    }
}

#[cold]
fn exit_with_unrecognised_format(positional: &[u8]) -> ! {
    let positional = bun_core::fmt::for_terminal(bstr::BStr::new(positional));
    Output::err_generic(
        "unrecognised dependency format: {}",
        format_args!("{}", positional),
    );
    Global::crash();
}

impl PackageManager {
    pub(crate) fn set_update_requests(&mut self, updates: Vec<UpdateRequest>) {
        let mut index = UpdateRequestIndex::default();
        for (i, r) in updates.iter().enumerate().rev() {
            index.0.insert(r.name_hash, i as u32);
        }
        self.update_request_index = index;
        self.update_requests = updates.into_boxed_slice();
    }

    pub(crate) fn index_of_update_request(
        &self,
        name_hash: PackageNameHash,
        name: &[u8],
    ) -> Option<usize> {
        let first = *self.update_request_index.0.get(&name_hash)? as usize;
        let same_name = |r: &UpdateRequest| r.name.is_empty() || r.name == name;
        if same_name(&self.update_requests[first]) {
            return Some(first);
        }
        self.update_requests[first + 1..]
            .iter()
            .position(|r| r.name_hash == name_hash && same_name(r))
            .map(|offset| first + 1 + offset)
    }

    /// The request that reaches a dependency by the package it installs, whose own name differs.
    pub(crate) fn index_of_package_update_request(
        &self,
        package_name_hash: PackageNameHash,
        package_name: &[u8],
    ) -> Option<usize> {
        self.index_of_update_request(package_name_hash, package_name)
            .filter(|&index| !self.update_requests[index].is_from_pattern)
    }

    #[inline]
    pub(crate) fn is_update_request(&self, name_hash: PackageNameHash, name: &[u8]) -> bool {
        self.index_of_update_request(name_hash, name).is_some()
    }

    /// Named on the command line, or a direct dependency of the global package.json just installed.
    pub(crate) fn links_bins_globally(&self, package_id: PackageID, installed: bool) -> bool {
        self.options.global
            && (self
                .update_requests
                .iter()
                .any(|request| request.package_id() == Some(package_id))
                || (installed
                    && self
                        .lockfile
                        .packages
                        .items_resolutions()
                        .first()
                        .is_some_and(|root| {
                            package_id.is_in(root.get(self.lockfile.buffers.resolutions.as_slice()))
                        })))
    }
}

pub use super::Subcommand;
pub use bun_install::package_manager::Options;
pub use bun_install::package_manager::command_line_arguments as CommandLineArguments;
