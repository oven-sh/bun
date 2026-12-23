use core::cell::{RefCell, RefMut};
use core::cmp::Ordering;

use crate::DependencyID;
use crate::Error;
use crate::package_manager::workspace_package_json_cache::{
    GetJSONOptions, GetResult, WorkspacePackageJSONCache,
};
use crate::package_manager_real::NpmAliasMap;
use crate::{OptionalPackageID, PackageID};
use bun_collections::{ArrayHashMap, IdVec, index_sort};
use bun_install::PackageNameHash;
use bun_install::dependency::{
    self, Behavior, Dependency, DependencyExt as _, NpmAliasRegistry, Tag as VersionTag,
    VersionExt as _,
};
use bun_output::{declare_scope, scoped_log};
use bun_semver::String as SemverString;
use bun_semver::Version as SemverVersion;
use bun_semver::string::Builder as SemverBuilder;

use super::override_selector::{
    PackageSelector, Selector, SelectorError, parse_package_segment, parse_selector,
};
use super::package::PackageColumns as _;
use super::package::workspace_map::{WorkspaceMap, package_json_dir};
use super::package::{DependencyGroup, value_loc_of};
use super::{CatalogMap, Lockfile, StringBuilder};
use crate::bun_json::Expr;

declare_scope!(OverrideMap, visible);

/// A rule that is not a plain name: scoped to a parent, to the range the dependent declares, or both.
pub struct ScopedOverride {
    pub(crate) parent: Option<Dependency>,
    pub(crate) target_range: dependency::Version,
    pub(crate) dep: Dependency,
}

#[derive(Clone, Copy)]
pub(crate) enum OverrideRule<'a> {
    Flat(&'a Dependency),
    Scoped(&'a ScopedOverride),
}

impl<'a> OverrideRule<'a> {
    /// The rule as stored: the name in its key and its value. `catalog:` is the entry of that name.
    #[inline]
    pub(crate) fn dep(self) -> &'a Dependency {
        match self {
            OverrideRule::Flat(dep) => dep,
            OverrideRule::Scoped(rule) => &rule.dep,
        }
    }

    #[inline]
    pub(crate) fn version(self) -> &'a dependency::Version {
        &self.dep().version
    }
}

impl ScopedOverride {
    #[inline]
    pub(crate) fn parent_has_range(&self) -> bool {
        self.parent
            .as_ref()
            .is_some_and(|parent| parent.version.tag() == VersionTag::Npm)
    }

    #[inline]
    pub(crate) fn has_target_range(&self) -> bool {
        self.target_range.tag() != VersionTag::Uninitialized
    }
}

/// How the range in a `name@<range>` key is compared with the range that a dependency declares.
#[derive(Clone, Copy)]
enum Selects {
    /// The key matches if the two ranges overlap. npm and pnpm do this.
    Overlapping,
    /// The key matches only if the two ranges are the same text. yarn does this.
    SameRange,
}

/// Returns true if a rule with the key `name@<range>` applies to a dependency declared as
/// `declared`.
fn range_selects(
    range: &dependency::Version,
    declared: &dependency::Version,
    selects: Selects,
    buf: &[u8],
) -> bool {
    match (&range.value, &declared.value) {
        (dependency::Value::Npm(range_npm), dependency::Value::Npm(declared_npm)) => {
            let is_same_text = dependency::without_npm_protocol(range.literal.slice(buf))
                == dependency::without_npm_protocol(declared.literal.slice(buf));
            // An alias key selects aliases of the same package. A plain key never selects an alias.
            range_npm.is_alias == declared_npm.is_alias
                && (!range_npm.is_alias || range_npm.name.eql(declared_npm.name, buf, buf))
                && match selects {
                    Selects::Overlapping => {
                        (range_npm.version).intersects(buf, &declared_npm.version, buf)
                    }
                    Selects::SameRange => is_same_text,
                }
        }
        (dependency::Value::Catalog(range), dependency::Value::Catalog(declared)) => {
            CatalogMap::same_name(range.slice(buf), declared.slice(buf))
        }
        _ => false,
    }
}

fn cmp_range_text(l: &ScopedOverride, r: &ScopedOverride, buf: &[u8]) -> Ordering {
    let by_parent = match (&l.parent, &r.parent) {
        (Some(a), Some(b)) if l.parent_has_range() && r.parent_has_range() => {
            a.version.literal.order(b.version.literal, buf, buf)
        }
        _ => Ordering::Equal,
    };
    by_parent.then_with(|| {
        l.target_range
            .literal
            .order(r.target_range.literal, buf, buf)
    })
}

/// The name of the package that declares a dependency, and its version if it has one.
pub(crate) type Owner = (PackageNameHash, Option<SemverVersion>);

/// Maps a dependency id to the package that owns it. Filled lazily and verified on use, because a
/// package's dependencies can move.
#[derive(Default)]
struct OwnerIndex {
    by_dep: IdVec<DependencyID, OptionalPackageID>,
    packages_indexed: PackageID,
}

impl OwnerIndex {
    fn record(&mut self, owner: PackageID, rows: super::DependencySlice, dependencies_len: usize) {
        let end = (rows.end() as usize).min(dependencies_len);
        let begin = (rows.begin() as usize).min(end);
        if end > self.by_dep.len() {
            self.by_dep.resize(end, OptionalPackageID::NONE);
        }
        self.by_dep.raw_mut()[begin..end].fill(owner.into());
    }
}

