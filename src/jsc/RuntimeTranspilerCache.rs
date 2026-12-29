#![warn(unused_must_use)]

use core::cell::OnceCell;
use core::sync::atomic::{AtomicBool, Ordering};

use bun_ast::ExportsKind;
use bun_ast::Source;
use bun_core::{FeatureFlags, env_var};
use bun_core::{String as BunString, StringView, ZStr};
use bun_js_parser::lower::defer_requires::has_react_compiler;
use bun_js_parser::{CacheLookup, ParsedForCache, ParserOptions};
use bun_js_printer::analyze_transpiled_module::ModuleInfo;
use bun_paths::{self as paths, Path};
use bun_resolver::fs::FileSystem;
use bun_sys::{self as sys, Fd};
// Wyhash (final4 variant). Must stay stable so on-disk
// `.pile` filenames/hashes remain interchangeable across versions.
use bun_wyhash::Wyhash;

bun_core::declare_scope!(cache, visible);

/// ** Update the version number when any breaking changes are made to the cache format or to the JS parser **
/// Version 3: "Infinity" becomes "1/0".
/// Version 4: TypeScript enums are properly handled + more constant folding
/// Version 5: `require.main === module` no longer marks a module as CJS
/// Version 6: `use strict` is preserved in CommonJS modules when at the top of the file
/// Version 7: Several bundler changes that are likely to impact the runtime as well.
/// Version 8: Fix for generated symbols
/// Version 9: String printing changes
/// Version 10: Constant folding for ''.charCodeAt(n)
/// Version 11: Fix ￿ printing regression
/// Version 12: "use strict"; makes it CommonJS if we otherwise don't know which one to pick.
/// Version 13: Hoist `import.meta.require` definition, see #15738
/// Version 14: Updated global defines table list.
/// Version 15: Updated global defines table list.
/// Version 16: Added typeof undefined minification optimization.
/// Version 17: Removed transpiler import rewrite for bun:test. Not bumping it causes test/js/bun/http/req-url-leak.test.ts to fail with SyntaxError: Export named 'expect' not found in module 'bun:test'.
/// Version 18: Include ESM record (module info) with an ES Module, see #15758
/// Version 19: Sourcemap blob is InternalSourceMap (varint stream + sync points), not VLQ.
/// Version 20: InternalSourceMap stream is bit-packed windows.
/// Version 21: ModuleInfo records a phase byte per requested module (`import defer`).
/// Version 22: Serialize `has_tla` in the cached ESM record flags byte. Entries
/// written before #30888 carried `has_tla=false` for every module; the cache-HIT
/// path reinstates the bug for any previously-cached TLA module (#30887).
/// Version 23: `jsx.runtime`/`jsx.development` participate in the features hash,
/// and tsconfig `"jsx": "react-jsx"` now emits the production runtime (#4227).
/// Version 24: ModuleInfo drops the DeclaredVariable/LexicalVariable records and
/// renumbers RecordKind (0 is now ImportInfoSingle). JSC derives module-scope
/// bindings from the compiled bytecode after the module-loader rewrite, so the
/// record no longer carries them; blobs written in the old numbering must not
/// be read back.
/// Version 25: Every ModuleInfo record carries a trailing FetchParameters slot
/// so ImportEntry/ExportEntry/StarExportEntry moduleRequestType matches JSC's
/// after WebKit 90b2ecf79ae3 keyed m_loadedModules on (specifier, type).
/// Version 26: ModuleInfo wire format is a string table (u8/u16/u32
/// offsets picked by a header byte) plus a body of tagged records with
/// u8/u16/u32 ids and implied slots dropped, instead of fixed u32 arrays.
/// Version 27: ModuleInfo string table holds Latin-1 / UTF-16 bodies, not WTF-8.
/// Version 28: the define table and `--drop` entries participate in the features hash.
/// Version 29: `new Array(x, ...spread)` is no longer folded into an array literal.
/// Version 30: String enum members are stored flat, so folds no longer append onto an inlined member.
/// Version 31: Standard decorator lowering temporaries have a per-file counter in their name (`_init$1`).
/// Version 32: Standard decorator lowering keeps class members in place.
/// Version 33: The cached ESM record keeps the namespace of an import that a plugin
/// `onResolve` rewrote (`namespace:path`). Older entries request the bare path, and
/// the cache-HIT path reinstates #33904 for them.
/// Version 34: An import that a plugin `onResolve` answers is printed as it is written.
/// Version 35: `bun test` hoists `vi.mock` / `jest.mock` / `vi.hoisted` above imports (#10428).
/// Version 36: `import.meta.glob()` is expanded (#6060).
/// Version 37: Primitive literal declarations are hoisted with mocks. An `import.meta.glob()` that can't be expanded throws.
/// Version 38: `TestRunRole::injects_globals` participates in the features hash, but only for files that use the `bun test` API.
/// Version 39: Looking up any `bun test` global, or having a statement hoisted, counts as using that API.
/// Version 40: Vitest globals leave out `jest`, `xit`, `xtest`, `xdescribe`. Files importing "vitest" get their own features hash.
/// Version 41: Long hexadecimal, octal and binary literals are rounded to the nearest double.
/// Version 42: A tag gets the non-ASCII text of its template unescaped in `strings.raw`. `aroundEach` and `aroundAll` are `bun test` globals.
/// Version 43: A CommonJS module gets the runtime's helpers with `require()`. An `import` statement in its wrapper was a SyntaxError.
/// Version 44: `export`, `require()`, `import()`, a JSX element, an exported async function and
/// an abstract class are mapped elsewhere.
/// Version 45: A JSX spread no longer empties an object `--define`. Older entries can print it as `{}`.
/// Version 46: `finally` is mapped, and the `{` after it is mapped elsewhere.
/// Version 47: `emitDecoratorMetadata` names the right type in the body of `a ? (b): T => {...} : c`.
/// Version 48: `else` and the name of an `async` method are mapped elsewhere, the `}` of a pattern
/// that became an assignment is mapped, what is in the value of a define is not, and `--coverage`
/// participates in the features hash.
/// Version 49: `case` and `default` are mapped.
/// Version 50: The body of a class with lowered class decorators names the class by the
/// binding that holds what the decorators return.
/// Version 51: A `bun:` specifier that names no builtin is printed as it is written.
/// Version 52: Every directive is printed: a `"use strict"` in a function body too, and the
/// prologue of the file first.
/// Version 53: The name of a Node.js builtin in `import()` is printed as it is written.
/// Version 54: `return new Error()` keeps its `new`, and `const x = f(); return x` its variable.
/// Version 55: After `emitDecoratorMetadata` names an export of a merged namespace, later uses are printed as its property.
/// Version 56: The React Compiler folds numbers as JavaScript computes them.
/// Version 57: ModuleInfo has two bits for the phase of a requested module, and a sentinel name for `import source`.
/// Version 58: Sloppy code is printed for what it means, and functions keep their names.
/// Version 59: A variable that gives a function or a class its name stays.
/// Version 60: Reading a method of `import.meta.hot` does not remove the next call.
/// Version 61: The parser and the printer follow esbuild 0.28.
/// Version 62: A variable named `undefined` does not change how `NaN` is printed.
/// Version 63: The source map has the position of the call of an immediately called function.
/// A call of `module.require` makes a file CommonJS, and "type": "commonjs" in package.json is not for `.mjs` and `.mts` files.
/// Version 64: `module.require()` stays next to another variable named `require`.
/// Version 65: A `require()` in dead code is printed as `null`.
/// Version 66: A field or an accessor that moves into the constructor does not read the constructor's variables.
/// Version 67: A string from a define, a macro, a path or a regular expression is folded by its UTF-16 code units,
/// and bytes that are not UTF-8 are printed as U+FFFD.
/// Version 68: Fixes to the parser of version 61.
/// Version 69: The computed key of a member with an experimental decorator is evaluated once.
/// `var arguments` is printed in a function with a block function of that name beside parameters that are not simple.
/// Version 70: A block-level function stays in its block next to an enum or an unreachable `let` of its name.
/// Version 71: Of an unreachable `let` that stays for that, only the name is printed.
/// Version 72: `module.require()` is printed as it is written in a file that gives its own `module` a value.
/// Version 79: Source maps count lines after a malformed byte, and map a macro's JSON to its call.
/// Version 80: In TypeScript, an arrow function between `?` and `:` is read as tsc reads it.
/// Version 81: An entry has the place of the URL of the source's `sourceMappingURL` comment. As `node`, "ffi" is printed as it is written.
/// Version 82: As `node`, a file with `const require` or the like is an ES module.
/// Version 83: As `node`, the main thread keeps an unused call of `Symbol.for()`.
/// Version 84: As `node`, an enum member without an initializer counts on from a computed one.
const EXPECTED_VERSION: u32 = 84;

