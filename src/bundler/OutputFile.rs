use crate::options::Loader;
// `bake::Side` / `jsc.api.BuildArtifact.OutputKind` are TYPE_ONLY move-ins;
// the `options` module already defines them locally.
use crate::Error;
use crate::options::{OutputKind, Side};
use bun_sys::Fd;
use std::borrow::Cow;

pub struct OutputFile {
    pub loader: Loader,
    pub input_loader: Loader,
    pub src_path: Cow<'static, [u8]>,
    pub value: Value,
    pub size: usize,
    pub size_without_sourcemap: usize,
    pub hash: bun_core::fmt::ContentHash,
    pub is_executable: bool,
    pub source_map_index: u32,
    pub bytecode_index: u32,
    pub module_info_index: u32,
    pub output_kind: OutputKind,
    /// Relative
    pub dest_path: Box<[u8]>,
    pub side: Option<Side>,
    /// This is only set for the JS bundle, and not files associated with an
    /// entrypoint like sourcemaps and bytecode
    pub entry_point_index: Option<u32>,
    pub referenced_css_chunks: Box<[Index]>,
    pub source_index: IndexOptional,
    pub bake_extra: BakeExtra,
    /// Position of this chunk in the order the runtime is expected to load it
    /// (see `chunk_load_order`); `u32::MAX` for anything that is not a chunk.
    pub load_order: u32,
    /// The chunk is in the entry point's static import closure, i.e. it loads
    /// before the first `import()`.
    pub loads_at_startup: bool,
    /// This chunk's module index in the `OutputKind::PrelinkedModuleGraph` blob (see
    /// `prelinked_module_graph::build`); `u32::MAX` when it is not an ES module of that graph.
    pub prelinked_module_index: u32,
    /// Of a `Bytecode` or `BuiltinBytecode` file of a link with an order file, which has no bytes of its own: where its
    /// cache entry starts in the `BytecodePayload`.
    pub bytecode_entry_offset: u32,
    /// Of the JavaScript of an entry point, with `is_library`.
    pub exports: BundleExports,
}

#[derive(Default)]
pub struct BundleExports {
    pub names: Vec<Box<[u8]>>,
    /// It has a `module.exports` that the entry point assigns: as its own, or as its default export.
    pub is_commonjs: bool,
    /// An `export *` adds names when it runs.
    pub has_more_names: bool,
}

impl OutputFile {
    // Not a `const` because `Box` isn't const-constructible.
    pub fn zero_value() -> OutputFile {
        OutputFile {
            loader: Loader::File,
            input_loader: Loader::Js,
            src_path: Cow::default(),
            value: Value::Noop,
            size: 0,
            size_without_sourcemap: 0,
            hash: bun_core::fmt::ContentHash::short(0),
            is_executable: false,
            source_map_index: u32::MAX,
            bytecode_index: u32::MAX,
            module_info_index: u32::MAX,
            output_kind: OutputKind::Chunk,
            dest_path: Box::default(),
            side: None,
            entry_point_index: None,
            referenced_css_chunks: Box::default(),
            source_index: IndexOptional::NONE,
            bake_extra: BakeExtra::default(),
            load_order: u32::MAX,
            loads_at_startup: false,
            prelinked_module_index: u32::MAX,
            bytecode_entry_offset: 0,
            exports: BundleExports::default(),
        }
    }
}

/// The umask decides the permissions of a new file.
fn create(dir: Fd, path: &[u8], is_executable: bool) -> bun_sys::Maybe<bun_sys::File> {
    use bun_sys::O;
    let flags = O::WRONLY | O::CREAT | O::TRUNC | O::CLOEXEC;
    let mode = if is_executable { 0o777 } else { 0o666 };
    bun_sys::File::openat(dir, path, flags, mode)
}

pub(crate) fn write(dir: Fd, path: &[u8], bytes: &[u8], is_executable: bool) -> bun_sys::Maybe<()> {
    create(dir, path, is_executable)?.write_all(bytes)
}

/// Joins one block at a time, so that the whole file is never in memory.
pub(crate) fn write_pieces(
    dir: Fd,
    path: &[u8],
    pieces: &bun_core::string_joiner::StringJoiner,
) -> bun_sys::Maybe<bun_sys::File> {
    const BLOCK_SIZE: usize = 512 << 10;
    let file = create(dir, path, false)?;
    let mut block = Vec::with_capacity(pieces.len.min(BLOCK_SIZE));
    for mut piece in pieces.node_slices() {
        while let Some(end_of_block) = piece.split_off(..BLOCK_SIZE - block.len()) {
            block.extend_from_slice(end_of_block);
            file.write_all(&block)?;
            block.clear();
        }
        block.extend_from_slice(piece);
    }
    file.write_all(&block)?;
    Ok(file)
}

#[derive(Default, Clone, Copy)]
pub struct BakeExtra {
    pub route: BakeRouteKind,
    pub bake_is_runtime: bool,
}

#[derive(Default, Clone, Copy, PartialEq, Eq)]
pub enum BakeRouteKind {
    #[default]
    NotRoute,
    Route,
    /// Route with no transitive `"use client"` boundary.
    FullyStaticRoute,
}

impl BakeRouteKind {
    #[inline]
    pub fn is_fully_static(self) -> bool {
        matches!(self, Self::FullyStaticRoute)
    }
}