/// The `OwnerIndex` of the one thread that looks rules up. The install tasks reach the lockfile
/// through a raw pointer, so only a debug build keeps them from it.
struct OwnerIndexCell {
    index: RefCell<OwnerIndex>,
    thread: bun_core::ThreadLock,
}

impl Default for OwnerIndexCell {
    fn default() -> Self {
        Self {
            index: RefCell::default(),
            thread: bun_core::ThreadLock::init_unlocked(),
        }
    }
}

impl OwnerIndexCell {
    fn borrow_mut(&self) -> RefMut<'_, OwnerIndex> {
        self.thread.lock_or_assert();
        self.index.borrow_mut()
    }
}

#[derive(Default)]
pub struct OverrideMap {
    // `ArrayHashMap` defaults to identity hashing for integer keys.
    pub(crate) map: ArrayHashMap<PackageNameHash, Dependency>,
    pub(crate) scoped: Vec<ScopedOverride>,
    scoped_names: ArrayHashMap<PackageNameHash, ()>,
    owner_index: OwnerIndexCell,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Field {
    Overrides,
    Resolutions,
}

impl Field {
    /// Only one of the two fields is read: `"resolutions"` is ignored if `"overrides"` exists.
    pub(crate) fn of(root: &Expr) -> Option<(Field, bun_ast::expr::Query)> {
        [Field::Overrides, Field::Resolutions]
            .into_iter()
            .find_map(|field| Some((field, root.as_property(field.json_name().as_bytes())?)))
    }

    fn label(self) -> &'static str {
        match self {
            Field::Overrides => "override",
            Field::Resolutions => "resolution",
        }
    }

    pub(crate) fn json_name(self) -> &'static str {
        match self {
            Field::Overrides => "overrides",
            Field::Resolutions => "resolutions",
        }
    }

    fn missing_name_message(self) -> &'static str {
        match self {
            Field::Overrides => "Missing overridden package name",
            Field::Resolutions => "Missing resolution package name",
        }
    }
}

struct Ambiguous;

/// Scoped rules must not redirect every edge of the target name, so their `npm:` values are never registered as known aliases.
/// The dependencies that `clean_with_logger` copies are not registered again either: the project's
/// aliases were already registered when its package.json files were parsed.
pub(crate) struct NoAliases;

impl NpmAliasRegistry for NoAliases {
    #[inline]
    fn record_npm_alias(&mut self, _hash: PackageNameHash, _specifier: &[u8]) {}
}

#[inline]
fn is_comment_key(key: &[u8]) -> bool {
    key.starts_with(b"//")
}

struct ParseContext<'a, 'b> {
    field: Field,
    json_cache: &'a mut WorkspacePackageJSONCache,
    aliases: &'a mut NpmAliasMap,
    root_dependencies: &'a [Dependency],
    log: &'a bun_ast::Log,
    source: &'a bun_ast::Source<'a>,
    workspace_names: &'a WorkspaceMap,
    builder: &'a mut StringBuilder<'b>,
}

impl OverrideMap {
    /// Precedence: ranged parent > parent > none; within a tier a matching target range wins; ties go to the parent range text, then the target range text, that sorts first; then the flat map.
    pub(crate) fn get(
        &self,
        lockfile: &Lockfile,
        dependency_id: DependencyID,
        name_hash: PackageNameHash,
    ) -> Option<dependency::Version> {
        self.lookup(lockfile, dependency_id, name_hash)
            .map(|rule| rule.version().clone())
    }