/// Source files smaller than this are not written to / read from the on-disk
/// transpiler cache. Originally 50 KiB, which excluded almost every file in a
/// typical `node_modules` tree (eslint pulls in ~1500 small CommonJS files, all
/// well under that floor), forcing a full lex -> parse -> visit -> print ->
/// sourcemap pass on every invocation. A `statx` + `open` + `read` of a tiny
/// cache file is far cheaper than re-transpiling, so the floor is low. The cache
/// key still incorporates the source byte length (see `input_byte_length` /
/// `is_stale`), so shrinking this does not weaken staleness detection.
const MINIMUM_CACHE_SIZE: usize = 4 * 1024;

// When making parser changes, it gets extremely confusing.
#[cfg(bun_debug)]
static BUN_DEBUG_RESTORE_FROM_CACHE: AtomicBool = AtomicBool::new(false);

const SEED: u64 = 42;

#[repr(u8)]
#[derive(Copy, Clone, Eq, PartialEq, Default)]
pub enum ModuleType {
    #[default]
    None = 0,
    Esm = 1,
    Cjs = 2,
}

/// Represented as a transparent u8 so unknown
/// values round-trip until validated in `decode`.
#[repr(transparent)]
#[derive(Copy, Clone, Eq, PartialEq, Default)]
pub struct Encoding(u8);

impl Encoding {
    pub(crate) const NONE: Encoding = Encoding(0);
    pub(crate) const UTF8: Encoding = Encoding(1);
    pub(crate) const UTF16: Encoding = Encoding(2);
    pub(crate) const LATIN1: Encoding = Encoding(3);
}

// Copy is intentional despite the ~120-byte size: Metadata is the
// fixed-layout cache-entry header passed by value through encode/decode/verify.
#[derive(Copy, Clone, PartialEq, Eq)]
pub struct Metadata {
    pub(crate) cache_version: u32,
    pub(crate) output_encoding: Encoding,
    pub module_type: ModuleType,

