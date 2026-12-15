use core::mem::size_of;

use super::bun_lockb::StreamType;
use super::{
    DependencyIDList, DependencyList, ExternalStringBuffer, Lockfile, ResolutionList, Stream,
    StringBuffer, Tree, tree,
};
use crate::package_manager_real::package_manager_options::Options as PackageManagerOptions;
use crate::{
    Aligner, DependencyID, PackageID, dependency, invalid_dependency_id, invalid_package_id,
};
use bun_collections::{IdSlice, IdVec};
use bun_io::Write as _;

#[derive(Default)]
pub struct Buffers {
    pub(crate) trees: tree::List,
    pub hoisted_dependencies: DependencyIDList,
    /// This is the underlying buffer used for the `resolutions` external slices inside of `Package`
    /// Should be the same length as `dependencies`
    pub resolutions: ResolutionList,
    /// This is the underlying buffer used for the `dependencies` external slices inside of `Package`
    pub dependencies: DependencyList,
    /// This is the underlying buffer used for any `Semver.ExternalString` instance in the lockfile
    pub extern_strings: ExternalStringBuffer,
    /// This is where all non-inlinable `Semver.String`s are stored.
    pub string_bytes: StringBuffer,
}

impl Buffers {
    pub(crate) fn preallocate(&mut self, that: &Buffers) {
        macro_rules! reserve {
            ($($field:ident),*) => {
                $(self.$field.reserve(that.$field.len().saturating_sub(self.$field.len()));)*
            };
        }
        reserve!(
            trees,
            resolutions,
            dependencies,
            extern_strings,
            string_bytes
        );
    }
}

// ──────────────────────────────────────────────────────────────────────────
// `sizes` — serialized field-order table
//
// Array payloads are written in field declaration order, each aligned to
// `ALIGN_TYPE_0` (pointer alignment, NOT the element alignment).
// ──────────────────────────────────────────────────────────────────────────
mod sizes {
    use super::*;

    /// Alignment used by `Aligner::write` for every array payload.
    ///
    /// This is the alignment of a slice descriptor (a `(*T, usize)` fat
    /// pointer) — i.e. pointer alignment, not element alignment. This 8-byte
    /// boundary is load-bearing for on-disk parity, and `read_array` rejects a payload off its element's alignment.
    pub(super) const ALIGN_TYPE_0: usize = align_of::<usize>();
    const _: () = assert!(ALIGN_TYPE_0 == align_of::<&[Tree]>());
}

pub(crate) fn read_array<T: bun_core::AnyBitPattern>(stream: &mut Stream) -> crate::Result<Vec<T>> {
    let start_pos = stream.read_int_le::<u64>()?;

    // 0xDEADBEEF: never written. Positions are absolute, follow a prefix and do not go backwards.
    if start_pos == 0xDEAD_BEEF
        || start_pos == 0
        || start_pos < (stream.pos as u64).saturating_sub(size_of::<u64>() as u64)
    {
        return Err(crate::Error::CorruptLockfile);
    }

    let end_pos = stream.read_int_le::<u64>()?;

    if end_pos == 0xDEAD_BEEF
        || end_pos == 0
        || start_pos > end_pos
        || end_pos > stream.buffer.len() as u64
    {
        return Err(crate::Error::CorruptLockfile);
    }

    let byte_len = end_pos - start_pos;

    stream.pos = end_pos as usize;

    if byte_len == 0 {
        // `write_array` doesn't pad before an empty array, so its start may be unaligned.
        return Ok(Vec::new());
    }

    // The copy below does not need it, but the writer aligns every payload.
    if start_pos % core::mem::align_of::<T>() as u64 != 0 {
        return Err(crate::Error::CorruptLockfile);
    }

    bun_core::vec_from_bytes(&stream.buffer[start_pos as usize..end_pos as usize])
        .ok_or(crate::Error::CorruptLockfile)
}

/// `NoUninit` is what keeps garbage out of the lockfile: see `padding_checker.rs`.
pub(crate) fn write_array<T: bun_core::NoUninit>(
    stream: &mut StreamType<'_>,
    array: &[T],
    prefix: &'static str,
) -> crate::Result<()> {
    write_array_bytes(stream, bun_core::slice_as_bytes(array), prefix)
}

fn write_array_bytes(
    stream: &mut StreamType<'_>,
    bytes: &[u8],
    prefix: &'static str,
) -> crate::Result<()> {
    let start_pos = stream.get_pos();
    stream.write_int_le::<u64>(0xDEAD_BEEF)?;
    stream.write_int_le::<u64>(0xDEAD_BEEF)?;

    // The reader skips this prefix by absolute offset so it is semantically
    // inert, but we emit the exact historical bytes so that re-saving an
    // unchanged lockfile is a byte no-op. Call sites pass the verbatim
    // type-name string (including its sizeof/alignof suffix) as a literal.
    stream.write_all(prefix.as_bytes());

    let mut real_start_pos = stream.get_pos() as u64;
    if !bytes.is_empty() {
        let _ = Aligner::write_with_align(sizes::ALIGN_TYPE_0, &mut *stream, real_start_pos)?;
        real_start_pos = stream.get_pos() as u64;
        stream.write_all(bytes);
    }
    let positioned: [u64; 2] = [real_start_pos, stream.get_pos() as u64];
    let positioned_bytes = bun_core::bytes_of(&positioned);
    let mut written: usize = 0;
    while written < 16 {
        written += stream.pwrite(&positioned_bytes[written..], start_pos + written);
    }
    Ok(())
}