    pub(crate) fn lookup(
        &self,
        lockfile: &Lockfile,
        dependency_id: DependencyID,
        name_hash: PackageNameHash,
    ) -> Option<OverrideRule<'_>> {
        let declared = &lockfile.buffers.dependencies[dependency_id].version;
        self.lookup_declared(lockfile, dependency_id, name_hash, declared)
    }

    /// Like `lookup`, but a `name@<range>` key only matches a dependency that declares exactly that
    /// range, as in yarn.
    pub(crate) fn lookup_as_yarn(
        &self,
        lockfile: &Lockfile,
        dependency_id: DependencyID,
        name_hash: PackageNameHash,
    ) -> Option<OverrideRule<'_>> {
        let declared = &lockfile.buffers.dependencies[dependency_id].version;
        self.lookup_selecting(
            lockfile,
            dependency_id,
            name_hash,
            declared,
            Selects::SameRange,
        )
    }

    /// `declared` is the version being resolved. `enqueue_pinned` resolves another one than the row's.
    pub(crate) fn lookup_declared(
        &self,
        lockfile: &Lockfile,
        dependency_id: DependencyID,
        name_hash: PackageNameHash,
        declared: &dependency::Version,
    ) -> Option<OverrideRule<'_>> {
        self.lookup_selecting(
            lockfile,
            dependency_id,
            name_hash,
            declared,
            Selects::Overlapping,
        )
    }

    /// Like `lookup`, for a dependency of a package that is not in the lockfile yet. `owner` is
    /// the name and the version of that package.
    pub(crate) fn lookup_for_owner(
        &self,
        buf: &[u8],
        owner: &Owner,
        dependency: &Dependency,
    ) -> Option<OverrideRule<'_>> {
        let (name_hash, declared) = (dependency.name_hash, &dependency.version);
        let owner = &mut || Some(*owner);
        self.lookup_with_owner(buf, owner, name_hash, declared, Selects::Overlapping)
    }

    fn lookup_selecting(
        &self,
        lockfile: &Lockfile,
        dependency_id: DependencyID,
        name_hash: PackageNameHash,
        declared: &dependency::Version,
        selects: Selects,
    ) -> Option<OverrideRule<'_>> {
        let buf = lockfile.buffers.string_bytes.as_slice();
        let owner = &mut || self.owner_of(lockfile, dependency_id);
        self.lookup_with_owner(buf, owner, name_hash, declared, selects)
    }

    /// `owner` returns the package that declares the dependency. It is only called for a rule
    /// that has a parent.
    fn lookup_with_owner(
        &self,
        buf: &[u8],
        owner: &mut dyn FnMut() -> Option<Owner>,
        name_hash: PackageNameHash,
        declared: &dependency::Version,
        selects: Selects,
    ) -> Option<OverrideRule<'_>> {
        scoped_log!(OverrideMap, "looking up override for {:x}", name_hash);
        if !self.scoped.is_empty() && self.scoped_names.contains(&name_hash) {
            if let Some(rule) = self.scoped_rule_for(buf, owner, name_hash, declared, selects) {
                return Some(OverrideRule::Scoped(rule));
            }
        }
        // Only a key that spells out the alias (`name@npm:other@^1`) overrides an `npm:` alias.
        self.get_flat(name_hash)
            .filter(|_| !declared.is_npm_alias())
    }

    #[inline]
    fn get_flat(&self, name_hash: PackageNameHash) -> Option<OverrideRule<'_>> {
        if self.map.count() == 0 {
            return None;
        }
        self.map.get(&name_hash).map(OverrideRule::Flat)
    }

    fn scoped_rule_for<'s>(
        &'s self,
        buf: &[u8],
        owner_of: &mut dyn FnMut() -> Option<Owner>,
        name_hash: PackageNameHash,
        declared: &dependency::Version,
        selects: Selects,
    ) -> Option<&'s ScopedOverride> {
        let mut owner: Option<Option<Owner>> = None;
        let mut best: Option<(&'s ScopedOverride, u8)> = None;

        for rule in &self.scoped {
            if rule.dep.name_hash != name_hash
                || (!rule.has_target_range() && declared.is_npm_alias())
            {
                continue;
            }
            let mut tier: u8 = 0;
            if let Some(parent) = &rule.parent {
                let Some((owner_name_hash, owner_version)) =
                    *owner.get_or_insert_with(&mut *owner_of)
                else {
                    continue;
                };
                if owner_name_hash != parent.name_hash {
                    continue;
                }
                if let dependency::Value::Npm(range) = &parent.version.value {
                    let Some(owner_version) = owner_version else {
                        continue;
                    };
                    if !range.version.satisfies(owner_version, buf, buf) {
                        continue;
                    }
                    tier = 4;
                } else {
                    tier = 2;
                }
            }
            if rule.has_target_range() {
                if best.is_some_and(|(_, best_tier)| best_tier > tier + 1) {
                    continue;
                }
                if !range_selects(&rule.target_range, declared, selects, buf) {
                    continue;
                }
                tier += 1;
            }
            let replace = match best {
                None => true,
                Some((best_rule, best_tier)) => {
                    tier > best_tier
                        || (tier == best_tier
                            && cmp_range_text(rule, best_rule, buf) == Ordering::Less)
                }
            };
            if replace {
                best = Some((rule, tier));
            }
        }

        best.map(|(rule, _)| rule)
    }

    fn owner_of(&self, lockfile: &Lockfile, dependency_id: DependencyID) -> Option<Owner> {
        let owner_id = self.owner_package_id(lockfile, dependency_id)?;
        Some((
            lockfile.packages.items_name_hash()[owner_id],
            lockfile.package_version(owner_id),
        ))
    }

    fn owner_package_id(
        &self,
        lockfile: &Lockfile,
        dependency_id: DependencyID,
    ) -> Option<PackageID> {
        let dep_slices = lockfile.packages.items_dependencies();
        let dependencies_len = lockfile.buffers.dependencies.len();
        let mut index = self.owner_index.borrow_mut();
        let index = &mut *index;
        if dep_slices.has(index.packages_indexed) {
            for (pkg_id, slice) in dep_slices.iter_enumerated_from(index.packages_indexed) {
                index.record(pkg_id, *slice, dependencies_len);
            }
            index.packages_indexed = dep_slices.next_id();
        }
        if let Some(owner) = (index.by_dep.get(dependency_id)).and_then(|owner| owner.get())
            && dep_slices[owner].contains(dependency_id)
        {
            return Some(owner);
        }
        let owner = dep_slices.find_id(|slice| slice.contains(dependency_id))?;
        index.record(owner, dep_slices[owner], dependencies_len);
        Some(owner)
    }

    /// Plain rules only: a scoped rule does not make every edge of this name root-authored (trust checks in PackageManagerEnqueue.rs / PackageInstaller.rs).
    pub(crate) fn contains_name(
        &self,
        name_hash: PackageNameHash,
        name: &[u8],
        buf: &[u8],
    ) -> bool {
        if self.map.count() == 0 {
            return false;
        }
        self.map
            .get(&name_hash)
            .is_some_and(|dep| dep.name.slice(buf) == name)
    }

    /// What every rule replaces a dependency with.
    pub(crate) fn values(&self) -> impl Iterator<Item = &Dependency> {
        (self.map.values().iter()).chain(self.scoped.iter().map(|rule| &rule.dep))
    }

    #[inline]
    pub(crate) fn is_empty(&self) -> bool {
        self.map.count() == 0 && self.scoped.is_empty()
    }

    #[inline]
    pub(crate) fn has_scoped(&self) -> bool {
        !self.scoped.is_empty()
    }

    #[inline]
    pub(crate) fn has_rule_for_name(&self, name_hash: PackageNameHash) -> bool {
        self.map.contains(&name_hash) || self.scoped_names.contains(&name_hash)
    }

    pub(crate) fn append_overridden_name_hashes(&self, out: &mut Vec<PackageNameHash>) {
        out.extend_from_slice(self.map.keys());
        out.extend_from_slice(self.scoped_names.keys());
    }

    pub(crate) fn append_catalog_valued_name_hashes(&self, out: &mut Vec<PackageNameHash>) {
        for (name_hash, dep) in self.map.iter() {
            if dep.version.tag() == VersionTag::Catalog {
                out.push(*name_hash);
            }
        }
        for rule in &self.scoped {
            if rule.dep.version.tag() == VersionTag::Catalog {
                out.push(rule.dep.name_hash);
            }
        }
    }

    /// Warns about each `catalog:` rule whose package is not in the catalog, because the
    /// dependencies that the rule applies to then have no version to resolve.
    pub(crate) fn warn_missing_catalog_entries(
        &self,
        catalogs: &CatalogMap,
        buf: &[u8],
        log: &bun_ast::Log,
        source: &bun_ast::Source,
        root: &Expr,
        has_workspaces: bool,
    ) {
        for dep in self.values() {
            let dependency::Value::Catalog(catalog) = dep.version.value else {
                continue;
            };
            if (catalogs.get_ref(buf, catalog, dep.name)).is_some() {
                continue;
            }
            let name = dep.name.slice(buf);
            log.add_range_warning_fmt(
                Some(source),
                source.range_of_string(rule_loc(root, name)),
                format_args!(
                    "{}@{} not in catalog{}",
                    bun_core::fmt::escape_control_chars(name),
                    bun_core::fmt::escape_control_chars(dep.version.literal.slice(buf)),
                    if has_workspaces {
                        ""
                    } else {
                        ": catalogs require a \"workspaces\" field in the root package.json"
                    },
                ),
            );
        }
    }

    pub(crate) fn changed(
        from: &mut OverrideMap,
        from_string_bytes: &[u8],
        to: &mut OverrideMap,
        to_string_bytes: &[u8],
    ) -> bool {
        if from.map.count() != to.map.count() || from.scoped.len() != to.scoped.len() {
            return true;
        }
        if from.is_empty() {
            return false;
        }

        from.sort(from_string_bytes);
        to.sort(to_string_bytes);

        let flat_changed =
            from.map
                .iter()
                .zip(to.map.iter())
                .any(|((from_k, from_dep), (to_k, to_dep))| {
                    from_k != to_k || !from_dep.eql(to_dep, from_string_bytes, to_string_bytes)
                });
        if flat_changed {
            return true;
        }

        from.scoped
            .iter()
            .zip(&to.scoped)
            .any(|(from_rule, to_rule)| {
                let parent_changed = match (&from_rule.parent, &to_rule.parent) {
                    (None, None) => false,
                    (Some(from_parent), Some(to_parent)) => {
                        !from_parent.eql(to_parent, from_string_bytes, to_string_bytes)
                    }
                    _ => true,
                };
                parent_changed
                    || !from_rule.target_range.eql(
                        &to_rule.target_range,
                        from_string_bytes,
                        to_string_bytes,
                    )
                    || !from_rule
                        .dep
                        .eql(&to_rule.dep, from_string_bytes, to_string_bytes)
            })
    }

    pub(crate) fn sort(&mut self, string_bytes: &[u8]) {
        self.map.sort(|_, deps: &[Dependency], l, r| {
            deps[l].name.order(deps[r].name, string_bytes, string_bytes) == Ordering::Less
        });
        index_sort::sort_slice_by(&mut self.scoped, |l, r| {
            l.parent
                .is_some()
                .cmp(&r.parent.is_some())
                .then_with(|| match (&l.parent, &r.parent) {
                    (Some(lp), Some(rp)) => lp
                        .name
                        .order(rp.name, string_bytes, string_bytes)
                        .then_with(|| {
                            lp.version
                                .literal
                                .order(rp.version.literal, string_bytes, string_bytes)
                        }),
                    _ => Ordering::Equal,
                })
                .then_with(|| l.dep.name.order(r.dep.name, string_bytes, string_bytes))
                .then_with(|| {
                    l.target_range
                        .literal
                        .order(r.target_range.literal, string_bytes, string_bytes)
                })
        });
    }

    pub(crate) fn clone(
        &self,
        aliases: &mut NpmAliasMap,
        old_string_bytes: &[u8],
        new_builder: &mut StringBuilder,
    ) -> Result<OverrideMap, Error> {
        let mut new = OverrideMap::default();
        new.map.ensure_total_capacity(self.map.count());

        for (k, v) in self.map.keys().iter().zip(self.map.values()) {
            new.map
                .put_assume_capacity(*k, v.clone_in(aliases, old_string_bytes, new_builder)?);
        }

        if !self.scoped.is_empty() {
            new.scoped = Vec::with_capacity(self.scoped.len());
            new.scoped_names
                .ensure_total_capacity(self.scoped_names.count());
            for rule in &self.scoped {
                let parent = match &rule.parent {
                    None => None,
                    Some(parent) => {
                        Some(parent.clone_in(&mut NoAliases, old_string_bytes, new_builder)?)
                    }
                };
                let dep = rule
                    .dep
                    .clone_in(&mut NoAliases, old_string_bytes, new_builder)?;
                let target_range = if rule.has_target_range() {
                    clone_range(&dep, &rule.target_range, old_string_bytes, new_builder)
                } else {
                    dependency::Version::default()
                };
                new.push_scoped(
                    ScopedOverride {
                        parent,
                        target_range,
                        dep,
                    },
                    new_builder.string_bytes.as_slice(),
                );
            }
        }

        Ok(new)
    }

    /// Replaces the rule with the same (parent, parent range, target, target range); `buf` is the buffer `rule` was appended into.
    pub(crate) fn push_scoped(&mut self, rule: ScopedOverride, buf: &[u8]) {
        if self.scoped_names.insert(rule.dep.name_hash, ()).is_some() {
            if let Some(existing) = self.scoped.iter_mut().find(|existing| {
                existing.dep.name_hash == rule.dep.name_hash
                    && match (&existing.parent, &rule.parent) {
                        (None, None) => true,
                        (Some(a), Some(b)) => {
                            a.name_hash == b.name_hash
                                && a.version.literal.eql(b.version.literal, buf, buf)
                        }
                        _ => false,
                    }
                    && existing
                        .target_range
                        .literal
                        .eql(rule.target_range.literal, buf, buf)
            }) {
                *existing = rule;
                return;
            }
        }
        self.scoped.push(rule);
    }

    /// Row constructor for bun.lock / pnpm-lock.yaml; `false` when `value`, the parent range or the target range does not parse.
    #[must_use]
    pub(crate) fn put_lockfile_rule(
        &mut self,
        parent: Option<PackageSelector<'_>>,
        target: PackageSelector<'_>,
        value: &[u8],
        buf: &mut bun_semver::string::Buf<'_>,
        log: &bun_ast::Log,
    ) -> bool {
        let name_hash = SemverBuilder::string_hash(target.name);
        let name = buf.append_with_hash(target.name, name_hash);
        let Some(target_range) = lockfile_range(
            name,
            name_hash,
            target.range,
            SelectorRole::Target,
            buf,
            log,
        ) else {
            return false;
        };

        let parent = match parent {
            None => None,
            Some(selector) => {
                let parent_name_hash = SemverBuilder::string_hash(selector.name);
                let parent_name = buf.append_with_hash(selector.name, parent_name_hash);
                let Some(version) = lockfile_range(
                    parent_name,
                    parent_name_hash,
                    selector.range,
                    SelectorRole::Parent,
                    buf,
                    log,
                ) else {
                    return false;
                };
                Some(Dependency {
                    name: parent_name,
                    name_hash: parent_name_hash,
                    version,
                    behavior: Behavior::default(),
                })
            }
        };

        let is_flat = parent.is_none() && target_range.tag() == VersionTag::Uninitialized;
        let value = buf.append(value);
        let sliced = value.sliced(buf.bytes.as_slice());
        let Some(version) = dependency::parse(name, name_hash, sliced.slice, &sliced, log, None)
        else {
            return false;
        };
        let dep = Dependency {
            name,
            name_hash,
            version,
            behavior: Behavior::default(),
        };

        if is_flat {
            self.map.put(name_hash, dep);
        } else {
            self.push_scoped(
                ScopedOverride {
                    parent,
                    target_range,
                    dep,
                },
                buf.bytes.as_slice(),
            );
        }
        true
    }

    // the rest of this struct is expression parsing code:

    pub(crate) fn parse_append(
        &mut self,
        json_cache: &mut WorkspacePackageJSONCache,
        aliases: &mut NpmAliasMap,
        root_dependencies: &[Dependency],
        log: &bun_ast::Log,
        json_source: &bun_ast::Source,
        workspace_names: &WorkspaceMap,
        expr: Expr,
        builder: &mut StringBuilder,
    ) -> Result<(), Error> {
        debug_assert!(self.map.count() == 0 && self.scoped.is_empty()); // only call parse once
        let Some((field, rules)) = Field::of(&expr) else {
            return Ok(());
        };
        let mut ctx = ParseContext {
            field,
            json_cache,
            aliases,
            root_dependencies,
            log,
            source: json_source,
            workspace_names,
            builder,
        };
        match field {
            Field::Overrides => self.parse_from_overrides(&mut ctx, rules.expr)?,
            Field::Resolutions => self.parse_from_resolutions(&mut ctx, rules.expr)?,
        }
        scoped_log!(
            OverrideMap,
            "parsed {} overrides, {} scoped",
            self.map.count(),
            self.scoped.len()
        );
        Ok(())
    }

    /// https://docs.npmjs.com/cli/v9/configuring-npm/package-json#overrides
    fn parse_from_overrides(
        &mut self,
        ctx: &mut ParseContext<'_, '_>,
        expr: Expr,
    ) -> Result<(), Error> {
        if !expr.is_object() {
            return Err(not_an_object(ctx, expr.loc));
        }

        self.map.ensure_unused_capacity(expr.property_count());

        expr.try_for_each_property(|k, key_loc, value_expr| {
            if k.is_empty() {
                ctx.log.add_warning_fmt(
                    Some(ctx.source),
                    key_loc,
                    format_args!("{}", ctx.field.missing_name_message()),
                );
                return Ok(());
            }

            if is_comment_key(k) {
                return Ok(());
            }
            let value_loc =
                crate::bun_json::value_loc_of_property(&ctx.source.contents, key_loc, &value_expr);
            if let Some(value) = value_expr.as_utf8_string_literal() {
                self.parse_string_rule(ctx, k, key_loc, value, value_loc);
                return Ok(());
            }
            if !value_expr.is_object() {
                ctx.log.add_warning_fmt(
                    Some(ctx.source),
                    value_loc,
                    format_args!(
                        "Invalid override value for \"{}\"",
                        bun_core::fmt::escape_control_chars(k)
                    ),
                );
                return Ok(());
            }

            let parent_selector = match parse_package_segment(k) {
                Ok(parent) => parent,
                Err(err) => {
                    warn_selector_error(ctx, k, key_loc, err);
                    return Ok(());
                }
            };
            let Some(parent) = parse_parent(ctx, key_loc, &parent_selector) else {
                return Ok(());
            };

            value_expr.try_for_each_property(|child_key, child_key_loc, child_value_expr| {
                if is_comment_key(child_key) {
                    return Ok(());
                }
                let child_value_loc = crate::bun_json::value_loc_of_property(
                    &ctx.source.contents,
                    child_key_loc,
                    &child_value_expr,
                );
                if child_value_expr.is_object() {
                    warn_selector_error(ctx, child_key, child_key_loc, SelectorError::TooDeep);
                    return Ok(());
                }
                let Some(child_value) = child_value_expr.as_utf8_string_literal() else {
                    ctx.log.add_warning_fmt(
                        Some(ctx.source),
                        child_value_loc,
                        format_args!(
                            "Invalid override value for \"{}\"",
                            bun_core::fmt::escape_control_chars(child_key)
                        ),
                    );
                    return Ok(());
                };

                if child_key == b"." {
                    self.put_rule(
                        ctx,
                        None,
                        &parent_selector,
                        key_loc,
                        child_value,
                        child_value_loc,
                    );
                    return Ok(());
                }

                let target = match parse_selector(child_key) {
                    Ok(Selector {
                        parent: None,
                        target,
                    }) => target,
                    Ok(Selector {
                        parent: Some(_), ..
                    }) => {
                        warn_selector_error(ctx, child_key, child_key_loc, SelectorError::TooDeep);
                        return Ok(());
                    }
                    Err(err) => {
                        warn_selector_error(ctx, child_key, child_key_loc, err);
                        return Ok(());
                    }
                };
                self.put_rule(
                    ctx,
                    Some(&parent),
                    &target,
                    child_key_loc,
                    child_value,
                    child_value_loc,
                );
                Ok(())
            })
        })
    }

    /// yarn classic: https://classic.yarnpkg.com/lang/en/docs/selective-version-resolutions/
    /// yarn berry: https://yarnpkg.com/configuration/manifest#resolutions
    fn parse_from_resolutions(
        &mut self,
        ctx: &mut ParseContext<'_, '_>,
        expr: Expr,
    ) -> Result<(), Error> {
        if !expr.is_object() {
            return Err(not_an_object(ctx, expr.loc));
        }
        self.map.ensure_unused_capacity(expr.property_count());
        expr.try_for_each_property(|k, key_loc, value_expr| {
            if k.is_empty() {
                ctx.log.add_warning_fmt(
                    Some(ctx.source),
                    key_loc,
                    format_args!("{}", ctx.field.missing_name_message()),
                );
                return Ok(());
            }
            if is_comment_key(k) {
                return Ok(());
            }
            let value_loc =
                crate::bun_json::value_loc_of_property(&ctx.source.contents, key_loc, &value_expr);
            let Some(value) = value_expr.as_utf8_string_literal() else {
                ctx.log.add_warning_fmt(
                    Some(ctx.source),
                    value_loc,
                    format_args!(
                        "Invalid resolution value for \"{}\"",
                        bun_core::fmt::escape_control_chars(k)
                    ),
                );
                return Ok(());
            };
            self.parse_string_rule(ctx, k, key_loc, value, value_loc);
            Ok(())
        })
    }

    fn parse_string_rule(
        &mut self,
        ctx: &mut ParseContext<'_, '_>,
        key: &[u8],
        key_loc: bun_ast::Loc,
        value: &[u8],
        value_loc: bun_ast::Loc,
    ) {
        let Selector { parent, target } = match parse_selector(key) {
            Ok(selector) => selector,
            Err(err) => {
                warn_selector_error(ctx, key, key_loc, err);
                return;
            }
        };
        let parent = match parent {
            None => None,
            Some(selector) => match parse_parent(ctx, key_loc, &selector) {
                Some(parent) => Some(parent),
                None => return,
            },
        };
        self.put_rule(ctx, parent.as_ref(), &target, key_loc, value, value_loc)
    }

    fn put_rule(
        &mut self,
        ctx: &mut ParseContext<'_, '_>,
        parent: Option<&Dependency>,
        target: &PackageSelector<'_>,
        key_loc: bun_ast::Loc,
        value: &[u8],
        value_loc: bun_ast::Loc,
    ) {
        if value.starts_with(b"patch:") {
            // TODO(dylan-conway): apply .patch files to packages
            ctx.log.add_warning_fmt(
                Some(ctx.source),
                key_loc,
                format_args!(
                    "Bun currently does not support patched package \"{}\"",
                    ctx.field.json_name()
                ),
            );
            return;
        }

        let name_hash = SemverBuilder::string_hash(target.name);
        let is_flat = parent.is_none() && target.range.is_empty();
        let Some(dep) =
            parse_override_value(ctx, value_loc, target.name, name_hash, value, is_flat)
        else {
            return;
        };
        let Some(target_range) = parse_range(
            ctx,
            key_loc,
            dep.name,
            dep.name_hash,
            target.range,
            SelectorRole::Target,
        ) else {
            return;
        };
        if is_flat {
            self.map.put_assume_capacity(dep.name_hash, dep);
        } else {
            self.push_scoped(
                ScopedOverride {
                    parent: parent.cloned(),
                    target_range,
                    dep,
                },
                ctx.builder.string_bytes.as_slice(),
            );
        }
    }
}