    pub(crate) features_hash: u64,

    pub(crate) input_byte_length: u64,
    pub(crate) input_hash: u64,

    pub(crate) output_byte_offset: u64,
    pub(crate) output_byte_length: u64,
    pub(crate) output_hash: u64,

    pub(crate) sourcemap_byte_offset: u64,
    pub(crate) sourcemap_byte_length: u64,
    pub(crate) sourcemap_hash: u64,

    pub(crate) esm_record_byte_offset: u64,
    pub(crate) esm_record_byte_length: u64,
    pub(crate) esm_record_hash: u64,

    /// `Ast::source_mapping_url` of the source, which a hit gives `SavedSourceMap::put_mappings` as the print did.
    pub source_mapping_url: bun_ast::Range,
}

impl Default for Metadata {
    fn default() -> Self {
        Self {
            cache_version: EXPECTED_VERSION,
            output_encoding: Encoding::NONE,
            module_type: ModuleType::None,
            features_hash: 0,
            input_byte_length: 0,
            input_hash: 0,
            output_byte_offset: 0,
            output_byte_length: 0,
            output_hash: 0,
            sourcemap_byte_offset: 0,
            sourcemap_byte_length: 0,
            sourcemap_hash: 0,
            esm_record_byte_offset: 0,
            esm_record_byte_length: 0,
            esm_record_hash: 0,
            source_mapping_url: bun_ast::Range::NONE,
        }
    }
}

impl Metadata {
    // 1×u32 + 2×u8 (enum reprs) + 12×u64 + 2×i32 = 4 + 2 + 96 + 8 = 110
    pub(crate) const SIZE: usize = 4 + 1 + 1 + 12 * 8 + 2 * 4;

    fn of(
        input_byte_length: u64,
        input_hash: u64,
        features_hash: u64,
        sourcemap: &[u8],
        esm_record: &[u8],
        source_mapping_url: bun_ast::Range,
        output_code: &BunString,
        exports_kind: ExportsKind,
    ) -> Metadata {
        let output_bytes = output_code.byte_slice();
        let mut metadata = Metadata {
            input_byte_length,
            input_hash,
            features_hash,
            module_type: match exports_kind {
                ExportsKind::Cjs => ModuleType::Cjs,
                _ => ModuleType::Esm,
            },
            output_encoding: if output_code.is_utf16() {
                Encoding::UTF16
            } else if output_code.is_utf8() {
                Encoding::UTF8
            } else {
                Encoding::LATIN1
            },
            sourcemap_byte_length: sourcemap.len() as u64,
            output_byte_offset: Metadata::SIZE as u64,
            output_byte_length: output_bytes.len() as u64,
            sourcemap_byte_offset: (Metadata::SIZE + output_bytes.len()) as u64,
            esm_record_byte_offset: (Metadata::SIZE + output_bytes.len() + sourcemap.len()) as u64,
            esm_record_byte_length: esm_record.len() as u64,
            source_mapping_url,
            ..Default::default()
        };

        metadata.output_hash = hash(output_bytes);
        metadata.sourcemap_hash = hash(sourcemap);
        if !esm_record.is_empty() {
            metadata.esm_record_hash = hash(esm_record);
        }
        metadata
    }

    pub(crate) fn encode<W: bun_io::Write>(&self, writer: &mut W) -> crate::CrateResult<()> {
        writer.write_int_le::<u32>(self.cache_version)?;
        writer.write_int_le::<u8>(self.module_type as u8)?;
        writer.write_int_le::<u8>(self.output_encoding.0)?;

        writer.write_int_le::<u64>(self.features_hash)?;

        writer.write_int_le::<u64>(self.input_byte_length)?;
        writer.write_int_le::<u64>(self.input_hash)?;

        writer.write_int_le::<u64>(self.output_byte_offset)?;
        writer.write_int_le::<u64>(self.output_byte_length)?;
        writer.write_int_le::<u64>(self.output_hash)?;

        writer.write_int_le::<u64>(self.sourcemap_byte_offset)?;
        writer.write_int_le::<u64>(self.sourcemap_byte_length)?;
        writer.write_int_le::<u64>(self.sourcemap_hash)?;

        writer.write_int_le::<u64>(self.esm_record_byte_offset)?;
        writer.write_int_le::<u64>(self.esm_record_byte_length)?;
        writer.write_int_le::<u64>(self.esm_record_hash)?;

        writer.write_int_le::<i32>(self.source_mapping_url.loc.start)?;
        writer.write_int_le::<i32>(self.source_mapping_url.len)?;
        Ok(())
    }