pub type Index = bun_core::GenericIndex<u32, OutputFile>;
pub type IndexOptional = bun_core::GenericIndexOptional<u32, OutputFile>;

#[derive(Clone)]
pub struct FileOperation {
    // Owned copy so the field has a single, obvious lifetime.
    pub pathname: Box<[u8]>,
}

#[derive(Clone)]
pub enum Value {
    Copy(FileOperation),
    Noop,
    Buffer { bytes: Box<[u8]> },
    Saved(SavedFile),
}

impl Value {
    pub fn as_slice(&self) -> &[u8] {
        match self {
            Value::Buffer { bytes } => bytes,
            _ => b"",
        }
    }
}

#[derive(Default, Clone, Copy)]
pub struct SavedFile {}

pub enum OptionsData {
    Buffer {
        // arena dropped — global mimalloc.
        data: Box<[u8]>,
    },
    Saved(usize),
}

pub struct Options {
    pub(crate) loader: Loader,
    pub(crate) input_loader: Loader,
    pub(crate) hash: Option<bun_core::fmt::ContentHash>,
    pub(crate) source_map_index: Option<u32>,
    pub(crate) bytecode_index: Option<u32>,
    pub(crate) module_info_index: Option<u32>,
    pub(crate) output_path: Box<[u8]>,
    pub(crate) source_index: IndexOptional,
    pub(crate) size: Option<usize>,
    pub(crate) input_path: Box<[u8]>,
    pub(crate) display_size: u32,
    pub(crate) output_kind: OutputKind,
    pub(crate) is_executable: bool,
    pub(crate) data: OptionsData,
    pub(crate) side: Option<Side>,
    pub(crate) entry_point_index: Option<u32>,
    pub(crate) referenced_css_chunks: Box<[Index]>,
    pub(crate) bake_extra: BakeExtra,
}

impl OutputFile {
    pub(crate) fn init(options: Options) -> OutputFile {
        let size = options.size.unwrap_or(match &options.data {
            OptionsData::Buffer { data } => data.len(),
            OptionsData::Saved(_) => 0,
        });
        OutputFile {
            loader: options.loader,
            input_loader: options.input_loader,
            src_path: Cow::Owned(options.input_path.into_vec()),
            dest_path: options.output_path,
            source_index: options.source_index,
            size,
            size_without_sourcemap: options.display_size as usize,
            hash: options.hash.unwrap_or(bun_core::fmt::ContentHash::short(0)),
            output_kind: options.output_kind,
            bytecode_index: options.bytecode_index.unwrap_or(u32::MAX),
            module_info_index: options.module_info_index.unwrap_or(u32::MAX),
            source_map_index: options.source_map_index.unwrap_or(u32::MAX),
            is_executable: options.is_executable,
            value: match options.data {
                OptionsData::Buffer { data } => Value::Buffer { bytes: data },
                OptionsData::Saved(_) => Value::Saved(SavedFile::default()),
            },
            side: options.side,
            entry_point_index: options.entry_point_index,
            referenced_css_chunks: options.referenced_css_chunks,
            bake_extra: options.bake_extra,
            load_order: u32::MAX,
            loads_at_startup: false,
            prelinked_module_index: u32::MAX,
            bytecode_entry_offset: 0,
            exports: BundleExports::default(),
        }
    }

    /// What refers to an asset or describes it.
    pub(crate) fn clone_without_contents(&self) -> OutputFile {
        OutputFile {
            src_path: self.src_path.clone(),
            dest_path: self.dest_path.clone(),
            value: Value::Noop,
            referenced_css_chunks: Box::default(),
            exports: BundleExports::default(),
            ..*self
        }
    }

    /// `dest_path` is relative to `root_dir`.
    pub fn write_to_disk(&self, root_dir: Fd) -> Result<(), Error> {
        match &self.value {
            Value::Noop => {}
            Value::Saved(_) => {
                // already written to disk
            }
            Value::Buffer { bytes } => {
                let parent = bun_paths::dirname_or_root(&self.dest_path);
                if !parent.is_empty() && parent != b"." {
                    bun_sys::Dir::borrow(&root_dir).make_path(parent)?;
                }

                write(root_dir, &self.dest_path, bytes, self.is_executable)?;
            }
            Value::Copy(value) => {
                self.copy_to(&value.pathname, root_dir)?;
            }
        }
        Ok(())
    }

    pub(crate) fn copy_to(&self, rel_path: &[u8], dir: Fd) -> Result<(), Error> {
        let fd_out = bun_sys::openat(
            dir,
            &bun_paths::Path::from(rel_path),
            bun_sys::O::WRONLY | bun_sys::O::CREAT | bun_sys::O::TRUNC,
            0o666,
        )?;
        let fd_in = bun_sys::openat(
            Fd::cwd(),
            &bun_paths::Path::from(&self.src_path),
            bun_sys::O::RDONLY,
            0,
        )?;

        #[cfg(windows)]
        {
            let _ = (fd_out, fd_in);
            // use paths instead of bun.getFdPathW()
            panic!("TODO windows");
        }
        #[cfg(not(windows))]
        {
            bun_sys::copy_file(fd_in, fd_out)?;
            Ok(())
        }
    }
}

// `to_js` / `to_blob` are extension-trait methods that
// live in `bun_bundler_jsc`; the base type carries no jsc reference.