/// The location of the top-level rule for `name` in the root package.json. If there is none, the
/// location of the `"overrides"` or `"resolutions"` field.
fn rule_loc(root: &Expr, name: &[u8]) -> bun_ast::Loc {
    Field::of(root).map_or(bun_ast::Loc::EMPTY, |(_, rules)| {
        (rules.expr.as_property(name)).map_or(rules.loc, |rule| rule.loc)
    })
}

/// The two halves of `parent>target`.
#[derive(Clone, Copy, PartialEq, Eq)]
enum SelectorRole {
    /// Selected by its installed version.
    Parent,
    /// Selected by how it is declared.
    Target,
}

fn is_selector_range(version: &dependency::Version, role: SelectorRole) -> bool {
    match &version.value {
        dependency::Value::Npm(npm) => role == SelectorRole::Target || !npm.is_alias,
        dependency::Value::Catalog(_) => role == SelectorRole::Target,
        _ => false,
    }
}

fn lockfile_range(
    name: SemverString,
    name_hash: PackageNameHash,
    range: &[u8],
    role: SelectorRole,
    buf: &mut bun_semver::string::Buf<'_>,
    log: &bun_ast::Log,
) -> Option<dependency::Version> {
    if range.is_empty() {
        return Some(dependency::Version::default());
    }
    let range = buf.append(range);
    let sliced = range.sliced(buf.bytes.as_slice());
    match dependency::parse(name, name_hash, sliced.slice, &sliced, log, None) {
        Some(version) if is_selector_range(&version, role) => Some(version),
        _ => None,
    }
}