    /// Both call sites (`from_file_with_cache_file_path`, the debug round-trip
    /// in `Entry::save`) drive this from a fixed buffer, so accept the concrete
    /// `bun_io::FixedBufferStream` over a borrowed slice.
    pub(crate) fn decode(
        &mut self,
        reader: &mut bun_io::FixedBufferStream<&[u8]>,
    ) -> crate::CrateResult<()> {
        self.cache_version = reader.read_int_le::<u32>()?;
        if self.cache_version != EXPECTED_VERSION {
            return Err(crate::CrateError::StaleCache);
        }

        // Validate the raw discriminants immediately so `ModuleType` never
        // holds an out-of-range value.
        let module_type_raw = reader.read_int_le::<u8>()?;
        let output_encoding_raw = reader.read_int_le::<u8>()?;

        self.features_hash = reader.read_int_le::<u64>()?;

        self.input_byte_length = reader.read_int_le::<u64>()?;
        self.input_hash = reader.read_int_le::<u64>()?;

        self.output_byte_offset = reader.read_int_le::<u64>()?;
        self.output_byte_length = reader.read_int_le::<u64>()?;
        self.output_hash = reader.read_int_le::<u64>()?;

        self.sourcemap_byte_offset = reader.read_int_le::<u64>()?;
        self.sourcemap_byte_length = reader.read_int_le::<u64>()?;
        self.sourcemap_hash = reader.read_int_le::<u64>()?;

        self.esm_record_byte_offset = reader.read_int_le::<u64>()?;
        self.esm_record_byte_length = reader.read_int_le::<u64>()?;
        self.esm_record_hash = reader.read_int_le::<u64>()?;

        self.source_mapping_url.loc.start = reader.read_int_le::<i32>()?;
        self.source_mapping_url.len = reader.read_int_le::<i32>()?;

        self.module_type = match module_type_raw {
            1 => ModuleType::Esm,
            2 => ModuleType::Cjs,
            // Invalid module type
            _ => return Err(crate::CrateError::InvalidModuleType),
        };

        self.output_encoding = Encoding(output_encoding_raw);
        match self.output_encoding {
            Encoding::UTF8 | Encoding::UTF16 | Encoding::LATIN1 => {}
            // Invalid encoding
            _ => return Err(crate::CrateError::UnknownEncoding),
        }

        Ok(())
    }
}

#[derive(Default)]
pub struct Entry {
    pub metadata: Metadata,
    pub output_code: BunString,
    pub sourcemap: Box<[u8]>,
    pub esm_record: Box<[u8]>,
}

impl Entry {
    pub(crate) fn save(
        destination_dir: Fd,
        destination_path: &ZStr,
        input_byte_length: u64,
        input_hash: u64,
        features_hash: u64,
        sourcemap: &[u8],
        esm_record: &[u8],
        source_mapping_url: bun_ast::Range,
        output_code: &BunString,
        exports_kind: ExportsKind,
    ) -> crate::CrateResult<()> {
        let _tracer = bun_core::perf::trace("RuntimeTranspilerCache.save");

        // atomically write to a tmpfile and then move it to the final destination
        let mut tmpname_buf = bun_paths::path_buffer_pool::get();
        let tmpfilename = FileSystem::tmpname(
            paths::extension(destination_path.as_bytes()),
            &mut tmpname_buf[..],
            input_hash,
        )?;

        let output_bytes = output_code.byte_slice();

        // First we open the tmpfile, to avoid any other work in the event of failure.
        let tmpfile = sys::Tmpfile::create(destination_dir, tmpfilename)?;
        {
            let mut metadata_buf = [0u8; Metadata::SIZE];
            let metadata_bytes_len: usize = {
                let metadata = Metadata::of(
                    input_byte_length,
                    input_hash,
                    features_hash,
                    sourcemap,
                    esm_record,
                    source_mapping_url,
                    output_code,
                    exports_kind,
                );

                let mut metadata_stream = bun_io::FixedBufferStream::new_mut(&mut metadata_buf[..]);
                metadata.encode(&mut metadata_stream)?;
                let pos = metadata_stream.pos;

                #[cfg(debug_assertions)]
                {
                    let mut reader =
                        bun_io::FixedBufferStream::new(&metadata_buf[0..Metadata::SIZE]);
                    let mut metadata2 = Metadata::default();
                    if let Err(err) = metadata2.decode(&mut reader) {
                        bun_core::Output::panic(format_args!(
                            "Metadata did not roundtrip encode -> decode  successfully: {}",
                            err.name(),
                        ));
                    }
                    debug_assert!(metadata == metadata2);
                }

                pos
            };
            let metadata_bytes: &[u8] = &metadata_buf[0..metadata_bytes_len];

            let mut vecs_buf = [sys::IoVec::new(metadata_bytes); 4];
            let mut vecs_i: usize = 1;
            for part in [output_bytes, sourcemap, esm_record] {
                if !part.is_empty() {
                    vecs_buf[vecs_i] = sys::IoVec::new(part);
                    vecs_i += 1;
                }
            }
            let vecs = &vecs_buf[0..vecs_i];

            let mut position: i64 = 0;
            let file_len = Metadata::SIZE + output_bytes.len() + sourcemap.len() + esm_record.len();

            debug_assert!(file_len == vecs.iter().map(sys::IoVec::size).sum());

            let end_position = i64::try_from(file_len).expect("int cast");
            let _ = sys::preallocate_file(tmpfile.file.fd().native(), 0, end_position);
            while position < end_position {
                let written = sys::pwritev(tmpfile.file.fd(), vecs, position)?;
                if written == 0 {
                    return Err(crate::CrateError::WriteFailed);
                }

                position += i64::try_from(written).expect("int cast");
            }
        }

        let base_len = paths::basename(destination_path).len();
        let base = destination_path.substring(destination_path.len() - base_len);
        tmpfile.finish(base).map_err(|(err, _)| err)?;
        Ok(())
    }