pub(crate) fn save(
    lockfile: &Lockfile,
    options: &PackageManagerOptions,
    stream: &mut StreamType<'_>,
) -> crate::Result<()> {
    let buffers = &lockfile.buffers;

    macro_rules! save_generic_field {
        ($field:ident, $name:literal, $elem:ty, $prefix:literal) => {{
            if options.log_level.is_verbose() {
                bun_core::pretty_errorln!("Saving {} {}", buffers.$field.len(), $name);
            }
            // We duplicate it here so that alignment bytes are zeroed out
            let mut clone: Vec<$elem> = Vec::with_capacity(buffers.$field.len());
            clone.extend_from_slice(buffers.$field.as_slice());
            write_array(stream, clone.as_slice(), $prefix)?;
        }};
    }

    // -- trees --
    {
        if options.log_level.is_verbose() {
            bun_core::pretty_errorln!("Saving {} {}", buffers.trees.len(), "trees");
        }
        // Write the explicit `Tree.External` form so the on-disk layout is
        // independent of `repr(Rust)` field order: 20 bytes/tree, fields in
        // the `[id|dep_id|parent|off|len]` order that `load` decodes via
        // `Tree.toTree`.
        let mut clone: Vec<tree::External> = Vec::with_capacity(buffers.trees.len());
        for &item in buffers.trees.as_slice() {
            clone.push(Tree::to_external(item));
        }
        write_array(
            stream,
            clone.as_slice(),
            // Verbatim historical type-name string. It reports `4 alignof` even
            // though we serialize `tree::External` (`[u8;20]`, align 1). The
            // reader ignores this string; only the exact bytes matter.
            "\n<install.lockfile.Tree> 20 sizeof, 4 alignof\n",
        )?;
    }

    // -- hoisted_dependencies --
    save_generic_field!(
        hoisted_dependencies,
        "hoisted_dependencies",
        DependencyID,
        "\n<u32> 4 sizeof, 4 alignof\n"
    );

    // -- resolutions --
    save_generic_field!(
        resolutions,
        "resolutions",
        PackageID,
        "\n<u32> 4 sizeof, 4 alignof\n"
    );

    // -- dependencies --
    {
        if options.log_level.is_verbose() {
            bun_core::pretty_errorln!("Saving {} {}", buffers.dependencies.len(), "dependencies");
        }

        // Dependencies have to be converted to .toExternal first
        // We store pointers in Version.Value, so we can't just write it directly
        let remaining = buffers.dependencies.as_slice();

        #[cfg(all(windows, debug_assertions))]
        {
            for dep in remaining {
                let path = match &dep.version.value {
                    dependency::Value::Folder(path)
                    | dependency::Value::Workspace(path)
                    | dependency::Value::Symlink(path)
                    | dependency::Value::Tarball(dependency::TarballInfo {
                        uri: dependency::URI::Local(path),
                        ..
                    }) => path,
                    _ => continue,
                };
                let path = lockfile.str(path);
                if bun_core::strings::contains_char(path, b'\\') {
                    panic!("windows separator in a path: {}", bstr::BStr::new(path));
                }
            }
        }

        // It would be faster to buffer these instead of one big allocation
        let mut to_clone: Vec<dependency::External> = Vec::with_capacity(remaining.len());
        for dep in remaining {
            to_clone.push(dependency::to_external(dep));
        }

        write_array(
            stream,
            to_clone.as_slice(),
            "\n<[26]u8> 26 sizeof, 1 alignof\n",
        )?;
    }

    // -- extern_strings --
    save_generic_field!(
        extern_strings,
        "extern_strings",
        bun_semver::ExternalString,
        "\n<semver.ExternalString.ExternalString> 16 sizeof, 8 alignof\n"
    );

    // -- string_bytes --
    save_generic_field!(
        string_bytes,
        "string_bytes",
        u8,
        "\n<u8> 1 sizeof, 1 alignof\n"
    );

    Ok(())
}

impl Buffers {
    pub(crate) fn legacy_package_to_dependency_id(
        &self,
        package_id: PackageID,
    ) -> crate::Result<DependencyID> {
        match package_id {
            PackageID::ROOT => Ok(tree::ROOT_DEP_ID),
            id if id == invalid_package_id => Ok(invalid_dependency_id),
            _ => (self.resolutions)
                .find_id(|&pkg_id| pkg_id == package_id)
                .ok_or(crate::Error::LockfileIsMissingResolutionData),
        }
    }
}