/// Re-parses like `Dependency::clone_in` so a prerelease comparator does not keep pointing into the old buffer.
fn clone_range(
    dep: &Dependency,
    range: &dependency::Version,
    old_string_bytes: &[u8],
    new_builder: &mut StringBuilder,
) -> dependency::Version {
    let literal = new_builder.append::<SemverString>(range.literal.slice(old_string_bytes));
    let sliced = literal.sliced(new_builder.string_bytes.as_slice());
    dependency::parse_with_tag(
        dep.name,
        Some(dep.name_hash),
        sliced.slice,
        range.tag(),
        &sliced,
        None,
        None,
    )
    .unwrap_or_default()
}

/// Installing with no rule applied would hide the typo.
#[cold]
fn not_an_object(ctx: &mut ParseContext<'_, '_>, loc: bun_ast::Loc) -> Error {
    let name = ctx.field.json_name();
    ctx.log.add_error_fmt(
        ctx.source,
        value_loc_of(ctx.source, loc),
        format_args!(
            "\"{name}\" expects a map of package names to versions, e.g.\n  \"{name}\": {{\n    \"react\": \"18.2.0\"\n  }}"
        ),
    );
    Error::InvalidPackageJSON
}

fn warn_selector_error(
    ctx: &mut ParseContext<'_, '_>,
    key: &[u8],
    key_loc: bun_ast::Loc,
    err: SelectorError,
) {
    let source = Some(ctx.source);
    match err {
        SelectorError::EmptyName => ctx.log.add_warning_fmt(
            source,
            key_loc,
            format_args!("{}", ctx.field.missing_name_message()),
        ),
        SelectorError::InvalidName => ctx.log.add_warning_fmt(
            source,
            key_loc,
            format_args!(
                "invalid package name \"{}\"",
                bun_core::fmt::escape_control_chars(key)
            ),
        ),
        SelectorError::TooDeep => ctx.log.add_warning_fmt(
            source,
            key_loc,
            format_args!(
                "Bun currently only supports one level of nested \"{}\"",
                ctx.field.json_name()
            ),
        ),
        SelectorError::EmptyRange => ctx.log.add_warning_fmt(
            source,
            key_loc,
            format_args!(
                "Missing version range after \"{}\"",
                bun_core::fmt::escape_control_chars(key)
            ),
        ),
    }
}