    /// `bytes` is what `put` gave the compile cache of Node.js, which has checked that they are whole.
    fn from_bytes(bytes: &[u8], key: &Key, feature_hashes: [u64; 3]) -> Option<Entry> {
        let mut metadata = Metadata::default();
        let mut reader = bun_io::FixedBufferStream::new(bytes.get(..Metadata::SIZE)?);
        metadata.decode(&mut reader).ok()?;
        // That cache stores by path, and two threads can have read different versions of the file.
        if metadata.input_hash != key.input_hash
            || metadata.input_byte_length != key.input_byte_length
            || !feature_hashes.contains(&metadata.features_hash)
        {
            return None;
        }
        let part = |offset: u64, len: u64| bytes.get(offset as usize..)?.get(..len as usize);
        let output_code = part(metadata.output_byte_offset, metadata.output_byte_length)?;
        let sourcemap = part(
            metadata.sourcemap_byte_offset,
            metadata.sourcemap_byte_length,
        )?;
        let esm_record = part(
            metadata.esm_record_byte_offset,
            metadata.esm_record_byte_length,
        )?;
        bun_sourcemap::InternalSourceMap::new(sourcemap)?;
        Some(Entry {
            output_code: BunString::clone_latin1(output_code),
            sourcemap: sourcemap.into(),
            esm_record: esm_record.into(),
            metadata,
        })
    }

    pub(crate) fn load(&mut self, file: &sys::File, stat_size: u64) -> crate::CrateResult<()> {
        let required = (Metadata::SIZE as u64)
            .saturating_add(self.metadata.output_byte_length)
            .saturating_add(self.metadata.sourcemap_byte_length)
            .saturating_add(self.metadata.esm_record_byte_length);
        if stat_size < required {
            return Err(crate::CrateError::MissingData);
        }

        debug_assert!(
            self.output_code.is_empty(),
            "this should be the default value"
        );

        self.output_code = if self.metadata.output_byte_length == 0 {
            BunString::EMPTY
        } else {
            match self.metadata.output_encoding {
                Encoding::UTF8 => {
                    // PERF: a per-call arena (`output_code_allocator`) here
                    // would let the ~1.2 MB scratch buffer
                    // be bump-freed with the parse arena. Instead this
                    // `pread_box`'s into a `Box<[u8]>`
                    // on the worker thread's mimalloc heap, which — even after
                    // the consumer's `String::clone_utf8` + drop — leaves the
                    // segment resident in that thread heap (build/create-vue
                    // bench regression).
                    //
                    // Instead, pread straight into a WTF-allocated Latin-1
                    // buffer (`WTF::StringImpl::tryCreateUninitialized` →
                    // bmalloc, not the worker mimalloc heap). Transpiler
                    // output is overwhelmingly pure ASCII, in which case the
                    // buffer *is* the final `BunString` and we skip the
                    // 1.2 MB `clone_utf8` memcpy the consumer used to do at
                    // RuntimeTranspilerStore.rs / jsc_hooks.rs. Only if the
                    // bytes contain non-ASCII UTF-8 do we fall back to
                    // `clone_utf8` (transcode → UTF-16) and deref the scratch.
                    let len = self.metadata.output_byte_length as usize;
                    let (scratch, bytes) = BunString::create_uninitialized_latin1(len);
                    // `(dead, &mut [])` on WTF allocation failure; `len > 0`
                    // (handled above), so an empty slice means OOM.
                    if bytes.is_empty() {
                        return Err(crate::CrateError::Alloc(bun_alloc::AllocError));
                    }
                    let read_bytes = file.pread_all(bytes, self.metadata.output_byte_offset)?;
                    if read_bytes as u64 != self.metadata.output_byte_length {
                        return Err(crate::CrateError::MissingData);
                    }

                    if self.metadata.output_hash != 0 && hash(bytes) != self.metadata.output_hash {
                        return Err(crate::CrateError::InvalidHash);
                    }

                    if bun_core::strings::is_all_ascii(bytes) {
                        // Fast path: ASCII ⊂ Latin-1, so `scratch` is already
                        // the correct `BunString`.
                        scratch
                    } else {
                        // Rare path: real multi-byte UTF-8. Transcode into a
                        // fresh WTF string; the Latin-1 scratch drops.
                        BunString::clone_utf8(bytes)
                    }
                }
                Encoding::LATIN1 => {
                    let len = self.metadata.output_byte_length as usize;
                    let (latin1, bytes) = BunString::create_uninitialized_latin1(len);
                    // `create_uninitialized_latin1` returns `(dead, &mut [])` on
                    // WTF allocation failure; `len > 0` here (handled above), so
                    // an empty slice means OOM.
                    if bytes.is_empty() {
                        return Err(crate::CrateError::Alloc(bun_alloc::AllocError));
                    }
                    let read_bytes = file.pread_all(bytes, self.metadata.output_byte_offset)?;
                    if read_bytes as u64 != self.metadata.output_byte_length {
                        return Err(crate::CrateError::MissingData);
                    }

                    if self.metadata.output_hash != 0 && hash(bytes) != self.metadata.output_hash {
                        return Err(crate::CrateError::InvalidHash);
                    }

                    latin1
                }
                Encoding::UTF16 => {
                    let char_len = (self.metadata.output_byte_length / 2) as usize;
                    let (string, chars) = BunString::create_uninitialized_utf16(char_len);
                    // See LATIN1 branch above — empty slice for nonzero `char_len`
                    // signals WTF allocation failure.
                    if chars.is_empty() {
                        return Err(crate::CrateError::Alloc(bun_alloc::AllocError));
                    }
                    let read_bytes = file.pread_all(
                        bun_core::slice_as_bytes_mut(chars),
                        self.metadata.output_byte_offset,
                    )?;
                    if read_bytes as u64 != self.metadata.output_byte_length {
                        return Err(crate::CrateError::MissingData);
                    }

                    if self.metadata.output_hash != 0 {
                        if hash(bun_core::slice_as_bytes(string.utf16()))
                            != self.metadata.output_hash
                        {
                            return Err(crate::CrateError::InvalidHash);
                        }
                    }

                    string
                }

                _ => unreachable!("Unexpected output encoding"),
            }
        };

        if self.metadata.sourcemap_byte_length > 0 {
            let sourcemap = pread_box(
                file,
                self.metadata.sourcemap_byte_length as usize,
                self.metadata.sourcemap_byte_offset,
            )?;

            if bun_sourcemap::InternalSourceMap::new(&sourcemap).is_none() {
                return Err(crate::CrateError::InvalidSourceMap);
            }

            self.sourcemap = sourcemap;
        } else {
            // Without a sourcemap, a cache hit would produce unmapped stack traces for this module.
            return Err(crate::CrateError::InvalidSourceMap);
        }

        if self.metadata.esm_record_byte_length > 0 {
            let esm_record = pread_box(
                file,
                self.metadata.esm_record_byte_length as usize,
                self.metadata.esm_record_byte_offset,
            )?;

            if self.metadata.esm_record_hash != 0 {
                if hash(&esm_record) != self.metadata.esm_record_hash {
                    return Err(crate::CrateError::InvalidHash);
                }
            }

            self.esm_record = esm_record;
        }

        Ok(())
    }
}

