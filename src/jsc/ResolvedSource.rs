use bun_bundler::analyze_transpiled_module::ModuleInfoDeserialized;

use bun_core::String as BunString;

use crate::JSValue;
// The tag type lives in `crate::resolved_source_tag` so it can be kept in lock-step with
// the C `uint32_t tag` field in src/jsc/bindings/headers-handwritten.h; the builtin-module
// half of the table is code-generated (see `generated_resolved_source_tag.rs`).
pub use crate::resolved_source_tag::ResolvedSourceTag as Tag;

/// C++ `ResolvedSource` (headers-handwritten.h). Every string field is owned
/// by whichever frame holds the struct: dropped here on the Rust side, or by
/// `~ErrorableResolvedSource` once written into a C++ out-param. Consumers
/// (`Zig::SourceProvider::create`) take the fields they keep by transfer.
#[repr(C)]
#[derive(Default)]
pub struct ResolvedSource {
    pub source_code: BunString,
    pub source_url: BunString,

    pub is_commonjs_module: bool,
    /// The module has a module source object that the host makes (see `Bun::moduleLoaderModuleSource`).
    pub has_module_source: bool,
    /// What `SavedSourceMap::put_mappings` did for the module's own source map. `IsolatedModuleCache` gives the module to a later file only while the switch asks the same.
    pub own_source_map: OwnSourceMapBinding,
    /// `bun build --compile`: `StringImpl::hash()` of `source_code`, computed at build time (0 = not known).
    pub source_code_hash: u32,

    /// When .tag is .common_js_custom_extension, this is special-cased to hold
    /// the JSFunction extension. It is kept alive by
    /// - This structure is stored on the stack
    /// - There is a JSC::Strong reference to it
    pub cjs_custom_extension_index: JSValue,

    pub jsvalue_for_export: JSValue,

    pub tag: Tag,

    pub already_bundled: bool,
    /// An ES module of the executable's pre-resolved module graph: it carries no `module_info`; the loader builds its
    /// record from the graph.
    pub is_prelinked_module: bool,
    /// `source_code` also depends on macro results or `import.meta.glob` matches, so `IsolatedModuleCache` skips it.
    pub depends_on_more_than_source: bool,
    /// `JSC::SourceProvenance::Static`: `source_code` comes from where the program is stored or from Bun itself, not from
    /// a JavaScript value. `--disallow-code-generation-from-strings=strict` runs nothing else.
    pub is_static: bool,

    pub bytecode_cache: Bytecode,
    /// `Zig::SourceProvider` takes it (nulling the field).
    pub module_info: Option<Box<ModuleInfoDeserialized>>,
    /// The file path whose `file://` URL is this module's source origin (what `import()` resolves against and what a
    /// bytecode cache is validated against). Empty: derived from `source_url` (a builtin gets a `builtin://` origin).
    pub origin_path: BunString,
}

/// Whether a module has a `sourceMappingURL` comment that can name a source map of its own, and whether the source maps switch asked for that map when the module was transpiled. `BunOwnSourceMapBinding` in headers-handwritten.h mirrors it.
#[repr(u8)]
#[derive(Clone, Copy, Default, PartialEq, Eq)]
pub enum OwnSourceMapBinding {
    /// The module has no such comment.
    #[default]
    None = 0,
    /// The switch did not ask for the map.
    NotKept = 1,
    /// The source map table has the URL of the comment.
    Kept = 2,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum ModuleSystem {
    Esm,
    CommonJs,
}

impl From<ModuleSystem> for bun_options_types::Format {
    fn from(system: ModuleSystem) -> Self {
        match system {
            ModuleSystem::Esm => Self::Esm,
            ModuleSystem::CommonJs => Self::Cjs,
        }
    }
}

/// The AST fields a `ResolvedSource` needs, copied out before the printer consumes the AST.
#[derive(Clone, Copy)]
pub struct PrintedAst {
    pub system: ModuleSystem,
    depends_on_more_than_source: bool,
    own_source_map: OwnSourceMapBinding,
}

impl PrintedAst {
    pub fn new(ast: &bun_ast::Ast, own_source_map: OwnSourceMapBinding) -> Self {
        Self {
            system: if ast.has_commonjs_export_names
                || ast.exports_kind == bun_ast::ExportsKind::Cjs
            {
                ModuleSystem::CommonJs
            } else {
                ModuleSystem::Esm
            },
            depends_on_more_than_source: ast.depends_on_more_than_source,
            own_source_map,
        }
    }