fn parse_parent(
    ctx: &mut ParseContext<'_, '_>,
    key_loc: bun_ast::Loc,
    selector: &PackageSelector<'_>,
) -> Option<Dependency> {
    let name_hash = SemverBuilder::string_hash(selector.name);
    let name = ctx.builder.append::<SemverString>(selector.name);
    let version = parse_range(
        ctx,
        key_loc,
        name,
        name_hash,
        selector.range,
        SelectorRole::Parent,
    )?;
    Some(Dependency {
        name,
        name_hash,
        version,
        behavior: Behavior::default(),
    })
}

fn parse_range(
    ctx: &mut ParseContext<'_, '_>,
    key_loc: bun_ast::Loc,
    name: SemverString,
    name_hash: PackageNameHash,
    range: &[u8],
    role: SelectorRole,
) -> Option<dependency::Version> {
    if range.is_empty() {
        return Some(dependency::Version::default());
    }
    let appended = ctx.builder.append::<SemverString>(range);
    let sliced = appended.sliced(ctx.builder.string_bytes.as_slice());
    match dependency::parse(name, name_hash, sliced.slice, &sliced, ctx.log, None) {
        Some(version) if is_selector_range(&version, role) => Some(version),
        _ => {
            ctx.log.add_warning_fmt(
                Some(ctx.source),
                key_loc,
                format_args!(
                    "Invalid version range \"{}\" for \"{}\"",
                    bun_core::fmt::escape_control_chars(range),
                    bun_core::fmt::escape_control_chars(
                        name.slice(ctx.builder.string_bytes.as_slice())
                    )
                ),
            );
            None
        }
    }
}