#[derive(Default)]
pub struct RuntimeTranspilerCache {
    key: Key,
    /// `None` if the output is not to be saved.
    parsed: Option<ParsedForCache>,
    pub entry: Option<Entry>,
    /// The path of a TypeScript file whose entry is kept in the compile cache of Node.js.
    pub node_compile_cache_path: Option<Box<[u8]>>,
}

#[derive(Default)]
struct Key {
    variant: u64,
    input_hash: u64,
    input_byte_length: u64,
    /// For a file that transpiles the same with and without `bun test`.
    features_hash: u64,
    /// For a file with `uses_test_api`. Also hashes the parser features `bun test` sets.
    test_features_hash: u64,
    /// For a file with `imports_vitest`.
    vitest_features_hash: u64,
}

pub(crate) fn hash(bytes: &[u8]) -> u64 {
    Wyhash::hash(SEED, bytes)
}

/// Reads `len` bytes at `offset`, or returns `MissingData` on a short read.
fn pread_box(file: &sys::File, len: usize, offset: u64) -> crate::CrateResult<Box<[u8]>> {
    let mut buf = Vec::with_capacity(len);
    bun_core::vec::append_with(&mut buf, len, |spare| file.pread_all_buf(spare, offset))?;
    if buf.len() != len {
        return Err(crate::CrateError::MissingData);
    }
    Ok(buf.into_boxed_slice())
}

impl RuntimeTranspilerCache {
    fn get_cache_file_path(input_hash: u64) -> crate::CrateResult<Path> {
        thread_local! {
            static CACHE_DIR: OnceCell<Option<Path>> = const { OnceCell::new() };
        }
        const SUFFIX: &[u8] = if bun_core::env::IS_DEBUG {
            b".debug.pile"
        } else {
            b".pile"
        };

        if IS_DISABLED.load(Ordering::Relaxed) {
            return Err(crate::CrateError::CacheDisabled);
        }
        let mut hex = [0u8; 2 * size_of::<u64>()];
        bun_core::fmt::bytes_to_hex_lower(&input_hash.to_ne_bytes(), &mut hex);
        let path = CACHE_DIR.with(|dir| {
            let dir = dir.get_or_init(Self::find_cache_dir).as_ref()?;
            let mut path = Path::from(dir);
            path.push(&hex);
            path.extend_from_slice(SUFFIX);
            path.check_len().ok()
        });
        path.ok_or_else(|| {
            IS_DISABLED.store(true, Ordering::Relaxed);
            crate::CrateError::CacheDisabled
        })
    }

    /// `None` disables the cache.
    fn find_cache_dir() -> Option<Path> {
        #[cfg(bun_debug)]
        {
            BUN_DEBUG_RESTORE_FROM_CACHE.store(
                env_var::BUN_DEBUG_ENABLE_RESTORE_FROM_TRANSPILER_CACHE
                    .get()
                    .unwrap_or(false),
                Ordering::Relaxed,
            );
        }

        if Self::is_disabled_by_env() {
            return None;
        }
        if let Some(dir) = env_var::BUN_RUNTIME_TRANSPILER_CACHE_PATH.get() {
            return Some(Path::from(dir));
        }

        let top = FileSystem::get().top_level_dir();

        let below = |dir: &[u8], subdir: &[u8]| {
            Path::resolve(&[top, &bun_paths::portable::from_portable_rooted(dir), subdir])
        };

        if let Some(dir) = env_var::XDG_CACHE_HOME.get() {
            return Some(below(dir, b"bun/@t@"));
        }

        // macOS uses ~/Library/Caches, not the install cache.
        let cache_subdir: &[u8] = if cfg!(target_os = "macos") {
            b"Library/Caches/bun/@t@"
        } else {
            b".bun/install/cache/@t@"
        };
        Some(below(env_var::HOME.get()?, cache_subdir))
    }