pub(crate) fn load(
    stream: &mut Stream,
    log: &bun_ast::Log,
    options: Option<&PackageManagerOptions>,
    packages_len: usize,
) -> crate::Result<Buffers> {
    let mut this = Buffers::default();
    let external_dependency_list_: Vec<dependency::External>;

    macro_rules! load_generic_field {
        ($field:ident, $name:literal, $elem:ty) => {{
            this.$field = read_array::<$elem>(stream)?.into();
            if let Some(options) = options {
                if options.log_level.is_verbose() {
                    bun_core::pretty_errorln!("Loaded {} {}", this.$field.len(), $name);
                }
            }
        }};
    }

    // -- trees --
    {
        let tree_list: Vec<tree::External> = read_array(stream)?;
        this.trees = tree::List::with_capacity(tree_list.len());
        for from in &tree_list {
            this.trees.push(Tree::to_tree(*from));
        }
        debug_assert_eq!(tree_list.len(), this.trees.len());
    }

    // -- hoisted_dependencies --
    load_generic_field!(hoisted_dependencies, "hoisted_dependencies", DependencyID);

    // -- resolutions --
    load_generic_field!(resolutions, "resolutions", PackageID);

    // -- dependencies --
    {
        external_dependency_list_ = read_array::<dependency::External>(stream)?;
        if let Some(options) = options {
            if options.log_level.is_verbose() {
                bun_core::pretty_errorln!(
                    "Loaded {} {}",
                    external_dependency_list_.len(),
                    "dependencies"
                );
            }
        }
    }

    // -- extern_strings --
    load_generic_field!(extern_strings, "extern_strings", bun_semver::ExternalString);

    // -- string_bytes --
    load_generic_field!(string_bytes, "string_bytes", u8);

    let external_dependency_list = external_dependency_list_.as_slice();
    // Dependencies are serialized separately.
    // This is unfortunate. However, not using pointers for Semver Range's make the code a lot more complex.
    this.dependencies = DependencyList::with_capacity(external_dependency_list.len());
    let string_buf = this.string_bytes.as_slice();
    let mut extern_context = dependency::Context {
        log,
        buffer: string_buf,
    };
    for ext in external_dependency_list {
        this.dependencies
            .push(dependency::to_dependency(*ext, &mut extern_context));
    }
    debug_assert!(external_dependency_list.len() == this.dependencies.len());

    // Legacy tree structure stores package IDs instead of dependency IDs
    if !this.trees.is_empty() && this.trees[tree::Id::ROOT].dependency_id != tree::ROOT_DEP_ID {
        // Each mention of a package is the next dependency that resolves to it.
        let mut first: IdVec<PackageID, DependencyID> =
            IdVec::from_elem(invalid_dependency_id, packages_len);
        let mut next: IdVec<DependencyID, DependencyID> =
            IdVec::from_elem(invalid_dependency_id, this.resolutions.len());
        for (dependency_id, &package_id) in this.resolutions.iter_enumerated().rev() {
            if let Some(head) = first.get_mut(package_id) {
                next[dependency_id] = *head;
                *head = dependency_id;
            }
        }
        let take = |heads: &mut IdSlice<PackageID, DependencyID>,
                    id: &mut DependencyID|
         -> crate::Result<()> {
            let package_id = PackageID::new(id.get());
            if package_id == PackageID::ROOT {
                *id = tree::ROOT_DEP_ID;
            } else if package_id != invalid_package_id {
                let head = (heads.get_mut(package_id))
                    .filter(|head| **head != invalid_dependency_id)
                    .ok_or(crate::Error::LockfileIsMissingResolutionData)?;
                *id = *head;
                *head = next[*id];
            }
            Ok(())
        };
        let mut heads = first.clone();
        for tree in &mut this.trees {
            take(&mut heads, &mut tree.dependency_id)?;
        }
        for id in &mut this.hoisted_dependencies {
            take(&mut first, id)?;
        }

        // Those writers (before v0.5.7) also left unused slots in the list and gave the root no id.
        let mut kept: u32 = 0;
        let new_ids: IdVec<tree::Id, tree::Id> = (this.trees.iter())
            .map(|tree| {
                let id = tree::Id::new(kept);
                kept += u32::from(tree.id != tree::INVALID_ID);
                id
            })
            .collect();
        (this.trees.as_mut_vec()).retain(|tree| tree.id != tree::INVALID_ID);
        for tree in &mut this.trees {
            for id in [&mut tree.id, &mut tree.parent] {
                if *id != tree::INVALID_ID {
                    *id = *(new_ids.get(*id)).ok_or(crate::Error::InvalidLockfile)?;
                }
            }
        }
        if let Some(root) = this.trees.first_mut() {
            root.dependency_id = tree::ROOT_DEP_ID;
        }
    }

    Ok(this)
}