/// The rule is always stored under `key`; a `$ref` value only supplies the version spec (npm/pnpm semantics).
fn parse_override_value(
    ctx: &mut ParseContext<'_, '_>,
    loc: bun_ast::Loc,
    key: &[u8],
    name_hash: PackageNameHash,
    value: &[u8],
    register_aliases: bool,
) -> Option<Dependency> {
    let field = ctx.field.label();
    if value.is_empty() {
        ctx.log.add_warning_fmt(
            Some(ctx.source),
            loc,
            format_args!("Missing {} value", field),
        );
        return None;
    }
    if value == b"-" {
        ctx.log.add_warning_fmt(
            Some(ctx.source),
            loc,
            format_args!(
                "Removing \"{}\" with \"-\" is not supported",
                bun_core::fmt::escape_control_chars(key)
            ),
        );
        return None;
    }

    let name = ctx.builder.append::<SemverString>(key);

    // https://docs.npmjs.com/cli/v9/configuring-npm/package-json#overrides
    let literal: SemverString = if let [b'$', ref_name @ ..] = value {
        let ref_name_str = SemverString::init(ref_name, ref_name);
        // The spec the root declares for `ref_name`, as written: a range `Package::parse` linked
        // to a workspace is still that range here (and in bun.lock), and the root's `workspaces`
        // entries are not declarations.
        let root_ref = ctx
            .root_dependencies
            .iter()
            .find(|dep| {
                !dep.behavior.is_workspace()
                    && dep
                        .name
                        .eql(ref_name_str, ctx.builder.string_bytes.as_slice(), ref_name)
            })
            .map(|dep| dep.version.literal);

        match root_ref {
            Some(root_ref) => root_ref,
            None => match workspace_ref_literal(
                ctx.json_cache,
                ctx.log,
                ctx.source,
                ctx.workspace_names,
                ref_name,
            ) {
                Ok(Some(literal)) => ctx.builder.append::<SemverString>(&literal),
                Ok(None) => {
                    ctx.log.add_warning_fmt(
                        Some(ctx.source),
                        loc,
                        format_args!(
                            "Could not resolve \"{}\": \"{}\" is not in dependencies",
                            bun_core::fmt::escape_control_chars(value),
                            bun_core::fmt::escape_control_chars(ref_name),
                        ),
                    );
                    return None;
                }
                Err(Ambiguous) => {
                    ctx.log.add_warning_fmt(
                        Some(ctx.source),
                        loc,
                        format_args!(
                            "Could not resolve \"{}\": workspaces declare different versions of \"{}\"",
                            bun_core::fmt::escape_control_chars(value),
                            bun_core::fmt::escape_control_chars(ref_name),
                        ),
                    );
                    return None;
                }
            },
        }
    } else {
        ctx.builder.append::<SemverString>(value)
    };

    let sliced = literal.sliced(ctx.builder.string_bytes.as_slice());
    let alias_registry = register_aliases.then_some(&mut *ctx.aliases);
    let Some(version) = Dependency::parse(
        name,
        name_hash,
        sliced.slice,
        &sliced,
        ctx.log,
        alias_registry,
    ) else {
        ctx.log.add_warning_fmt(
            Some(ctx.source),
            loc,
            format_args!(
                "Invalid {} value \"{}\"",
                field,
                bun_core::fmt::escape_control_chars(value)
            ),
        );
        return None;
    };

    Some(Dependency {
        name,
        name_hash,
        version,
        behavior: Behavior::default(),
    })
}