    pub(crate) fn from_file(
        input_hash: u64,
        feature_hashes: [u64; 3],
        input_stat_size: u64,
    ) -> crate::CrateResult<Entry> {
        let _tracer = bun_core::perf::trace("RuntimeTranspilerCache.fromFile");

        Self::from_file_with_cache_file_path(
            &Self::get_cache_file_path(input_hash)?,
            input_hash,
            feature_hashes,
            input_stat_size,
        )
    }

    pub(crate) fn from_file_with_cache_file_path(
        cache_file_path: &ZStr,
        input_hash: u64,
        feature_hashes: [u64; 3],
        input_stat_size: u64,
    ) -> crate::CrateResult<Entry> {
        let mut metadata_bytes_buf = [0u8; Metadata::SIZE];
        // NONBLOCK: a FIFO must not block the open.
        let cache_fd = sys::open(cache_file_path, sys::O::RDONLY | sys::O::NONBLOCK, 0)?;
        let file = sys::File::from_fd(cache_fd);
        // On any error, delete the cache file.
        let cache_file = sys::UnlinkOnDrop::new(Fd::cwd(), cache_file_path);

        let stat = file.stat()?;
        if !sys::S::ISREG(stat.st_mode as _) {
            return Err(crate::CrateError::NotARegularFile);
        }
        let stat_size = u64::try_from(stat.st_size).map_err(|_| crate::CrateError::MissingData)?;

        let metadata_bytes = file.pread_all(&mut metadata_bytes_buf, 0)?;
        let mut reader = bun_io::FixedBufferStream::new(&metadata_bytes_buf[0..metadata_bytes]);

        let mut entry = Entry::default();
        entry.metadata.decode(&mut reader)?;
        if entry.metadata.input_hash != input_hash
            || entry.metadata.input_byte_length != input_stat_size
        {
            // delete the cache in this case
            return Err(crate::CrateError::InvalidInputHash);
        }

        if !feature_hashes.contains(&entry.metadata.features_hash) {
            // delete the cache in this case
            return Err(crate::CrateError::MismatchedFeatureHash);
        }

        entry.load(&file, stat_size)?;

        cache_file.keep();
        Ok(entry)
    }

    pub(crate) fn to_file(
        input_byte_length: u64,
        input_hash: u64,
        features_hash: u64,
        sourcemap: &[u8],
        esm_record: &[u8],
        source_mapping_url: bun_ast::Range,
        source_code: &BunString,
        exports_kind: ExportsKind,
    ) -> crate::CrateResult<()> {
        let _tracer = bun_core::perf::trace("RuntimeTranspilerCache.toFile");

        let cache_file_path = Self::get_cache_file_path(input_hash)?;
        bun_core::scoped_log!(
            cache,
            "filename to put into: '{}'",
            bstr::BStr::new(cache_file_path.as_bytes())
        );

        let cache_dir = if let Some(dirname) = cache_file_path.dirname() {
            let dir = sys::Dir::cwd().make_open_path(dirname, sys::OpenDirOptions::default())?;
            Some(sys::File::from_fd(dir.into_raw()))
        } else {
            None
        };

        Entry::save(
            cache_dir.as_ref().map_or_else(Fd::cwd, sys::File::fd),
            &cache_file_path,
            input_byte_length,
            input_hash,
            features_hash,
            sourcemap,
            esm_record,
            source_mapping_url,
            source_code,
            exports_kind,
        )
    }

    pub fn is_disabled() -> bool {
        IS_DISABLED.load(Ordering::Relaxed)
    }

    pub fn is_disabled_by_env() -> bool {
        env_var::BUN_RUNTIME_TRANSPILER_CACHE_PATH
            .get()
            .is_some_and(|v| v.is_empty() || v == b"0")
    }

    /// `false` on a miss.
    pub fn imports_vitest(&self) -> bool {
        (self.entry.as_ref())
            .is_some_and(|entry| entry.metadata.features_hash == self.key.vitest_features_hash)
    }

    pub fn put(
        &self,
        output_code: &[u8],
        sourcemap: &[u8],
        module_info: Option<&ModuleInfo>,
        source_mapping_url: bun_ast::Range,
    ) -> bun_js_printer::Result<()> {
        let Some(parsed) = &self.parsed else {
            return Ok(());
        };
        // `Entry::load` rejects an entry with no sourcemap.
        if sourcemap.is_empty() || (Self::is_disabled() && self.node_compile_cache_path.is_none()) {
            return Ok(());
        }

        let mut esm_record: Vec<u8> = Vec::new();
        if let Some(module_info) = module_info {
            module_info
                .as_deserialized()
                .serialize(&mut esm_record)
                .map_err(|_| bun_js_printer::Error::WriteFailed)?;
        }
        let features_hash = if parsed.imports_vitest {
            self.key.vitest_features_hash
        } else if parsed.uses_test_api {
            self.key.test_features_hash
        } else {
            self.key.features_hash
        };
        if let Some(path) = &self.node_compile_cache_path {
            let mut metadata = [0u8; Metadata::SIZE];
            Metadata::of(
                self.key.input_byte_length,
                self.key.input_hash,
                features_hash,
                sourcemap,
                &esm_record,
                source_mapping_url,
                &StringView::ascii(output_code),
                parsed.exports_kind,
            )
            .encode(&mut bun_io::FixedBufferStream::new_mut(&mut metadata[..]))
            .map_err(|_| bun_js_printer::Error::WriteFailed)?;
            let bytes = [&metadata[..], output_code, sourcemap, &esm_record].concat();
            crate::node_compile_cache::save_transpiled(
                path,
                self.key.variant,
                bytes.into_boxed_slice(),
            );
            return Ok(());
        }
        let result = Self::to_file(
            self.key.input_byte_length,
            self.key.input_hash,
            features_hash,
            sourcemap,
            &esm_record,
            source_mapping_url,
            &StringView::ascii(output_code),
            parsed.exports_kind,
        );
        if let Err(err) = result {
            bun_core::scoped_log!(cache, "put() = {}", err.name());
        }
        Ok(())
    }