    /// For an entry of the transpiler's cache
    pub fn cached(system: ModuleSystem) -> Self {
        Self {
            system,
            depends_on_more_than_source: false,
            own_source_map: OwnSourceMapBinding::None,
        }
    }

    pub fn depends_on_more_than_source(self) -> bool {
        self.depends_on_more_than_source
    }
}

impl ResolvedSource {
    /// Build every freshly transpiled `ResolvedSource` with this, so `depends_on_more_than_source` can't be forgotten.
    pub fn printed(ast: PrintedAst, source_code: BunString) -> Self {
        Self {
            source_code,
            is_commonjs_module: ast.system == ModuleSystem::CommonJs,
            own_source_map: ast.own_source_map,
            depends_on_more_than_source: ast.depends_on_more_than_source,
            ..Default::default()
        }
    }
}

/// `ResolvedSource.bytecode_cache`: C++ sees `{ uint8_t* ptr; size_t len; bool owned; bool persistent; uint32_t entry_offset; }`
/// (headers-handwritten.h flattens these into `ResolvedSource`; keep the two in step).
/// When `owned`, `ptr` is a `heap::into_raw(Box<[u8]>)` freed on drop (or by
/// the C++ consumer once it `std::exchange`s the pointer out); otherwise it is
/// borrowed from the standalone module graph or the compile cache.
#[repr(C)]
pub struct Bytecode {
    ptr: *mut u8,
    len: usize,
    owned: bool,
    /// The bytes outlive every VM (executable section, retired compile-cache blob), so JSC may alias them instead of copying.
    persistent: bool,
    /// Where the module's cache entry starts in the bytes: non-zero when they are one payload shared by every module
    /// of an executable (`JSC::BytecodeLinkEncoder`).
    entry_offset: u32,
}

impl Default for Bytecode {
    fn default() -> Self {
        Self {
            ptr: core::ptr::null_mut(),
            len: 0,
            owned: false,
            persistent: false,
            entry_offset: 0,
        }
    }
}

impl Bytecode {
    /// Borrowed from memory the caller guarantees is never freed or unmapped for the rest of the process
    /// (the executable's module graph section, NodeCompileCache's retired blobs).
    pub fn persistent(bytes: &[u8]) -> Self {
        Self::persistent_at(bytes, 0)
    }
    /// `persistent`, for a module whose cache entry starts `entry_offset` into a payload it shares with others. Not a
    /// `&[u8]`: in the executable's section, JavaScriptCore patches what it decoded from, on any thread.
    pub fn persistent_at(payload: *const [u8], entry_offset: u32) -> Self {
        if payload.is_empty() {
            return Self::default();
        }
        Self {
            ptr: payload.cast::<u8>().cast_mut(),
            len: payload.len(),
            owned: false,
            persistent: true,
            entry_offset,
        }
    }
    pub fn owned(bytes: Box<[u8]>) -> Self {
        if bytes.is_empty() {
            return Self::default();
        }
        let len = bytes.len();
        Self {
            ptr: bun_core::heap::into_raw(bytes).cast::<u8>(),
            len,
            owned: true,
            persistent: false,
            entry_offset: 0,
        }
    }
}

impl Drop for Bytecode {
    fn drop(&mut self) {
        if self.owned && !self.ptr.is_null() {
            ResolvedSource__freeBytecode(self.ptr);
        }
    }
}

/// `~ErrorableResolvedSource` / `JSC::CachedBytecode` destructor for an owned
/// `Bytecode` (see above).
#[unsafe(no_mangle)]
extern "C" fn ResolvedSource__freeBytecode(bytecode: *mut u8) {
    // SAFETY: only called with the `heap::into_raw(Box<[u8]>)` base pointer;
    // mimalloc recovers the size from the heap.
    unsafe { bun_alloc::default_alloc::free(bytecode.cast()) };
}

bun_core::assert_ffi_layout!(ResolvedSource, 136, 8; has_module_source @ 49, own_source_map @ 50, is_prelinked_module @ 77, depends_on_more_than_source @ 78, is_static @ 79, bytecode_cache @ 80, module_info @ 104);
bun_core::assert_ffi_layout!(Bytecode, 24, 8; owned @ 16, persistent @ 17, entry_offset @ 20);