/// First string-valued entry for `name` across the four dependency sections of a package.json object.
fn declared_dependency(root: &Expr, name: &[u8]) -> Option<Expr> {
    DependencyGroup::FOUR.iter().find_map(|group| {
        root.get(group.prop())
            .and_then(|deps| deps.get(name))
            .filter(|value| value.as_utf8_string_literal().is_some())
    })
}

fn workspace_ref_literal(
    json_cache: &mut WorkspacePackageJSONCache,
    log: &bun_ast::Log,
    source: &bun_ast::Source,
    workspace_names: &WorkspaceMap,
    ref_name: &[u8],
) -> Result<Option<Vec<u8>>, Ambiguous> {
    if workspace_names.count() == 0 {
        return Ok(None);
    }
    let root_dir: &[u8] = package_json_dir(source);
    let mut found: Option<Vec<u8>> = None;
    for relative_dir in workspace_names.keys() {
        let GetResult::Entry(entry) = json_cache.get_with_path(
            log,
            &bun_paths::Path::resolve(&[root_dir, relative_dir, b"package.json"]),
            GetJSONOptions {
                init_reset_store: false,
                guess_indentation: true,
                ..Default::default()
            },
        ) else {
            continue;
        };
        let Some(declared) = declared_dependency(&entry.root, ref_name) else {
            continue;
        };
        let Some(literal) = declared.as_utf8_string_literal() else {
            continue;
        };
        match found.as_deref() {
            None => found = Some(literal.to_vec()),
            Some(first) if first == literal => {}
            Some(_) => return Err(Ambiguous),
        }
    }
    Ok(found)
}