    fn miss(&mut self) -> CacheLookup<'_> {
        self.parsed = Some(ParsedForCache {
            exports_kind: ExportsKind::None,
            uses_test_api: false,
            imports_vitest: false,
        });
        CacheLookup::Miss(&mut self.parsed)
    }
}

impl bun_js_parser::TranspilerCache for RuntimeTranspilerCache {
    fn get(
        &mut self,
        source: &Source<'_>,
        parser_options: &ParserOptions<'_, '_>,
        used_jsx: bool,
    ) -> CacheLookup<'_> {
        if !FeatureFlags::RUNTIME_TRANSPILER_CACHE {
            return CacheLookup::Skipped;
        }

        // The React Compiler costs several times more than the rest of transpiling, even for a small file.
        let is_worth_caching =
            source.contents.len() >= MINIMUM_CACHE_SIZE || parser_options.runs_react_compiler();
        if (!is_worth_caching || IS_DISABLED.load(Ordering::Relaxed))
            && self.node_compile_cache_path.is_none()
        {
            return CacheLookup::Skipped;
        }

        // `bun_paths::fs::Path<'static>` is the trimmed TYPE_ONLY mirror and
        // doesn't carry `is_file()`; inline the same check the resolver
        // `Path::is_file` performs (`namespace == "" || namespace == "file"`).
        if !(source.path.namespace.is_empty() || source.path.namespace == b"file") {
            return CacheLookup::Skipped;
        }

        // The hash names the file. `bun lint` and `bun run` would take turns to overwrite it.
        let features = &parser_options.features;
        let defers_more = features.defers_requires && has_react_compiler(source.path.text);
        let mut variant = u64::from(features.lists_loads) + u64::from(defers_more);
        // So would `node`, and its workers, which minify syntax where its main thread does not.
        if bun_core::node_module_flags::pretends_to_be_node() {
            variant += if features.minify_syntax { 8 } else { 4 };
        }
        let input_hash = hash(&source.contents).wrapping_add(variant);

        let mut features_hasher = Wyhash::init(SEED);
        parser_options.hash_for_runtime_transpiler(&mut features_hasher, used_jsx);
        if parser_options.is_always_esm(source.path.text) {
            features_hasher.update(b"mjs");
        }
        let features_hash = features_hasher.final_();
        parser_options.hash_test_features_for_runtime_transpiler(&mut features_hasher);
        let test_features_hash = features_hasher.final_();
        features_hasher.update(b"vitest");
        let vitest_features_hash = features_hasher.final_();
        self.key = Key {
            variant,
            input_hash,
            input_byte_length: source.contents.len() as u64,
            features_hash,
            test_features_hash,
            vitest_features_hash,
        };

        let feature_hashes = [features_hash, test_features_hash, vitest_features_hash];
        if let Some(path) = &self.node_compile_cache_path {
            self.entry = crate::node_compile_cache::fetch_transpiled(
                path,
                variant,
                &source.contents,
                |bytes| Entry::from_bytes(bytes, &self.key, feature_hashes),
            );
            return match self.entry {
                Some(_) => CacheLookup::Hit,
                None => self.miss(),
            };
        }

        self.entry = match Self::from_file(input_hash, feature_hashes, source.contents.len() as u64)
        {
            Ok(e) => Some(e),
            Err(err) => {
                bun_core::scoped_log!(
                    cache,
                    "get(\"{}\") = {}",
                    bstr::BStr::new(source.path.text),
                    err.name()
                );
                return self.miss();
            }
        };
        #[cfg(bun_debug)]
        {
            if BUN_DEBUG_RESTORE_FROM_CACHE.load(Ordering::Relaxed) {
                bun_core::scoped_log!(
                    cache,
                    "get(\"{}\") = {} bytes, restored",
                    bstr::BStr::new(source.path.text),
                    self.entry.as_ref().unwrap().output_code.byte_slice().len()
                );
            } else {
                bun_core::scoped_log!(
                    cache,
                    "get(\"{}\") = {} bytes, ignored for debug build",
                    bstr::BStr::new(source.path.text),
                    self.entry.as_ref().unwrap().output_code.byte_slice().len()
                );
            }
        }
        bun_analytics::features::transpiler_cache.fetch_add(1, Ordering::Relaxed);

        #[cfg(bun_debug)]
        {
            if !BUN_DEBUG_RESTORE_FROM_CACHE.load(Ordering::Relaxed) {
                self.entry = None;
                return self.miss();
            }
        }

        CacheLookup::Hit
    }
}

pub static IS_DISABLED: AtomicBool = AtomicBool::new(false);
