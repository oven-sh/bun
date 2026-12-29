//! JavaScript printer — translates the AST back to source text.
//!
//! The `Printer<'a, W>` struct and its full method surface
//! (`print_expr`, `print_stmt`, `print_binding`, `print_property`, …)
//! compile against `bun_ast::{e,s,b,g,op,expr,stmt}`. The top-level
//! `print` / `print_with_writer` / `print_json` /
//! `get_source_map_builder` driver fns live at crate root.

#![forbid(unsafe_code)]
#![warn(unused_must_use)]
#![feature(adt_const_params)]

pub mod error;
mod late_fold;
mod line_limit;
use bun_sort::SortByNumber;
pub use error::{Error, Result};
pub use line_limit::LineLimit;

use bun_collections::VecExt;

use core::ptr::NonNull;

use bun_ast::{ImportKind, ImportPhase, ImportRecord};
use bun_core::MutableString;
use bun_core::Output;
use bun_core::strings;
use bun_core::strings::CodepointIterator;
use bun_options_types::bundle_enums as bundle_opts;

/// Local stand-in for `bun_core::strings::Encoding` that derives `ConstParamTy` so it can
/// be used as a const-generic parameter (`const ENCODING: Encoding`). The variant set is
/// identical; convert at the boundary if a `strings::Encoding` is ever needed.
#[derive(Clone, Copy, Debug, PartialEq, Eq, core::marker::ConstParamTy)]
pub enum Encoding {
    Ascii,
    Utf8,
    Latin1,
    Utf16,
}

/// Byte-sink trait used by the string-escape helpers and `StdWriterAdapter`.
/// Re-exported from `bun_io` (canonical in `bun_core::io`); any `bun_io::Write`
/// — `Vec<u8>`, `MutableString`, `&mut dyn bun_io::Write` — satisfies this.
pub use bun_io::Write;

use bun_ast as js_ast;
use js_ast::Ref;
/// `lexer::*` — the printer only consumes the pure identifier/keyword
/// classifiers, all of which live in `bun_ast::lexer_tables`. Aliased so
/// call sites can use the `lexer::is_identifier(...)` spelling.
mod lexer {
    pub(crate) use bun_ast::lexer_tables::*;
}
use bun_ast::ImportRecordFlags;

use bun_ast::trivia::{ExprComment, Trivia};
use bun_sourcemap as SourceMap;
use bun_sourcemap::chunk::MappingsFormat;

// ──────────────────────────────────────────────────────────────────────────
// renamer — defined in `renamer.rs`. The five former leak sites
// have been replaced with `bumpalo::Bump`-backed allocation (PORTING.md §Forbidden);
// renamed-name strings are arena-owned and typed `*const [u8]` (PORTING.md §Allocators).
// A future refactor could thread the AST `'bump` lifetime through Renamer to
// replace the raw pointers.
// ──────────────────────────────────────────────────────────────────────────
#[path = "renamer.rs"]
pub mod renamer;
use renamer as rename;

mod print_jsx;

/// Map of mangled property `Ref` → final mangled name bytes.
// PERF: `Box<[u8]>` values own their bytes —
// revisit if profiling shows allocation pressure during link.
pub type MangledProps = bun_collections::ArrayHashMap<Ref, Box<[u8]>>;

/// js_printer is the sole producer of ModuleInfo records; the bundler/runtime
/// only consume the serialized form.
pub mod analyze_transpiled_module {
    use bun_ast::Loader;
    use bun_collections::HashMap;

    /// The phase of a requested module. The numbers are `JSC::ModulePhase`.
    pub use bun_ast::ImportPhase as ModulePhase;

    /// Every record kind carries one trailing bitcast-`FetchParameters` slot
    /// after its `StringID` payload.
    #[repr(u8)]
    #[derive(Clone, Copy, PartialEq, Eq)]
    pub enum RecordKind {
        /// module_name, import_name, local_name, fetch_parameters. `import_name = STAR_SOURCE` is `import source local_name from "mod"`.
        ImportInfoSingle,
        /// module_name, import_name, local_name, fetch_parameters
        ImportInfoSingleTypeScript,
        /// module_name, import_name = '*', local_name, fetch_parameters
        ImportInfoNamespace,
        /// export_name, import_name, module_name, fetch_parameters. `import_name = STAR_NAMESPACE` / `STAR_SOURCE` is `export { x }` of a namespace import / of a source phase import.
        ExportInfoIndirect,
        /// export_name, local_name, padding, fetch_parameters (for local => indirect conversion)
        ExportInfoLocal,
        /// export_name, module_name, fetch_parameters
        ExportInfoNamespace,
        /// module_name, fetch_parameters
        ExportInfoStar,
        /// module_name, import_name = '*', local_name, fetch_parameters
        ///
        /// `import defer * as ns from "mod"` — same payload as
        /// `ImportInfoNamespace` but the resulting `ImportEntry` carries
        /// `ModulePhase::Defer`.
        ImportInfoNamespaceDefer,
    }
    impl RecordKind {
        /// `StringID` slots the record occupies in `ModuleInfo::buffer` (part of the serialized format).
        pub fn len(self) -> usize {
            match self {
                Self::ImportInfoSingle => 4,
                Self::ImportInfoSingleTypeScript => 4,
                Self::ImportInfoNamespace => 4,
                Self::ImportInfoNamespaceDefer => 4,
                Self::ExportInfoIndirect => 4,
                Self::ExportInfoLocal => 4,
                Self::ExportInfoNamespace => 3,
                Self::ExportInfoStar => 2,
            }
        }
    }

    /// Kept as plain fields for ergonomic access
    /// (`mi.flags.contains_import_meta = true`); packed at the serialize boundary.
    #[derive(Clone, Copy, Default)]
    pub struct Flags {
        pub contains_import_meta: bool,
        pub loader: Loader,
        pub has_tla: bool,
    }
    impl Flags {
        #[inline]
        pub(crate) fn to_byte(self) -> u8 {
            (self.contains_import_meta as u8)
                | ((self.loader.is_typescript() as u8) << 1)
                | ((self.has_tla as u8) << 2)
        }
    }

    /// Index into `ModuleInfo`'s interned-string table. Three reserved sentinels.
    #[repr(transparent)]
    #[derive(Clone, Copy, PartialEq, Eq, Hash)]
    pub struct StringID(pub u32);
    impl StringID {
        pub const STAR_DEFAULT: Self = Self(u32::MAX);
        pub const STAR_NAMESPACE: Self = Self(u32::MAX - 1);
        /// The import name of a source phase import (JSC's `*source*`).
        pub const STAR_SOURCE: Self = Self(u32::MAX - 2);
    }

    /// Open `u32` range — non-reserved values bitcast to `StringID`.
    #[repr(transparent)]
    #[derive(Clone, Copy, PartialEq, Eq)]
    pub struct FetchParameters(pub u32);
    #[allow(non_upper_case_globals)]
    impl FetchParameters {
        pub const None: Self = Self(u32::MAX);
        pub const Javascript: Self = Self(u32::MAX - 1);
        pub const Webassembly: Self = Self(u32::MAX - 2);
        pub const Json: Self = Self(u32::MAX - 3);
        #[inline]
        pub(crate) fn host_defined(value: StringID) -> Self {
            Self(value.0)
        }
        /// JSC `ScriptFetchParameters::Type` value. `None` maps to `JavaScript`
        /// (NodesAnalyzeModule's no-attribute default). JSC's `Text` (4) is never
        /// produced: with BUN_JSC_ADDITIONS `type: "text"` is host-defined like
        /// every other non-json/wasm type. Pinned by the static_asserts in
        /// BunAnalyzeTranspiledModule.cpp.
        #[inline]
        pub fn to_script_fetch_parameters_type(self) -> u8 {
            match self {
                Self::None | Self::Javascript => 1,
                Self::Webassembly => 2,
                Self::Json => 3,
                _ => 5,
            }
        }
    }

    /// The layout that `serialize_body` writes. An executable can hold a body that another Bun wrote, so every change of the layout gets a new number.
    pub const BODY_VERSION: u8 = 1;

    /// Borrowing view over a finalized/serialized `ModuleInfo`.
    /// Built on demand
    /// (`ModuleInfo::as_deserialized`) or borrows from an owned byte buffer
    /// (`ModuleInfoDeserializedOwned::as_ref`).
    pub struct ModuleInfoDeserialized<'a> {
        pub strings_buf: &'a [u8],
        pub strings_lens: &'a [u32],
        pub requested_modules_keys: &'a [StringID],
        pub requested_modules_values: &'a [FetchParameters],
        pub requested_modules_phases: &'a [ModulePhase],
        pub buffer: &'a [StringID],
        pub record_kinds: &'a [RecordKind],
        pub flags: Flags,
    }
    /// Width in bytes of a run of integers: the smallest of 1, 2, 4 that holds
    /// the largest value.
    #[inline]
    pub fn int_width(max_value: u32) -> u8 {
        if max_value <= u8::MAX as u32 {
            1
        } else if max_value <= u16::MAX as u32 {
            2
        } else {
            4
        }
    }
    #[inline]
    fn put<W: std::io::Write>(w: &mut W, width: u8, v: u32) -> std::io::Result<()> {
        match width {
            1 => w.write_all(&[v as u8]),
            2 => w.write_all(&(v as u16).to_le_bytes()),
            _ => w.write_all(&v.to_le_bytes()),
        }
    }

    /// A self-contained record's strings, as `WTF::StringImpl` bodies:
    ///
    /// ```text
    /// u8   offset width W ∈ {1,2,4}; u8 0, 0, 0
    /// u32  count
    /// uW   × (count + 1): byte offset of each string's record within the blob, then the blob length
    /// u8   0 if needed to start the blob at an even offset
    /// blob: per string, u8 is8Bit then the characters: Latin-1 bytes, or UTF-16LE units starting at
    ///       the next even blob offset
    /// ```
    fn serialize_string_table<'a, W: std::io::Write>(
        w: &mut W,
        strings: impl ExactSizeIterator<Item = &'a [u8]>,
    ) -> std::io::Result<()> {
        let count = strings.len();
        let mut offsets: Vec<u32> = Vec::with_capacity(count + 1);
        let mut blob: Vec<u8> = Vec::new();
        for wtf8 in strings {
            offsets.push(blob.len() as u32);
            let Some(first_non_ascii) = bun_core::strings::first_non_ascii(wtf8) else {
                blob.push(1);
                blob.extend_from_slice(wtf8);
                continue;
            };
            blob.push(0);
            if !blob.len().is_multiple_of(2) {
                blob.push(0);
            }
            blob.reserve(2 * wtf8.len());
            let (ascii, rest) = wtf8.split_at(first_non_ascii as usize);
            blob.extend(ascii.iter().flat_map(|&b| [b, 0]));
            bun_core::vec::append_with(&mut blob, usize::MAX, |spare| {
                bun_core::strings::write_wtf8_as_utf16le(rest, spare)
            });
        }
        offsets.push(blob.len() as u32);
        let width = int_width(blob.len() as u32);
        w.write_all(&[width, 0, 0, 0])?;
        w.write_all(&(count as u32).to_le_bytes())?;
        for offset in offsets {
            put(w, width, offset)?;
        }
        if !((count + 1) * width as usize).is_multiple_of(2) {
            w.write_all(&[0])?;
        }
        w.write_all(&blob)
    }

    impl<'a> ModuleInfoDeserialized<'a> {
        /// Self-contained form: this module's own string table, then its body.
        pub fn serialize<W: std::io::Write>(&self, w: &mut W) -> std::io::Result<()> {
            let mut offset = 0usize;
            let strings: Vec<&[u8]> = self
                .strings_lens
                .iter()
                .map(|&len| {
                    let s = &self.strings_buf[offset..offset + len as usize];
                    offset += len as usize;
                    s
                })
                .collect();
            serialize_string_table(w, strings.into_iter())?;
            self.serialize_body(w, self.strings_lens.len() as u32, |id| id)
        }

        /// Body wire format (little-endian), ids index a string table
        /// of `table_count` strings through `table_id`:
        ///
        /// ```text
        /// u8   flags
        /// u8   id width W ∈ {1,2,4}, sized for table_count + 3 sentinels; u8 BODY_VERSION; u8 0
        /// u32  requested-module count, u32 record count
        /// u8   × records:    kind | fetch-kind << 3 | same-name << 6
        /// u8   × requested:  phase | fetch-kind << 2
        /// uW…  per requested module: specifier [, host-defined type]
        /// uW…  per record: its string ids [, host-defined type]
        /// ```
        ///
        /// fetch-kind 0..=3 is None / JavaScript / WebAssembly / JSON and 4 means
        /// a host-defined type id follows. `STAR_NAMESPACE` / `STAR_DEFAULT` are
        /// written as `table_count` / `table_count + 1`. Slots the kind implies
        /// (`*` for a namespace import, `ExportInfoLocal`'s padding, the fetch
        /// parameter itself) are not written; `same-name` elides an import's
        /// local name when it equals the import name.
        /// phase is a `ModulePhase` in two bits and `STAR_SOURCE` is written as `table_count + 2`; version 0 had one bit for the phase and no `STAR_SOURCE`.
        /// `bun_bundler::analyze_transpiled_module` (`Body` / `IdCursor`) reads
        /// this in place when building the `JSModuleRecord`, and declines a body of another version.
        pub fn serialize_body<W: std::io::Write>(
            &self,
            w: &mut W,
            table_count: u32,
            table_id: impl Fn(u32) -> u32,
        ) -> std::io::Result<()> {
            let id_width = int_width(table_count + 2);
            let id = |w: &mut W, s: StringID| {
                put(
                    w,
                    id_width,
                    match s {
                        StringID::STAR_NAMESPACE => table_count,
                        StringID::STAR_DEFAULT => table_count + 1,
                        StringID::STAR_SOURCE => table_count + 2,
                        s => table_id(s.0),
                    },
                )
            };
            let fetch_kind = |fp: FetchParameters| match fp {
                FetchParameters::None => 0u8,
                FetchParameters::Javascript => 1,
                FetchParameters::Webassembly => 2,
                FetchParameters::Json => 3,
                _ => 4,
            };
            // (ids written, fetch parameters, elide slot 1, elide slot 2)
            let shape = |kind: RecordKind, data: &'a [StringID]| match kind {
                RecordKind::ImportInfoSingle | RecordKind::ImportInfoSingleTypeScript => (
                    &data[..3],
                    FetchParameters(data[3].0),
                    false,
                    data[1] == data[2],
                ),
                RecordKind::ImportInfoNamespace | RecordKind::ImportInfoNamespaceDefer => {
                    debug_assert!(data[1] == StringID::STAR_NAMESPACE);
                    (&data[..3], FetchParameters(data[3].0), true, false)
                }
                RecordKind::ExportInfoIndirect => {
                    (&data[..3], FetchParameters(data[3].0), false, false)
                }
                RecordKind::ExportInfoLocal => (&data[..2], FetchParameters::None, false, false),
                RecordKind::ExportInfoNamespace => {
                    (&data[..2], FetchParameters(data[2].0), false, false)
                }
                RecordKind::ExportInfoStar => {
                    (&data[..1], FetchParameters(data[1].0), false, false)
                }
            };
            let records = || {
                let mut i = 0usize;
                self.record_kinds.iter().map(move |&kind| {
                    let data = &self.buffer[i..i + kind.len()];
                    i += kind.len();
                    (kind, data)
                })
            };

            w.write_all(&[self.flags.to_byte(), id_width, BODY_VERSION, 0])?;
            w.write_all(
                &u32::try_from(self.requested_modules_keys.len())
                    .unwrap()
                    .to_le_bytes(),
            )?;
            w.write_all(
                &u32::try_from(self.record_kinds.len())
                    .unwrap()
                    .to_le_bytes(),
            )?;
            for (kind, data) in records() {
                let (_, fetch, _, same_name) = shape(kind, data);
                w.write_all(&[(kind as u8) | (fetch_kind(fetch) << 3) | ((same_name as u8) << 6)])?;
            }
            for (&value, &phase) in self
                .requested_modules_values
                .iter()
                .zip(self.requested_modules_phases)
            {
                w.write_all(&[(phase as u8) | (fetch_kind(value) << 2)])?;
            }
            for (&key, &value) in self
                .requested_modules_keys
                .iter()
                .zip(self.requested_modules_values)
            {
                id(w, key)?;
                if fetch_kind(value) == 4 {
                    id(w, StringID(value.0))?;
                }
            }
            for (kind, data) in records() {
                let (ids, fetch, skip1, skip2) = shape(kind, data);
                for (slot, &s) in ids.iter().enumerate() {
                    if (skip1 && slot == 1) || (skip2 && slot == 2) {
                        continue;
                    }
                    id(w, s)?;
                }
                if fetch_kind(fetch) == 4 {
                    id(w, StringID(fetch.0))?;
                }
            }
            Ok(())
        }
    }

    /// Insertion-ordered list of requested modules. Dedup key is
    /// `(specifier, ScriptFetchParameters::Type, phase)` per JSC's
    /// `ModuleAnalyzer::appendRequestedModule` (WebKit 90b2ecf79ae3).
    // PERF: three allocations + a side HashMap; revisit with a real IndexMap.
    #[derive(Default)]
    struct RequestedModules {
        keys: Vec<StringID>,
        values: Vec<FetchParameters>,
        phases: Vec<ModulePhase>,
        /// (specifier, `ScriptFetchParameters::Type`, phase)
        index: HashMap<(StringID, u8, u8), usize>,
    }
    impl RequestedModules {
        fn keys(&self) -> &[StringID] {
            &self.keys
        }
        fn values(&self) -> &[FetchParameters] {
            &self.values
        }
        fn phases(&self) -> &[ModulePhase] {
            &self.phases
        }
        /// Returns `true` if `(key, type-of-value, phase)` was already present.
        fn insert_if_absent(
            &mut self,
            key: StringID,
            value: FetchParameters,
            phase: ModulePhase,
        ) -> bool {
            let index_key = (key, value.to_script_fetch_parameters_type(), phase as u8);
            if self.index.contains_key(&index_key) {
                return true;
            }
            self.index.insert(index_key, self.keys.len());
            self.keys.push(key);
            self.values.push(value);
            self.phases.push(phase);
            false
        }
    }

    pub struct ModuleInfo {
        /// all strings in wtf-8. index in hashmap = StringID
        // Keyed by content
        // directly (wyhash via bun_collections::HashMap) and keeps the parallel
        // buf/lens vectors for the on-wire format.
        strings_map: HashMap<Vec<u8>, u32>,
        strings_buf: Vec<u8>,
        strings_lens: Vec<u32>,
        requested_modules: RequestedModules,
        buffer: Vec<StringID>,
        record_kinds: Vec<RecordKind>,
        pub flags: Flags,
        exported_names: HashMap<StringID, ()>,
        pub finalized: bool,
    }

    impl ModuleInfo {
        pub fn create(loader: Loader) -> Box<Self> {
            Box::new(Self::init(loader))
        }
        fn init(loader: Loader) -> Self {
            Self {
                strings_map: HashMap::default(),
                strings_buf: Vec::new(),
                strings_lens: Vec::new(),
                requested_modules: RequestedModules::default(),
                buffer: Vec::new(),
                record_kinds: Vec::new(),
                flags: Flags {
                    loader,
                    ..Flags::default()
                },
                exported_names: HashMap::default(),
                finalized: false,
            }
        }
        pub fn as_deserialized(&self) -> ModuleInfoDeserialized<'_> {
            debug_assert!(self.finalized);
            ModuleInfoDeserialized {
                strings_buf: &self.strings_buf,
                strings_lens: &self.strings_lens,
                requested_modules_keys: self.requested_modules.keys(),
                requested_modules_values: self.requested_modules.values(),
                requested_modules_phases: self.requested_modules.phases(),
                buffer: &self.buffer,
                record_kinds: &self.record_kinds,
                flags: self.flags,
            }
        }

        fn add_record(&mut self, kind: RecordKind, data: &[StringID]) {
            debug_assert!(!self.finalized);
            debug_assert_eq!(data.len(), kind.len());
            self.record_kinds.push(kind);
            self.buffer.extend_from_slice(data);
        }
        pub(crate) fn add_import_info_single(
            &mut self,
            module_name: StringID,
            import_name: StringID,
            local_name: StringID,
            fetch_parameters: FetchParameters,
            only_used_as_type: bool,
        ) {
            self.add_record(
                if only_used_as_type {
                    RecordKind::ImportInfoSingleTypeScript
                } else {
                    RecordKind::ImportInfoSingle
                },
                &[
                    module_name,
                    import_name,
                    local_name,
                    StringID(fetch_parameters.0),
                ],
            );
        }
        pub(crate) fn add_import_info_namespace(
            &mut self,
            module_name: StringID,
            local_name: StringID,
            fetch_parameters: FetchParameters,
        ) {
            self.add_record(
                RecordKind::ImportInfoNamespace,
                &[
                    module_name,
                    StringID::STAR_NAMESPACE,
                    local_name,
                    StringID(fetch_parameters.0),
                ],
            );
        }
        pub(crate) fn add_import_info_namespace_defer(
            &mut self,
            module_name: StringID,
            local_name: StringID,
            fetch_parameters: FetchParameters,
        ) {
            self.add_record(
                RecordKind::ImportInfoNamespaceDefer,
                &[
                    module_name,
                    StringID::STAR_NAMESPACE,
                    local_name,
                    StringID(fetch_parameters.0),
                ],
            );
        }
        /// `import source local_name from "module_name"`.
        pub(crate) fn add_import_info_source(
            &mut self,
            module_name: StringID,
            local_name: StringID,
            fetch_parameters: FetchParameters,
        ) {
            self.add_record(
                RecordKind::ImportInfoSingle,
                &[
                    module_name,
                    StringID::STAR_SOURCE,
                    local_name,
                    StringID(fetch_parameters.0),
                ],
            );
        }
        pub(crate) fn add_export_info_indirect(
            &mut self,
            export_name: StringID,
            import_name: StringID,
            module_name: StringID,
            fetch_parameters: FetchParameters,
        ) {
            if self.has_or_add_exported_name(export_name) {
                return;
            } // a syntax error will be emitted later in this case
            self.add_record(
                RecordKind::ExportInfoIndirect,
                &[
                    export_name,
                    import_name,
                    module_name,
                    StringID(fetch_parameters.0),
                ],
            );
        }
        pub(crate) fn add_export_info_local(
            &mut self,
            export_name: StringID,
            local_name: StringID,
        ) {
            if self.has_or_add_exported_name(export_name) {
                return;
            } // a syntax error will be emitted later in this case
            self.add_record(
                RecordKind::ExportInfoLocal,
                &[
                    export_name,
                    local_name,
                    StringID(u32::MAX),
                    StringID(FetchParameters::None.0),
                ],
            );
        }
        pub(crate) fn add_export_info_namespace(
            &mut self,
            export_name: StringID,
            module_name: StringID,
            fetch_parameters: FetchParameters,
        ) {
            if self.has_or_add_exported_name(export_name) {
                return;
            } // a syntax error will be emitted later in this case
            self.add_record(
                RecordKind::ExportInfoNamespace,
                &[export_name, module_name, StringID(fetch_parameters.0)],
            );
        }
        pub(crate) fn add_export_info_star(
            &mut self,
            module_name: StringID,
            fetch_parameters: FetchParameters,
        ) {
            self.add_record(
                RecordKind::ExportInfoStar,
                &[module_name, StringID(fetch_parameters.0)],
            );
        }

        fn has_or_add_exported_name(&mut self, name: StringID) -> bool {
            self.exported_names.insert(name, ()).is_some()
        }

        /// The interned string table, `(buf, lens)`; usable before `finalize()`.
        pub fn strings(&self) -> (&[u8], &[u32]) {
            (&self.strings_buf, &self.strings_lens)
        }

        /// Rewrites interned strings in place (`None` keeps one); ids, and so every record, stay valid.
        pub fn rewrite_strings<'r>(&mut self, mut replace: impl FnMut(&[u8]) -> Option<&'r [u8]>) {
            debug_assert!(!self.finalized);
            let mut buf: Vec<u8> = Vec::new();
            let mut rewritten: Vec<(u32, &'r [u8])> = Vec::new();
            let mut offset = 0usize;
            for (index, len) in self.strings_lens.iter_mut().enumerate() {
                let start = offset;
                offset += *len as usize;
                let old = &self.strings_buf[start..offset];
                let Some(new) = replace(old) else {
                    if !rewritten.is_empty() {
                        buf.extend_from_slice(old);
                    }
                    continue;
                };
                if rewritten.is_empty() {
                    buf.reserve(self.strings_buf.len() + new.len());
                    buf.extend_from_slice(&self.strings_buf[..start]);
                }
                self.strings_map.remove(old);
                rewritten.push((index as u32, new));
                buf.extend_from_slice(new);
                *len = u32::try_from(new.len()).unwrap();
            }
            if rewritten.is_empty() {
                return;
            }
            self.strings_buf = buf;
            for (index, new) in rewritten {
                // Copied files with the same name and contents get the same path.
                if let Some(previous) = self.strings_map.insert(new.to_vec(), index) {
                    self.replace_specifier(StringID(previous), StringID(index));
                }
            }
        }

        fn replace_specifier(&mut self, from: StringID, to: StringID) {
            let mut old = core::mem::take(&mut self.requested_modules);
            for id in self.buffer.iter_mut().chain(&mut old.keys) {
                if *id == from {
                    *id = to;
                }
            }
            for ((&key, &value), &phase) in old.keys.iter().zip(&old.values).zip(&old.phases) {
                self.requested_modules.insert_if_absent(key, value, phase);
            }
        }

        pub fn str(&mut self, value: &[u8]) -> StringID {
            if let Some(&idx) = self.strings_map.get(value) {
                return StringID(idx);
            }
            let idx = u32::try_from(self.strings_lens.len()).unwrap();
            self.strings_buf.extend_from_slice(value);
            self.strings_lens.push(u32::try_from(value.len()).unwrap());
            // PERF: owned-key dupe; revisit with a raw-entry API.
            self.strings_map.insert(value.to_vec(), idx);
            StringID(idx)
        }

        /// What JSC makes of the attributes that `print_import_attributes` prints.
        pub(crate) fn fetch_parameters(
            &mut self,
            printed_type: Option<bun_ast::Loader>,
        ) -> FetchParameters {
            match printed_type {
                None => FetchParameters::None,
                Some(bun_ast::Loader::Json) => FetchParameters::Json,
                Some(loader) => {
                    FetchParameters::host_defined(self.str(loader.type_attribute().as_bytes()))
                }
            }
        }

        pub(crate) fn request_module(
            &mut self,
            import_record_path: StringID,
            fetch_parameters: FetchParameters,
        ) {
            // JSC dedupes by (specifier, ScriptFetchParameters::Type) per phase;
            // insert_if_absent mirrors that.
            self.requested_modules.insert_if_absent(
                import_record_path,
                fetch_parameters,
                ModulePhase::Evaluation,
            );
        }

        pub(crate) fn request_module_with_phase(
            &mut self,
            import_record_path: StringID,
            fetch_parameters: FetchParameters,
            phase: ModulePhase,
        ) {
            self.requested_modules
                .insert_if_absent(import_record_path, fetch_parameters, phase);
        }

        /// Appends `other`'s requested modules and import/export records to
        /// `self`, re-interning its strings. The bundler prints the part ranges
        /// of a chunk in parallel, each into its own `ModuleInfo`, then appends
        /// them to the chunk's `ModuleInfo` in output order, so the chunk's
        /// record lists its dependencies in the order JSC's parser would derive
        /// from the printed source. `loader` describes the destination
        /// module and is left alone.
        pub fn append(&mut self, other: &ModuleInfo) {
            debug_assert!(!self.finalized);
            debug_assert!(!other.finalized);

            let mut ids: Vec<StringID> = Vec::with_capacity(other.strings_lens.len());
            let mut offset = 0usize;
            for &len in other.strings_lens.iter() {
                let len = len as usize;
                ids.push(self.str(&other.strings_buf[offset..offset + len]));
                offset += len;
            }
            // Record slots also hold `STAR_DEFAULT` / `STAR_NAMESPACE`, the
            // `ExportInfoLocal` padding word, and bitcast `FetchParameters`
            // (a string ID for host-defined loaders, otherwise a sentinel);
            // everything that is not an index into `other`'s string table is
            // copied through unchanged.
            let map = |raw: u32| -> u32 { ids.get(raw as usize).map_or(raw, |id| id.0) };

            let (keys, values, phases) = (
                other.requested_modules.keys(),
                other.requested_modules.values(),
                other.requested_modules.phases(),
            );
            for ((&key, &value), &phase) in keys.iter().zip(values).zip(phases) {
                self.requested_modules.insert_if_absent(
                    StringID(map(key.0)),
                    FetchParameters(map(value.0)),
                    phase,
                );
            }

            let mut i = 0usize;
            for &kind in other.record_kinds.iter() {
                let data = &other.buffer[i..i + kind.len()];
                i += kind.len();
                // Same first-declaration-wins rule as `add_export_info_*`.
                if matches!(
                    kind,
                    RecordKind::ExportInfoIndirect
                        | RecordKind::ExportInfoLocal
                        | RecordKind::ExportInfoNamespace
                ) && self.has_or_add_exported_name(StringID(map(data[0].0)))
                {
                    continue;
                }
                self.record_kinds.push(kind);
                self.buffer
                    .extend(data.iter().map(|slot| StringID(map(slot.0))));
            }

            self.flags.contains_import_meta |= other.flags.contains_import_meta;
            self.flags.has_tla |= other.flags.has_tla;
        }

        /// find any exports marked as 'local' that are actually 'indirect' and fix them
        pub fn finalize(&mut self) {
            debug_assert!(!self.finalized);
            #[derive(Clone, Copy)]
            enum Imported {
                Namespace,
                Source,
                Single {
                    name: StringID,
                    record_kinds_idx: usize,
                },
            }
            #[derive(Clone, Copy)]
            struct LocalImport {
                module_name: StringID,
                fetch_parameters: StringID,
                imported: Imported,
            }
            let mut local_name_to_module_name: HashMap<StringID, LocalImport> = HashMap::default();
            {
                let mut i = 0usize;
                for (idx, &k) in self.record_kinds.iter().enumerate() {
                    if matches!(
                        k,
                        RecordKind::ImportInfoSingle | RecordKind::ImportInfoSingleTypeScript
                    ) {
                        local_name_to_module_name.insert(
                            self.buffer[i + 2],
                            LocalImport {
                                module_name: self.buffer[i],
                                fetch_parameters: self.buffer[i + 3],
                                imported: if self.buffer[i + 1] == StringID::STAR_SOURCE {
                                    Imported::Source
                                } else {
                                    Imported::Single {
                                        name: self.buffer[i + 1],
                                        record_kinds_idx: idx,
                                    }
                                },
                            },
                        );
                    } else if k == RecordKind::ImportInfoNamespace {
                        local_name_to_module_name.insert(
                            self.buffer[i + 2],
                            LocalImport {
                                module_name: self.buffer[i],
                                fetch_parameters: self.buffer[i + 3],
                                imported: Imported::Namespace,
                            },
                        );
                    }
                    i += k.len();
                }
            }
            {
                let mut i = 0usize;
                // Can't borrow self.record_kinds mutably while reading buffer; collect fixups.
                let mut ts_fixups: Vec<usize> = Vec::new();
                for k in self.record_kinds.iter_mut() {
                    let klen = k.len();
                    if *k == RecordKind::ExportInfoLocal {
                        if let Some(ip) =
                            local_name_to_module_name.get(&self.buffer[i + 1]).copied()
                        {
                            // `import * as z from M; export { z }` is a Namespace export per
                            // spec; encode it as indirect with import_name = STAR_NAMESPACE
                            // so the record stays the same length and toJSModuleRecord
                            // dispatches to addNamespaceExport.
                            *k = RecordKind::ExportInfoIndirect;
                            self.buffer[i + 1] = match ip.imported {
                                Imported::Namespace => StringID::STAR_NAMESPACE,
                                Imported::Source => StringID::STAR_SOURCE,
                                Imported::Single { name, .. } => name,
                            };
                            self.buffer[i + 2] = ip.module_name;
                            self.buffer[i + 3] = ip.fetch_parameters;
                            // In TypeScript, the re-exported import may target a type-only
                            // export that was elided. Convert the import to SingleTypeScript
                            // so JSC tolerates it being NotFound during linking.
                            if let Imported::Single {
                                record_kinds_idx, ..
                            } = ip.imported
                                && self.flags.loader.is_typescript()
                            {
                                ts_fixups.push(record_kinds_idx);
                            }
                        }
                    }
                    i += klen;
                }
                for idx in ts_fixups {
                    self.record_kinds[idx] = RecordKind::ImportInfoSingleTypeScript;
                }
            }
            self.finalized = true;
        }
    }
}

use bun_core::fmt::hex2_upper; // remaining `\xHH` site below
use bun_core::printer::{
    FIRST_ASCII, FIRST_HIGH_SURROGATE, LAST_ASCII, LAST_LOW_SURROGATE, bmp_escape,
    surrogate_pair_escape,
};

// Callers widen to i32 at the boundary.
// PERF: `ascii_only` is a *runtime* arg so the large
// callers (`write_pre_quoted_string_inner`, `estimate_length_for_utf8`) collapse to a
// single monomorphization instead of one per (ascii_only × quote_char × …) combo —
// see the comment on `write_pre_quoted_string`.
#[inline]
pub(crate) fn can_print_without_escape(c: i32, ascii_only: bool) -> bool {
    if c <= LAST_ASCII as i32 {
        c >= FIRST_ASCII as i32
            && c != i32::from(b'\\')
            && c != i32::from(b'"')
            && c != i32::from(b'\'')
            && c != i32::from(b'`')
            && c != i32::from(b'$')
    } else {
        !ascii_only
            && c != 0xFEFF
            && c != 0x2028
            && c != 0x2029
            && (c < FIRST_HIGH_SURROGATE as i32 || c > LAST_LOW_SURROGATE as i32)
    }
}

const INDENTATION_SPACE_BUF: [u8; 128] = [b' '; 128];
const INDENTATION_TAB_BUF: [u8; 128] = [b'\t'; 128];

pub(crate) fn best_quote_char_for_string<T>(str: &[T], allow_backtick: bool) -> u8
where
    T: Copy + Into<u32>,
{
    let mut single_cost: usize = 0;
    let mut double_cost: usize = 0;
    let mut backtick_cost: usize = 0;
    let mut i: usize = 0;
    let n = str.len().min(1024);
    while i < n {
        // Loop invariant `i < n ≤ str.len()`; LLVM elides the bounds check.
        match str[i].into() {
            0x27 /* ' */ => single_cost += 1,
            0x22 /* " */ => double_cost += 1,
            0x60 /* ` */ => backtick_cost += 1,
            0x0A /* \n */ => {
                single_cost += 1;
                double_cost += 1;
            }
            0x5C /* \\ */ => {
                i += 1;
            }
            0x24 /* $ */ => {
                if i + 1 < str.len() && str[i + 1].into() == u32::from(b'{') {
                    backtick_cost += 1;
                }
            }
            _ => {}
        }
        i += 1;
    }

    if allow_backtick && backtick_cost < single_cost.min(double_cost) {
        return b'`';
    }
    if single_cost < double_cost {
        return b'\'';
    }
    b'"'
}

/// The quote in which `text` is printed as it is.
fn quote_for_short_plain_text(text: &[u8]) -> Option<u8> {
    static IS_PLAIN: [bool; 256] = {
        let mut table = [false; 256];
        let mut c = b' ';
        while c <= b'~' {
            table[c as usize] = !matches!(c, b'"' | b'\'' | b'\\' | b'<');
            c += 1;
        }
        table
    };
    const MAX_LEN: usize = 256;
    if text.len() > MAX_LEN {
        return None;
    }
    let (mut has_double, mut has_single) = (false, false);
    for (i, &c) in text.iter().enumerate() {
        if IS_PLAIN[usize::from(c)] {
            continue;
        }
        match text[i..] {
            [b'"', ..] if !has_single => has_double = true,
            [b'\'', ..] if !has_double => has_single = true,
            // "</script" can need an escape
            [b'<', b'/', b's' | b'S', b'c' | b'C', ..] => return None,
            [b'<', ..] => {}
            _ => return None,
        }
    }
    Some(if has_double { b'\'' } else { b'"' })
}

#[derive(Clone, Copy)]
pub struct Whitespacer {
    pub normal: &'static [u8],
    pub minify: &'static [u8],
}

// NOTE: `Whitespacer` has no `append`: `const fn` can't concatenate
// `&'static [u8]` at compile time without
// `const_format::concatcp!` at the call site, and a runtime no-op stub would
// silently emit wrong bytes. Callers must inline the concatenated literals
// (see e.g. SExportStar) instead of calling `.append()`.

#[doc(hidden)]
pub const fn _ws_minify_len(s: &[u8]) -> usize {
    let mut n = 0;
    let mut i = 0;
    while i < s.len() {
        if s[i] != b' ' {
            n += 1;
        }
        i += 1;
    }
    n
}

#[doc(hidden)]
pub const fn _ws_minify<const N: usize>(s: &[u8]) -> [u8; N] {
    let mut out = [0u8; N];
    let mut i = 0;
    let mut j = 0;
    while i < s.len() {
        if s[i] != b' ' {
            out[j] = s[i];
            j += 1;
        }
        i += 1;
    }
    out
}

/// Compile-time helper: produce a `Whitespacer` whose `.minify` strips spaces.
#[macro_export]
macro_rules! ws {
    ($s:expr) => {{
        const NORMAL: &'static [u8] = $s;
        const N: usize = $crate::_ws_minify_len(NORMAL);
        const MINIFY: [u8; N] = $crate::_ws_minify::<N>(NORMAL);
        $crate::Whitespacer {
            normal: NORMAL,
            minify: &MINIFY,
        }
    }};
}

pub mod keep_names;

// PERF: `ascii_only`/`quote_char` are runtime args — collapses
// the monomorphization fan-out; the inner branches are cheap and well-predicted.

/// Thin const-generic facade kept for source-stable call sites (and external
/// callers in other crates that pass literal const args). It forwards to the
/// single non-generic-over-(quote/ascii/json) [`write_pre_quoted_string_inner`]
/// so the large escaping loop is monomorphized once per `(W, ENCODING)` instead
/// of once per `(W, QUOTE_CHAR, ASCII_ONLY, JSON, ENCODING)` — that fan-out was a
/// meaningful slice of this crate's `.text`. `#[inline]` so the wrapper itself
/// (a single tail call) costs nothing.
#[inline]
pub fn write_pre_quoted_string<
    W,
    const QUOTE_CHAR: u8,
    const ASCII_ONLY: bool,
    const JSON: bool,
    const ENCODING: Encoding,
>(
    text_in: &[u8],
    writer: &mut W,
) -> crate::Result<()>
where
    W: Write + ?Sized,
{
    write_pre_quoted_string_inner::<W, ENCODING, false>(
        text_in,
        writer,
        QUOTE_CHAR,
        ASCII_ONLY,
        JSON,
        NotUtf8::Replace,
    )
}

/// What becomes of bytes that are not UTF-8.
#[derive(Clone, Copy)]
pub enum NotUtf8 {
    /// One U+FFFD for as many bytes as `TextDecoder` takes.
    Replace,
    /// For a file of the user's that is written back.
    Keep,
}

/// `quote_char` / `ascii_only` / `json` are runtime args (were `const`): the
/// branches on them are cheap and well-predicted, and collapsing the
/// monomorphizations keeps the hot transpile pages dense (see the facade above).
/// `ENCODING` stays `const` — it changes the code-unit indexing structure of the
/// loop, so a per-encoding copy is genuinely different code.
#[inline(never)]
pub fn write_pre_quoted_string_inner<W, const ENCODING: Encoding, const INLINE_SCRIPT: bool>(
    text_in: &[u8],
    writer: &mut W,
    quote_char: u8,
    ascii_only: bool,
    json: bool,
    not_utf8: NotUtf8,
) -> crate::Result<()>
where
    W: Write + ?Sized,
{
    debug_assert!(
        !(json && quote_char != b'"'),
        "for json, quote_char must be '\"'"
    );

    // this is a large hot-path function; logic is ported 1:1 but the
    // utf16 path needs &[u16] handling.
    let text = text_in;
    let mut i: usize = 0;
    let n: usize = match ENCODING {
        Encoding::Utf16 => text.len() / 2,
        _ => text.len(),
    };

    macro_rules! code_unit_at {
        ($idx:expr) => {
            match ENCODING {
                Encoding::Utf16 => {
                    let lo = text[$idx * 2];
                    let hi = text[$idx * 2 + 1];
                    u16::from_le_bytes([lo, hi]) as i32
                }
                _ => text[$idx] as i32,
            }
        };
    }

    while i < n {
        let width: u8 = match ENCODING {
            Encoding::Latin1 | Encoding::Ascii => 1,
            Encoding::Utf8 => strings::wtf8_byte_sequence_length_with_invalid(text[i]),
            Encoding::Utf16 => 1,
        };
        let clamped_width = (width as usize).min(n.saturating_sub(i));
        let c: i32 = match ENCODING {
            Encoding::Utf8 => {
                let bytes: [u8; 4] = match clamped_width {
                    1 => [text[i], 0, 0, 0],
                    2 => [text[i], text[i + 1], 0, 0],
                    3 => [text[i], text[i + 1], text[i + 2], 0],
                    4 => [text[i], text[i + 1], text[i + 2], text[i + 3]],
                    _ => unreachable!(),
                };
                let c = strings::decode_wtf8_rune_t::<i32>(bytes, width, -1);
                if c < 0 || (c > 0x7F && width == 1) {
                    let len = usize::from(strings::utf8_codepoint_with_fffd(&text[i..]).len);
                    writer.write_all(match not_utf8 {
                        NotUtf8::Keep => &text[i..i + len],
                        NotUtf8::Replace if ascii_only => b"\\uFFFD",
                        NotUtf8::Replace => "\u{FFFD}".as_bytes(),
                    })?;
                    i += len;
                    continue;
                }
                c
            }
            Encoding::Ascii => {
                debug_assert!(text[i] <= 0x7F);
                text[i] as i32
            }
            Encoding::Latin1 => text[i] as i32,
            Encoding::Utf16 => {
                // TODO: if this is a part of a surrogate pair, we could parse the whole codepoint in order
                // to emit it as a single \u{result} rather than two paired \uLOW\uHIGH.
                // eg: "\u{10334}" will convert to "𐌴" without this.
                code_unit_at!(i)
            }
        };

        if can_print_without_escape(c, ascii_only) {
            match ENCODING {
                Encoding::Ascii | Encoding::Utf8 => {
                    let remain = &text[i + clamped_width..];
                    if let Some(j) =
                        strings::index_of_needs_escape_for_java_script_string(remain, quote_char)
                    {
                        let j = j as usize;
                        writer.write_all(&text[i..i + clamped_width + j])?;
                        i += clamped_width + j;
                    } else {
                        writer.write_all(&text[i..])?;
                        break;
                    }
                }
                Encoding::Utf16 if c < 0x80 => {
                    // Avoid generating the sequence "</script" in JS code
                    if INLINE_SCRIPT
                        && c == i32::from(b'/')
                        && i >= 1
                        && code_unit_at!(i - 1) == i32::from(b'<')
                        && i + 6 < n
                        && (0..6)
                            .all(|j| code_unit_at!(i + 1 + j) | 0x20 == i32::from(b"script"[j]))
                    {
                        writer.write_all(b"\\")?;
                    }
                    writer.write_all(&[c as u8])?;
                    i += 1;
                }
                Encoding::Latin1 | Encoding::Utf16 => {
                    let mut codepoint_bytes = [0u8; 4];
                    let codepoint_len = strings::encode_wtf8_rune(&mut codepoint_bytes, c as u32);
                    writer.write_all(&codepoint_bytes[..codepoint_len])?;
                    i += clamped_width;
                }
            }
            continue;
        }
        match c {
            0x07 => {
                writer.write_all(if json { b"\\u0007" } else { b"\\x07" })?;
                i += 1;
            }
            0x08 => {
                writer.write_all(b"\\b")?;
                i += 1;
            }
            0x0C => {
                writer.write_all(b"\\f")?;
                i += 1;
            }
            0x0A => {
                if quote_char == b'`' {
                    writer.write_all(b"\n")?;
                } else {
                    writer.write_all(b"\\n")?;
                }
                i += 1;
            }
            0x0D => {
                writer.write_all(b"\\r")?;
                i += 1;
            }
            // \v
            0x0B => {
                writer.write_all(if json { b"\\u000B" } else { b"\\v" })?;
                i += 1;
            }
            // "\\"
            0x5C => {
                writer.write_all(b"\\\\")?;
                i += 1;
            }
            0x22 => {
                if quote_char == b'"' {
                    writer.write_all(b"\\\"")?;
                } else {
                    writer.write_all(b"\"")?;
                }
                i += 1;
            }
            0x27 => {
                if quote_char == b'\'' {
                    writer.write_all(b"\\'")?;
                } else {
                    writer.write_all(b"'")?;
                }
                i += 1;
            }
            0x60 => {
                if quote_char == b'`' {
                    writer.write_all(b"\\`")?;
                } else {
                    writer.write_all(b"`")?;
                }
                i += 1;
            }
            0x24 => {
                if quote_char == b'`' {
                    let next = if i + clamped_width < n {
                        Some(code_unit_at!(i + clamped_width))
                    } else {
                        None
                    };
                    if next == Some(b'{' as i32) {
                        writer.write_all(b"\\$")?;
                    } else {
                        writer.write_all(b"$")?;
                    }
                } else {
                    writer.write_all(b"$")?;
                }
                i += 1;
            }
            0x09 => {
                if quote_char == b'`' {
                    writer.write_all(b"\t")?;
                } else {
                    writer.write_all(b"\\t")?;
                }
                i += 1;
            }
            _ => {
                i += width as usize;

                if c <= 0xFF && !json {
                    let h = hex2_upper(c as u8);
                    writer.write_all(&[b'\\', b'x', h[0], h[1]])?;
                } else if c <= 0xFFFF {
                    writer.write_all(&bmp_escape(c as u32))?;
                } else {
                    writer.write_all(&surrogate_pair_escape(c as u32))?;
                }
            }
        }
    }
    Ok(())
}

pub fn quote_for_json(
    text: &[u8],
    bytes: &mut MutableString,
    ascii_only: bool,
) -> crate::Result<()> {
    // `ascii_only` is threaded at runtime so
    // the heavy escaper isn't monomorphized per ascii_only/quote-char combo.
    //
    // Heuristic reservation (~12.5% slack) instead of `estimate_length_for_utf8`,
    // which would do a full SIMD scan + per-escape rune decode over `text` just
    // to size the buffer — the same work `write_pre_quoted_string_inner` repeats
    // immediately below. Tab-indented JS (e.g. three.js) has ~9.4% of bytes
    // needing 2-byte escapes (tabs + newlines + quotes/backslashes), so 6.25%
    // slack would under-shoot and force a 2x doubling memcpy of the whole
    // source. The writer still grows on demand if this under-shoots.
    bytes.grow_if_needed(text.len() + (text.len() >> 3) + 8)?;
    bytes.append_char(b'"');
    write_pre_quoted_string_inner::<_, { Encoding::Utf8 }, false>(
        text,
        bytes,
        b'"',
        ascii_only,
        true,
        NotUtf8::Replace,
    )?;
    bytes.append_char(b'"');
    Ok(())
}

pub fn write_json_string<W: Write + ?Sized, const ENCODING: Encoding>(
    input: &[u8],
    writer: &mut W,
) -> crate::Result<()> {
    writer.write_all(b"\"")?;
    write_pre_quoted_string_inner::<_, ENCODING, false>(
        input,
        writer,
        b'"',
        /* ascii_only */ false,
        /* json */ true,
        NotUtf8::Replace,
    )?;
    writer.write_all(b"\"")?;
    Ok(())
}

// ───────────────────────────────────────────────────────────────────────────
// SourceMapHandler / Options — gated on bun_sourcemap::Chunk::Builder and the
// real bun_js_parser::{runtime, Ast::*} surface.
// ───────────────────────────────────────────────────────────────────────────
pub type SourceMapHandler<'a> = &'a dyn OnSourceMapChunk;

pub trait OnSourceMapChunk {
    /// `output` holds the printed code.
    fn on_source_map_chunk(
        &self,
        chunk: SourceMap::Chunk,
        source: &bun_ast::Source,
        output: &mut MutableString,
        module_info: Option<&analyze_transpiled_module::ModuleInfo>,
        coverage: Option<&bun_ast::coverage::PlacedInText>,
    ) -> crate::Result<()>;

    /// Only asked for with `Options::full_source_map`.
    fn input_source_map(&self) -> Option<&SourceMap::InputSourceMap> {
        None
    }
}

impl OnSourceMapChunk for core::cell::Cell<Option<SourceMap::Chunk>> {
    fn on_source_map_chunk(
        &self,
        chunk: SourceMap::Chunk,
        _: &bun_ast::Source,
        _: &mut MutableString,
        _: Option<&analyze_transpiled_module::ModuleInfo>,
        _: Option<&bun_ast::coverage::PlacedInText>,
    ) -> crate::Result<()> {
        self.set(Some(chunk));
        Ok(())
    }
}

// ───────────────────────────────────────────────────────────────────────────
// Options
// ───────────────────────────────────────────────────────────────────────────
use js_ast::{CommonJSNamedExports, TsEnumsMap};

/// Where hmr-module.ts gets the bytes of a WebAssembly file.
pub enum DevServerWasmFile {
    Fetched,
    OnDisk,
    Base64(Vec<u8>),
}

pub struct Options<'a> {
    pub bundling: bool,
    pub to_commonjs_ref: Ref,
    pub to_esm_ref: Ref,
    pub import_once_ref: Ref,
    /// `__preload`: when set, an `import()` of a chunk is printed as `(__preload(chunkId), import(path))`.
    pub module_preload_ref: Ref,
    pub require_ref: Option<Ref>,
    pub import_meta_ref: Ref,
    /// It's a syntax error in CommonJS.
    pub import_meta_is_empty: bool,
    pub hmr_ref: Ref,
    pub indent: Indentation,
    // allocator dropped — global mimalloc (this is an AST crate but Options.allocator is the global default)
    pub source_map_handler: Option<SourceMapHandler<'a>>,
    /// `print_ast` hands `source_map_handler` an `InternalSourceMap` whatever the platform.
    pub internal_source_map: bool,
    /// The source map is for other tools, so it also has the original names.
    pub full_source_map: bool,
    pub line_limit: LineLimit<'a>,
    pub input_source_map: Option<&'a SourceMap::InputSourceMap>,
    pub trivia: &'a Trivia<'a>,
    pub target: bun_ast::Target,

    pub module_info: Option<&'a mut analyze_transpiled_module::ModuleInfo>,
    pub input_files_for_dev_server: Option<&'a [bun_ast::Source<'a>]>,
    pub wasm_file_for_dev_server: Option<DevServerWasmFile>,
    pub input_loader: Option<bun_ast::Loader>,

    /// Borrowed from `BundledAst.commonjs_named_exports`; the printer only
    /// reads from it.
    pub commonjs_named_exports: Option<&'a CommonJSNamedExports>,
    pub commonjs_named_exports_deoptimized: bool,
    pub commonjs_module_exports_assigned_deoptimized: bool,
    pub commonjs_named_exports_ref: Ref,
    pub commonjs_module_ref: Ref,

    pub minify_whitespace: bool,
    pub minify_identifiers: bool,
    pub minify_syntax: bool,
    pub minify_restructure: bool,
    pub print_dce_annotations: bool,
    /// For `bun pm diff`: drop the quotes and parentheses that the source did not need.
    pub normalize: bool,
    /// Never print `</script`, so that the code can be put in an HTML file.
    pub inline_script: bool,
    pub coverage: Option<&'a mut bun_ast::coverage::PlacedInText>,

    pub inline_require_and_import_errors: bool,
    /// A bundler renamer named every symbol. Those renamers reserve `NaN`,
    /// `Infinity` and `undefined`, so the printer may emit those globals as
    /// bare identifiers without a user binding shadowing them.
    pub has_run_symbol_renamer: bool,

    pub require_or_import_meta_source: Option<&'a dyn RequireOrImportMetaSource>,

    /// Module type of the file being printed. `Esm` prints `__toESM(.., 1)`, which ignores `__esModule`.
    pub input_module_type: bundle_opts::ModuleType,
    pub module_type: bundle_opts::Format,

    /// Used for cross-module inlining of import items. `Some` turns `late_fold` on.
    pub const_values: Option<&'a js_ast::ConstValuesMap>,
    pub keep_names: bool,
    /// See `searches_for_plugin_frame`.
    pub hides_plugin_frames: Option<&'a dyn Fn() -> bool>,
    /// Borrowed from `LinkerGraph.ts_enums` (one shared map for the whole
    /// bundle); the printer only reads from it.
    pub ts_enums: Option<&'a TsEnumsMap>,
    /// Borrowed from `LinkerGraph.import_member_bindings`: `X.name` property
    /// reads the linker bound straight to an export (see `E::Dot::is_import_property_use`).
    pub import_member_bindings: Option<&'a js_ast::ast_result::ImportMemberBindings>,
    /// Some `import()` / `require()` in this file reads through import items,
    /// so a pattern may bind one (see `Symbol::is_bound_import_item`).
    pub has_dynamic_import_items: bool,
    pub has_deferred_requires: bool,

    // If we're writing out a source map, this table of line start indices lets
    // us do binary search on to figure out what line a given AST node came from
    /// Borrowed from `LinkerGraph.files[i].line_offset_table`. The same
    /// source can print into multiple part-ranges/chunks, so the table must
    /// not be consumed. `get_source_map_builder` moves the borrow into the
    /// builder as `LineOffsetTables::Borrowed`.
    pub line_offset_tables: Option<&'a SourceMap::line_offset_table::List<bun_alloc::AstAlloc>>,

    pub mangled_props: Option<&'a crate::MangledProps>,
}

impl<'a> Options<'a> {
    pub(crate) fn require_or_import_meta_for_source(
        &self,
        id: u32,
        was_unwrapped_require: bool,
    ) -> RequireOrImportMeta {
        match self.require_or_import_meta_source {
            Some(source) => source.require_or_import_meta_for_source(id, was_unwrapped_require),
            None => RequireOrImportMeta::default(),
        }
    }
}

impl<'a> Default for Options<'a> {
    fn default() -> Self {
        Self {
            bundling: false,
            to_commonjs_ref: Ref::NONE,
            to_esm_ref: Ref::NONE,
            import_once_ref: Ref::NONE,
            module_preload_ref: Ref::NONE,
            require_ref: None,
            import_meta_ref: Ref::NONE,
            import_meta_is_empty: false,
            hmr_ref: Ref::NONE,
            indent: Indentation::default(),
            source_map_handler: None,
            internal_source_map: false,
            full_source_map: false,
            line_limit: LineLimit::default(),
            input_source_map: None,
            trivia: &Trivia::EMPTY,
            target: bun_ast::Target::Browser,
            module_info: None,
            input_files_for_dev_server: None,
            wasm_file_for_dev_server: None,
            input_loader: None,
            commonjs_named_exports: None,
            commonjs_named_exports_deoptimized: false,
            commonjs_module_exports_assigned_deoptimized: false,
            commonjs_named_exports_ref: Ref::NONE,
            commonjs_module_ref: Ref::NONE,
            minify_whitespace: false,
            minify_identifiers: false,
            minify_syntax: false,
            minify_restructure: false,
            print_dce_annotations: true,
            normalize: false,
            inline_script: false,
            coverage: None,
            inline_require_and_import_errors: true,
            has_run_symbol_renamer: false,
            require_or_import_meta_source: None,
            input_module_type: bundle_opts::ModuleType::Unknown,
            module_type: bundle_opts::Format::Esm,
            const_values: None,
            keep_names: false,
            hides_plugin_frames: None,
            ts_enums: None,
            import_member_bindings: None,
            has_dynamic_import_items: false,
            has_deferred_requires: false,
            line_offset_tables: None,
            mangled_props: None,
        }
    }
}

use bun_ast::{Indentation, IndentationCharacter};

// `is_export` gates whether printing a binding also records an export entry
// in ModuleInfo.
#[derive(Clone, Copy, Default)]
pub struct TopLevelAndIsExport {
    pub is_export: bool,
}

/// Downstream-compat: `print_json` callers pass this. Only the fields any caller actually sets are surfaced
/// here and forwarded into `Options { .. }` inside `print_json`.
#[derive(Clone, Copy, Default)]
pub struct PrintJsonOptions<'a> {
    pub indent: Indentation,
    pub mangled_props: Option<&'a MangledProps>,
    pub minify_whitespace: bool,
}

// `print_json` lives below the `Printer` impl (after `__gated_printer`) so it
// can name `Printer` directly; see the bottom of this file.

// ───────────────────────────────────────────────────────────────────────────
// RequireOrImportMeta
// ───────────────────────────────────────────────────────────────────────────

#[derive(Clone, Copy, Default)]
pub struct RequireOrImportMeta {
    // CommonJS files will return the "require_*" wrapper function and an invalid
    // exports object reference. Lazily-initialized ESM files will return the
    // "init_*" wrapper function and the exports object for that file.
    pub wrapper_ref: Ref,
    pub exports_ref: Ref,
    pub is_wrapper_async: bool,
    pub was_unwrapped_require: bool,
}

pub trait RequireOrImportMetaSource {
    fn require_or_import_meta_for_source(
        &self,
        id: u32,
        was_unwrapped_require: bool,
    ) -> RequireOrImportMeta;
}

fn is_identifier_or_numeric_constant_or_property_access(expr: &js_ast::Expr) -> bool {
    use js_ast::ExprData;
    match &expr.data {
        ExprData::EIdentifier(_) | ExprData::EDot(_) | ExprData::EIndex(_) => true,
        // Visit-pass rewrites that print as an identifier or property access.
        ExprData::EImportIdentifier(_)
        | ExprData::ECommonjsExportIdentifier(_)
        | ExprData::ESpecial(_)
        | ExprData::ERequireCallTarget
        | ExprData::ERequireResolveCallTarget
        | ExprData::ERequireMain
        | ExprData::EImportMeta(_)
        | ExprData::EImportMetaMain(_)
        | ExprData::EUndefined(_) => true,
        ExprData::EInlinedEnum(e) => is_identifier_or_numeric_constant_or_property_access(&e.value),
        ExprData::ENumber(e) => e.value().is_infinite() || e.value().is_nan(),
        _ => false,
    }
}

pub enum PrintResult {
    Result(PrintResultSuccess),
    Err(crate::Error),
}

#[derive(Default)]
pub struct PrintResultSuccess {
    pub code: Box<[u8]>,
    /// `keep_names`: the statements that name the top-level functions of `code`.
    pub function_names: Box<[u8]>,
    pub source_map: Option<SourceMap::Chunk>,
}

// do not make this a packed struct
// stage1 compiler bug:
// > /optional-chain-with-function.js: Evaluation failed: TypeError: (intermediate value) is not a function
// this test failure was caused by the packed struct implementation
#[derive(enumset::EnumSetType)]
pub enum ExprFlag {
    IsNewTarget,
    ForbidIn,
    HasNonOptionalChainParent,
    ExprResultIsUnused,
    IsFollowedByOf,
    IsPropertyAccessTarget,
    /// `late_fold` has seen this operand already.
    ParentWasUnaryOrBinaryOrIfTest,
    DidKeepName,
}

pub(crate) type ExprFlagSet = enumset::EnumSet<ExprFlag>;

impl ExprFlag {
    const ENDS_OPTIONAL_CHAIN: ExprFlagSet =
        enumset::enum_set!(ExprFlag::IsNewTarget | ExprFlag::HasNonOptionalChainParent);

    #[inline]
    pub(crate) fn none() -> ExprFlagSet {
        ExprFlagSet::empty()
    }
    #[inline]
    pub(crate) fn is_new_target() -> ExprFlagSet {
        ExprFlag::IsNewTarget.into()
    }
    #[inline]
    pub(crate) fn has_non_optional_chain_parent() -> ExprFlagSet {
        ExprFlag::HasNonOptionalChainParent.into()
    }
    #[inline]
    pub(crate) fn expr_result_is_unused() -> ExprFlagSet {
        ExprFlag::ExprResultIsUnused.into()
    }
    #[inline]
    pub(crate) fn is_followed_by_of() -> ExprFlagSet {
        ExprFlag::IsFollowedByOf.into()
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum ClauseItemAs {
    Import,
    Var,
    Export,
    ExportFrom,
}

// ───────────────────────────────────────────────────────────────────────────
// Printer (NewPrinter) — the impl body is the bulk of this crate and touches
// nearly every bun_js_parser AST node type.
// ───────────────────────────────────────────────────────────────────────────
pub(crate) mod __gated_printer {
    use super::*;
    use bun_ast::ImportRecordTag;
    use bun_ast::coverage::{Event, Place};
    use js_ast::binding::{Binding, Data as BindingData};
    use js_ast::expr::{Data as ExprData, Expr};
    use js_ast::op::{Level, Op as OpInfo};
    use js_ast::stmt::{Data as StmtData, Stmt, Tag as StmtTag};
    use js_ast::{b as B, e as E, g as G, op as Op, s as S};

    // ──────────────────────────────────────────────────────────────────────────
    // Local helpers — bridge gaps between the printer and the
    // lower-tier crate API surface without editing those crates.
    // ──────────────────────────────────────────────────────────────────────────

    /// Re-borrow an arena-owned `StoreSlice<T>` for the print pass. Kept as a
    /// free fn (vs. calling `.slice()` inline); the printer only ever reads these.
    #[inline(always)]
    pub(crate) fn slice_of<'a, T>(p: js_ast::StoreSlice<T>) -> &'a [T] {
        p.slice()
    }
    /// `EnumSet<T>` field-style mutation helper.
    #[inline(always)]
    fn set_flag<T: enumset::EnumSetType>(set: &mut enumset::EnumSet<T>, flag: T, on: bool) {
        if on {
            set.insert(flag);
        } else {
            set.remove(flag);
        }
    }

    fn binds_namespace(s: &S::Import, record: &ImportRecord) -> bool {
        !s.star_name_loc.is_empty()
            || (record.flags).contains(ImportRecordFlags::CONTAINS_IMPORT_STAR)
    }

    #[derive(Clone, Copy, PartialEq, Eq)]
    pub(crate) enum Dialect {
        Js,
        /// For Bun itself, which loads the text as Latin-1: identifiers and strings are ASCII.
        BunJs,
        Json,
    }

    pub(crate) struct Printer<'a, W> {
        pub(crate) dialect: Dialect,
        pub(crate) generate_source_map: bool,

        pub(crate) import_records: &'a [ImportRecord<'a>],

        pub(crate) needs_semicolon: bool,
        pub(crate) stmt_start: i32,
        pub(crate) options: Options<'a>,
        pub(crate) export_default_start: i32,
        pub(crate) arrow_expr_start: i32,
        pub(crate) for_init_start: i32,
        pub(crate) prev_op: Op::Code,
        pub(crate) prev_op_end: i32,
        pub(crate) prev_num_end: i32,
        pub(crate) need_space_before_identifier: i32,
        pub(crate) with_nesting: u32,
        pub(crate) declares_nan: core::cell::OnceCell<bool>,
        pub(crate) declares_undefined: core::cell::OnceCell<bool>,
        pub(crate) writer: W,

        pub(crate) renamer: rename::Renamer<'a>,
        pub(crate) prev_stmt_tag: StmtTag,
        pub(crate) line_start: crate::line_limit::LineStart,
        pub(crate) source_map_builder: SourceMap::chunk::Builder<'a>,

        pub(crate) temporary_bindings: Vec<B::Property>,

        pub(crate) binary_expression_stack: Vec<BinaryExpressionVisitor<'a>>,

        pub(crate) stack_check: bun_core::StackCheck,
        pub(crate) stack_overflowed: bool,
        pub(crate) assignment_to_macro_result: Option<bun_ast::Loc>,
        /// For the anonymous function or class that is printed next. See `keep_names.rs`.
        pub(crate) name_to_keep: Option<&'a [u8]>,
        pub(crate) shadows_naming_global: bool,
        /// In the parameters or the body of a function of the source. The wrapper of a module has no location and no name.
        pub(crate) is_in_function: bool,
        /// Where in the output the body of the innermost function starts, if that is a method.
        pub(crate) method_body_start: Option<usize>,
        pub(crate) is_in_class: bool,

        pub(crate) was_lazy_export: bool,
        /// Only for [`Dialect::BunJs`].
        pub(crate) module_info: Option<&'a mut analyze_transpiled_module::ModuleInfo>,

        /// Arena for transient allocations during printing (rope flattening,
        /// UTF-16→UTF-8 transcoding).
        pub(crate) bump: &'a bun_alloc::Arena,
    }

    /// The handling of binary expressions is convoluted because we're using
    /// iteration on the heap instead of recursion on the call stack to avoid
    /// stack overflow for deeply-nested ASTs. See the comments for the similar
    /// code in the JavaScript parser for details.
    pub(crate) struct BinaryExpressionVisitor<'ast> {
        // Inputs
        // A StoreRef so the
        // visitor stack can outlive the by-value `Expr` argument to `print_expr`.
        pub(crate) e: js_ast::StoreRef<E::Binary>,
        _phantom: core::marker::PhantomData<&'ast ()>,
        pub(crate) level: Level,
        pub(crate) flags: ExprFlagSet,

        // Input for visiting the left child
        pub(crate) left_level: Level,
        pub(crate) left_flags: ExprFlagSet,

        // "Local variables" passed from "checkAndPrepare" to "visitRightAndFinish"
        pub(crate) entry: &'static OpInfo,
        pub(crate) wrap: bool,
        pub(crate) right_level: Level,
    }

    // No `Default` impl: every construction
    // site builds the visitor with all fields explicit.

    // ───────────────────────────────────────────────────────────────────────────
    // Printer methods
    // ───────────────────────────────────────────────────────────────────────────

    impl<'a, W> Printer<'a, W>
    where
        W: WriterTrait,
    {
        /// When Printer is used as a io.Writer, this represents it's error type, aka nothing.
        // Inherent associated types are unstable; callers can name
        // `core::convert::Infallible` directly.

        /// Reborrow the optional `ModuleInfo` for the duration of `&mut self`.
        /// Callers that need to interleave other calls on `self` (e.g.
        /// `name_for_symbol`) must fetch those values *before* calling this, then
        /// re-call `module_info()` — see PORTING.md §Forbidden re: lifetime-extend.
        #[inline]
        fn module_info(&mut self) -> Option<&mut analyze_transpiled_module::ModuleInfo> {
            self.module_info.as_deref_mut()
        }

        // BinaryExpressionVisitor::checkAndPrepare
        fn binary_check_and_prepare(&mut self, v: &mut BinaryExpressionVisitor<'a>) -> bool {
            let e = v.e;

            if e.op == Op::Code::BinComma && e.left.as_count().is_some() {
                let (data, loc) = (ExprData::EBinary(e), bun_ast::Loc::EMPTY);
                self.print_counted(Expr { data, loc }, v.level, v.flags);
                return false;
            }

            let entry: &'static OpInfo = Op::TABLE.get_ptr_const(e.op);
            let e_level = entry.level;
            v.entry = entry;
            v.wrap = v.level.gte(e_level)
                || (e.op == Op::Code::BinIn && v.flags.contains(ExprFlag::ForbidIn));

            // Destructuring assignments must be parenthesized
            let n = self.writer.written();
            if n == self.stmt_start || n == self.arrow_expr_start {
                if let ExprData::EObject(_) = e.left.data {
                    v.wrap = true;
                }
            }

            if v.wrap {
                self.print(b"(");
                // Not needed, but libraries find a match in the "return ((" of `fn.toString()`.
                v.flags.insert(ExprFlag::ForbidIn);
            }

            v.left_level = e_level.sub(1);
            v.right_level = e_level.sub(1);

            if Op::Code::is_right_associative(e.op) {
                v.left_level = e_level;
            }

            if Op::Code::is_left_associative(e.op) {
                v.right_level = e_level;
            }

            match e.op {
                // "??" can't directly contain "||" or "&&" without being wrapped in parentheses
                Op::Code::BinNullishCoalescing => {
                    if let ExprData::EBinary(left) = &e.left.without_counters().data {
                        if matches!(left.op, Op::Code::BinLogicalAnd | Op::Code::BinLogicalOr) {
                            v.left_level = Level::Prefix;
                        }
                    }
                    if let ExprData::EBinary(right) = &e.right.without_counters().data {
                        if matches!(right.op, Op::Code::BinLogicalAnd | Op::Code::BinLogicalOr) {
                            v.right_level = Level::Prefix;
                        }
                    }
                }
                // "**" can't contain a unary expression, which is also how "-1", "!0" and "void 0" print
                Op::Code::BinPow => {
                    if !matches!(&e.left.data, ExprData::EUnary(left) if Op::Code::unary_assign_target(left.op) != js_ast::AssignTarget::None)
                    {
                        v.left_level = Level::Prefix;
                    }
                }
                _ => {}
            }

            // Special-case "#foo in bar"
            if let ExprData::EPrivateIdentifier(private) = &e.left.data
                && e.op == Op::Code::BinIn
            {
                let name = self.name_for_symbol(private.ref_);
                self.add_source_mapping_for_name(e.left.loc, name, private.ref_);
                self.print_identifier(name);
                self.binary_visit_right_and_finish(v);
                return false;
            }

            v.left_flags = ExprFlag::ParentWasUnaryOrBinaryOrIfTest.into();

            if v.flags.contains(ExprFlag::ForbidIn) {
                v.left_flags.insert(ExprFlag::ForbidIn);
            }

            if e.op == Op::Code::BinComma {
                v.left_flags.insert(ExprFlag::ExprResultIsUnused);
            }

            true
        }

        // BinaryExpressionVisitor::visitRightAndFinish
        fn binary_visit_right_and_finish(&mut self, v: &BinaryExpressionVisitor<'a>) {
            let e = v.e;
            let entry = v.entry;
            let mut flags = ExprFlagSet::from(ExprFlag::ParentWasUnaryOrBinaryOrIfTest);

            if e.op != Op::Code::BinComma {
                self.print_space();
            }

            if entry.is_keyword {
                self.print_space_before_identifier();
                self.print(entry.text);
            } else {
                self.print_space_before_operator(e.op);
                self.print(entry.text);
                self.prev_op = e.op;
                self.prev_op_end = self.writer.written();
            }

            self.print_newline_past_line_limit();
            self.print_space();

            // The result of the right operand of the comma operator is unused if the caller doesn't use it
            if e.op == Op::Code::BinComma && v.flags.contains(ExprFlag::ExprResultIsUnused) {
                flags.insert(ExprFlag::ExprResultIsUnused);
            }

            if v.flags.contains(ExprFlag::ForbidIn) {
                flags.insert(ExprFlag::ForbidIn);
            }

            if self.keeps_names() && e.op.names_anonymous_function() {
                self.propagate_name_of_target(&e.left, &e.right);
            }
            self.print_expr(e.right, v.right_level, flags);

            if v.wrap {
                self.print(b")");
            }
        }

        fn fmt(&mut self, args: core::fmt::Arguments<'_>) -> crate::Result<()> {
            // Rust can't pre-count `fmt::Arguments` without formatting,
            // so stream each formatted chunk straight into the writer's
            // buffer instead — same zero-heap property without
            // formatting twice.
            struct FmtAdapter<'w, W: WriterTrait> {
                writer: &'w mut W,
            }
            impl<W: WriterTrait> core::fmt::Write for FmtAdapter<'_, W> {
                fn write_str(&mut self, s: &str) -> core::fmt::Result {
                    self.writer.print_slice(s.as_bytes());
                    Ok(())
                }
            }
            let mut adapter = FmtAdapter {
                writer: &mut self.writer,
            };
            if core::fmt::write(&mut adapter, args).is_err() {
                return Err(crate::Error::WriteFailed);
            }
            Ok(())
        }

        /// Polymorphic print: bytes or single char.
        pub(crate) fn print(&mut self, str: impl PrintArg) {
            str.print_into(&mut self.writer);
        }

        #[inline]
        pub(crate) fn unindent(&mut self) {
            self.options.indent.count = self.options.indent.count.saturating_sub(1);
        }
        #[inline]
        pub(crate) fn indent(&mut self) {
            self.options.indent.count += 1;
        }

        pub(crate) fn print_indent(&mut self) {
            if self.options.indent.count == 0 || self.options.minify_whitespace {
                return;
            }

            let indentation_buf: &[u8; 128] = match self.options.indent.character {
                IndentationCharacter::Space => &INDENTATION_SPACE_BUF,
                IndentationCharacter::Tab => &INDENTATION_TAB_BUF,
            };

            let mut i: usize = self.options.indent.count * self.options.indent.scalar;

            while i > 0 {
                let amt = i.min(indentation_buf.len());
                self.print(&indentation_buf[..amt]);
                i -= amt;
            }
        }

        pub(crate) fn mangled_prop_name(&self, ref_: Ref) -> &'a [u8] {
            let ref_ = self.symbols().follow(ref_);
            // TODO: we don't support that
            if let Some(mangled_props) = self.options.mangled_props {
                if let Some(name) = mangled_props.get(&ref_) {
                    return name;
                }
            }
            self.name_for_symbol(ref_)
        }

        #[inline]
        pub(crate) fn print_space(&mut self) {
            if !self.options.minify_whitespace {
                self.print(b" ");
            }
        }
        #[inline]
        pub(crate) fn print_newline(&mut self) {
            if !self.options.minify_whitespace {
                self.print(b"\n");
            }
        }
        #[inline]
        pub(crate) fn print_semicolon_after_statement(&mut self) {
            if !self.options.minify_whitespace {
                self.print(b";\n");
            } else {
                self.needs_semicolon = true;
            }
        }
        pub(crate) fn print_semicolon_if_needed(&mut self) {
            if self.needs_semicolon {
                self.print(b";");
                self.needs_semicolon = false;
            }
        }

        fn print_equals(&mut self) {
            if self.options.minify_whitespace {
                self.print(b"=");
            } else {
                self.print(b" = ");
            }
        }

        fn print_global_bun_import_statement(&mut self, import: &S::Import) {
            debug_assert!(self.dialect == Dialect::BunJs);
            self.print_internal_bun_import(import, Some(b"globalThis.Bun"));
        }

        fn print_internal_bun_import(
            &mut self,
            import: &S::Import,
            statement: Option<&'static [u8]>,
        ) {
            debug_assert!(self.dialect == Dialect::BunJs);

            if !import.star_name_loc.is_empty() {
                self.print(b"var ");
                self.print_symbol(import.namespace_ref);
                self.print_space();
                self.print(b"=");
                self.print_space_before_identifier();
                match statement {
                    None => self.print_require_or_import_expr(
                        import.import_record_index,
                        false,
                        &[],
                        Expr::EMPTY,
                        Level::Lowest,
                        ExprFlag::none(),
                    ),
                    Some(s) => self.print(s),
                }
                self.print_semicolon_after_statement();
                self.print_indent();
            }

            if let Some(default) = &import.default_name {
                self.print_semicolon_if_needed();
                self.print(b"var ");
                self.print_symbol(default.ref_);
                match statement {
                    None => {
                        self.print_equals();
                        self.print_require_or_import_expr(
                            import.import_record_index,
                            false,
                            &[],
                            Expr::EMPTY,
                            Level::Lowest,
                            ExprFlag::none(),
                        );
                    }
                    Some(s) => {
                        self.print_equals();
                        self.print(s);
                    }
                }
                self.print_semicolon_after_statement();
            }

            if slice_of(import.items).len() > 0 {
                self.print_semicolon_if_needed();
                self.print_whitespacer(ws!(b"var {"));

                if !import.is_single_line {
                    self.print_newline();
                    self.indent();
                    self.print_indent();
                }

                for (i, item) in slice_of(import.items).iter().enumerate() {
                    if i > 0 {
                        self.print(b",");
                        self.print_space();
                        if !import.is_single_line {
                            self.print_newline();
                            self.print_indent();
                        }
                    }
                    self.print_clause_item_as(item, ClauseItemAs::Var);
                }

                if !import.is_single_line {
                    self.print_newline();
                    self.unindent();
                } else {
                    self.print_space();
                }

                self.print_whitespacer(ws!(b"} = "));

                if import.star_name_loc.is_empty() && import.default_name.is_none() {
                    match statement {
                        None => self.print_require_or_import_expr(
                            import.import_record_index,
                            false,
                            &[],
                            Expr::EMPTY,
                            Level::Lowest,
                            ExprFlag::none(),
                        ),
                        Some(s) => self.print(s),
                    }
                } else if let Some(name) = &import.default_name {
                    self.print_symbol(name.ref_);
                } else {
                    self.print_symbol(import.namespace_ref);
                }

                self.print_semicolon_after_statement();
            }
        }

        #[inline]
        pub(crate) fn print_space_before_identifier(&mut self) {
            // Only an identifier can end in a character that is not ASCII
            let prev = self.writer.prev_char();
            if !prev.is_ascii()
                || lexer::is_identifier_continue(i32::from(prev))
                || self.writer.written() == self.need_space_before_identifier
            {
                self.print(b" ");
            }
        }

        #[inline]
        pub(crate) fn maybe_print_space(&mut self) {
            match self.writer.prev_char() {
                0 | b' ' | b'\n' => {}
                _ => self.print(b" "),
            }
        }

        pub(crate) fn print_dot_then_prefix(&mut self) -> Level {
            self.print(b".then(() => ");
            Level::Comma
        }

        /// "with (x) NaN" may mean "x.NaN", and without a renamer a variable can have the name.
        #[inline]
        fn may_shadow(&self, name: &[u8], is_declared: &core::cell::OnceCell<bool>) -> bool {
            self.with_nesting != 0
                || (!self.options.has_run_symbol_renamer
                    && *is_declared.get_or_init(|| {
                        let mut symbols = self.symbols().symbols_for_source.iter().flatten();
                        symbols.any(|symbol| {
                            symbol.original_name == name
                                && symbol.kind != js_ast::symbol::Kind::Unbound
                        })
                    }))
        }

        fn prints_infinity_as_division(&self) -> bool {
            self.options.minify_syntax
                || !self.options.has_run_symbol_renamer
                || self.with_nesting != 0
        }

        #[inline]
        pub(crate) fn print_undefined(&mut self, loc: bun_ast::Loc, level: Level) {
            if self.options.minify_syntax || self.may_shadow(b"undefined", &self.declares_undefined)
            {
                if level.gte(Level::Prefix) {
                    self.add_source_mapping(loc);
                    self.print(b"(void 0)");
                } else {
                    self.print_space_before_identifier();
                    self.add_source_mapping(loc);
                    self.print(b"void 0");
                }
            } else {
                self.print_space_before_identifier();
                self.add_source_mapping(loc);
                self.print(b"undefined");
            }
        }

        pub(crate) fn print_body(&mut self, stmt: Stmt) {
            let stmt = self.print_counters_of_body(stmt);
            match &stmt.data {
                StmtData::SBlock(block) => {
                    self.print_space();
                    self.print_block(stmt.loc, slice_of(block.stmts), Some(block.close_brace_loc));
                    self.print_newline();
                }
                _ => {
                    self.print_newline();
                    self.indent();
                    self.print_stmt(stmt);
                    self.unindent();
                }
            }
        }

        pub(crate) fn print_block_body(&mut self, stmts: &[Stmt]) {
            js_ast::prefetch_after(stmts.as_ptr());
            for stmt in self.print_prologue_and_function_names(stmts) {
                if self.can_omit_statement(stmt) {
                    continue;
                }
                self.print_semicolon_if_needed();
                self.print_stmt(*stmt);
            }
        }

        pub(crate) fn print_block(
            &mut self,
            loc: bun_ast::Loc,
            stmts: &[Stmt],
            close_brace_loc: Option<bun_ast::Loc>,
        ) {
            self.add_source_mapping(loc);
            self.print(b"{");
            if stmts.iter().all(|it| it.as_count().is_some()) {
                self.print_counters_in(stmts, Event::Reached);
            } else {
                self.print_newline();
                self.indent();
                self.print_block_body(stmts);
                self.unindent();
                self.print_indent();
            }
            if let Some(cbl) = close_brace_loc.or_else(|| self.close_brace_loc(loc)) {
                if cbl.start > loc.start {
                    self.add_source_mapping(cbl);
                }
            }
            self.print(b"}");
            self.needs_semicolon = false;
        }

        pub(crate) fn print_decls(
            &mut self,
            kind: S::Kind,
            decls_: &[G::Decl],
            flags: ExprFlagSet,
            tlm: TopLevelAndIsExport,
        ) {
            let keyword: &'static [u8] = match kind {
                S::Kind::KVar => b"var",
                S::Kind::KLet => b"let",
                S::Kind::KConst => b"const",
                S::Kind::KUsing => b"using",
                S::Kind::KAwaitUsing => b"await using",
            };
            self.print(keyword);
            self.print_space();
            let mut decls = decls_;

            if decls.is_empty() {
                // "var ;" is invalid syntax
                // assert we never reach it
                unreachable!();
            }

            // A `using` or `await using` declaration admits only identifier
            // bindings, never a binding pattern.
            let allow_destructuring =
                bun_core::FeatureFlags::SAME_TARGET_BECOMES_DESTRUCTURING && !kind.is_using();

            let mut needs_comma = false;
            'decls: while !decls.is_empty() {
                if needs_comma {
                    self.print_comma(true);
                    self.print_space();
                }
                needs_comma = true;

                if allow_destructuring {
                    // Minify each run of
                    //
                    //    a = obj.foo, b = obj.bar, c = obj.baz
                    //
                    // to
                    //
                    //    {foo: a, bar: b, baz: c} = obj
                    //
                    // Caveats:
                    //   - Same consecutive target
                    //   - A stable target (`is_stable_destructuring_target`)
                    //   - No optional chaining
                    //   - No computed property access
                    //   - Identifier bindings only
                    'brk: {
                        if decls.len() <= 1 {
                            break 'brk;
                        }
                        let first_decl = &decls[0];
                        let second_decl = &decls[1];

                        let BindingData::BIdentifier(first_binding) = &first_decl.binding.data
                        else {
                            break 'brk;
                        };
                        let BindingData::BIdentifier(second_binding) = &second_decl.binding.data
                        else {
                            break 'brk;
                        };

                        let Some(target_value) = &first_decl.value else {
                            break 'brk;
                        };
                        let ExprData::EDot(target_e_dot) = &target_value.without_counters().data
                        else {
                            break 'brk;
                        };
                        let ExprData::EIdentifier(target_id) = &target_e_dot.target.data else {
                            break 'brk;
                        };
                        if target_e_dot.optional_chain.is_some() {
                            break 'brk;
                        }
                        // Compare symbols, not raw refs. A `var` that re-declares
                        // a parameter or an earlier `var` gets its own ref, linked
                        // to the existing symbol, so `n` in `var n = n.next` and
                        // the `n` it reads are two refs for one variable.
                        let symbols = self.symbols();
                        let target_ref = symbols.follow(target_id.ref_);

                        if !self.is_stable_destructuring_target(*target_id, target_ref)
                            // A local bound like an import: its reads print as exports.
                            || self.import_ref(target_e_dot.target).is_some()
                        {
                            break 'brk;
                        }

                        // A group evaluates its target once, before any
                        // assignment, but the original declarators execute in
                        // order. A declarator that binds the target itself can
                        // only be the last member of a group: a later member
                        // would read the rebound target.
                        if symbols.follow(first_binding.get().r#ref).eql(target_ref) {
                            break 'brk;
                        }

                        let Some(second_value) = &second_decl.value else {
                            break 'brk;
                        };
                        let ExprData::EDot(second_e_dot) = &second_value.without_counters().data
                        else {
                            break 'brk;
                        };
                        let ExprData::EIdentifier(second_id) = &second_e_dot.target.data else {
                            break 'brk;
                        };
                        if second_e_dot.optional_chain.is_some()
                            || !symbols.follow(second_id.ref_).eql(target_ref)
                        {
                            break 'brk;
                        }
                        let mut target_rebound =
                            symbols.follow(second_binding.get().r#ref).eql(target_ref);

                        {
                            // Reset the temporary bindings array early on
                            let mut temp_bindings = core::mem::take(&mut self.temporary_bindings);
                            temp_bindings.reserve(2);
                            temp_bindings.push(B::Property {
                                flags: Default::default(),
                                key: Expr::init(
                                    E::String::init(&target_e_dot.name),
                                    target_e_dot.name_loc,
                                ),
                                value: decls[0].binding,
                                default_value: None,
                            });
                            temp_bindings.push(Self::later_property_of_group(
                                decls[1].binding,
                                *second_value,
                                second_e_dot,
                            ));

                            decls = &decls[2..];
                            while !decls.is_empty() && !target_rebound {
                                let decl = &decls[0];

                                let BindingData::BIdentifier(binding) = &decl.binding.data else {
                                    break;
                                };
                                let Some(value) = &decl.value else {
                                    break;
                                };
                                let ExprData::EDot(e_dot) = &value.without_counters().data else {
                                    break;
                                };
                                let ExprData::EIdentifier(id) = &e_dot.target.data else {
                                    break;
                                };
                                if e_dot.optional_chain.is_some()
                                    || !symbols.follow(id.ref_).eql(target_ref)
                                {
                                    break;
                                }
                                target_rebound =
                                    symbols.follow(binding.get().r#ref).eql(target_ref);

                                temp_bindings.push(Self::later_property_of_group(
                                    decl.binding,
                                    *value,
                                    e_dot,
                                ));
                                decls = &decls[1..];
                            }
                            let mut b_object = B::Object {
                                // SAFETY: `temp_bindings`' heap buffer is stable until the
                                // matching clear()/drop below; `print_binding` only reads it.
                                properties: js_ast::StoreSlice::new_mut(
                                    temp_bindings.as_mut_slice(),
                                ),
                                is_single_line: true,
                                close_brace_loc: bun_ast::Loc::EMPTY,
                            };
                            // `from_bump` wraps a `&mut T` as a non-null arena ref; here the
                            // pointee is a stack local but `print_binding` only reads it and
                            // returns before `b_object` is dropped (same as the prior `&raw mut`).
                            let binding = Binding {
                                loc: target_e_dot.target.loc,
                                data: BindingData::BObject(js_ast::StoreRef::from_bump(
                                    &mut b_object,
                                )),
                            };
                            self.print_binding(binding, tlm);
                            // If recursion replaced
                            // `self.temporary_bindings`, drop our local; else clear+restore.
                            if self.temporary_bindings.capacity() > 0 {
                                drop(temp_bindings);
                            } else {
                                temp_bindings.clear();
                                self.temporary_bindings = temp_bindings;
                            }
                        }

                        self.print_whitespacer(ws!(b" = "));
                        let target = second_e_dot.target.with_counters_of(*target_value);
                        self.print_expr(target, Level::Comma, flags);

                        continue 'decls;
                    }
                }

                self.print_binding(decls[0].binding, tlm);

                if let Some(value) = &decls[0].value {
                    self.print_whitespacer(ws!(b" = "));
                    self.propagate_name_of_binding(decls[0].binding, value);
                    self.print_expr(*value, Level::Comma, flags);
                }
                decls = &decls[1..];
            }
        }

        /// Only a computed key runs between two properties, so it has the counters.
        fn later_property_of_group(binding: Binding, value: Expr, dot: &E::Dot) -> B::Property {
            let key = Expr::init(E::String::init(&dot.name), dot.name_loc);
            B::Property {
                flags: match value.as_counted() {
                    Some(_) => js_ast::flags::Property::IsComputed.into(),
                    None => Default::default(),
                },
                key: key.with_counters_of(value),
                value: binding,
                default_value: None,
            }
        }

        /// The group reads its target once where the declarators read it once
        /// each, and a getter on the first property runs in between. The
        /// target must be a declared symbol that nothing assigns, outside
        /// `with` and direct `eval`, or a known pure global such as `Math`.
        fn is_stable_destructuring_target(&self, id: E::Identifier, target_ref: Ref) -> bool {
            if id.must_keep_due_to_with_stmt() {
                return false;
            }
            let Some(symbol) = self.symbols().get_const(target_ref) else {
                return false;
            };
            if symbol.has_been_assigned_to() || symbol.namespace_alias.is_some() {
                return false;
            }
            if symbol.kind == js_ast::symbol::Kind::Unbound {
                return id.can_be_removed_if_unused();
            }
            !symbol.must_not_be_renamed()
        }

        #[inline]
        pub(crate) fn add_source_mapping(&mut self, location: bun_ast::Loc) {
            if !self.generate_source_map {
                return;
            }
            self.source_map_builder
                .add_source_mapping(location, self.writer.slice());
        }

        #[cold]
        #[inline(never)]
        fn print_counter(&mut self, counter: u32, event: Event, distance: u32) {
            if let Some(coverage) = &mut self.options.coverage {
                let offset = self.writer.written() as u32 + distance;
                coverage.places.push(Place::new(offset, event, counter));
            }
        }

        #[cold]
        #[inline(never)]
        fn print_counters_in(&mut self, stmts: &[Stmt], event: Event) {
            for counter in stmts.iter().map_while(Stmt::as_count) {
                self.print_counter(counter, event, 0);
            }
        }

        /// What is left to print.
        #[inline(always)]
        fn print_counters_of_body(&mut self, body: Stmt) -> Stmt {
            if self.options.coverage.is_none() {
                return body;
            }
            self.print_counters_in(body.counters(), Event::Reached);
            body.without_counters().unwrap_or_else(Stmt::empty)
        }

        /// Up to `Level::LogicalAnd`, an AssignmentExpression or the right operand of `&&`, `||` or `??` starts here.
        #[cold]
        #[inline(never)]
        fn print_counted(&mut self, mut e: Expr, level: Level, flags: ExprFlagSet) {
            let value = e.without_counters();
            let is_inside = level.gt(Level::LogicalAnd);
            let wrap = is_inside
                && match value.data {
                    ExprData::EBinary(it) => level.lt(Op::TABLE.get_ptr_const(it.op).level),
                    ExprData::EIf(_) => false,
                    _ => true,
                };
            if wrap {
                self.print(b"(0,");
            }
            while let Some(counted) = e.as_counted() {
                if let Some(counter) = counted.left.as_count() {
                    self.print_counter(counter, Event::Reached, (is_inside && !wrap).into());
                }
                e = counted.right;
            }
            if wrap {
                self.print_expr(value, Level::Comma, ExprFlag::none());
                self.print(b")");
            } else {
                self.print_expr(value, level, flags);
            }
        }

        #[inline]
        pub(crate) fn add_source_mapping_for_name(
            &mut self,
            location: bun_ast::Loc,
            name: &[u8],
            ref_: Ref,
        ) {
            if !self.generate_source_map {
                return;
            }
            if self.options.full_source_map {
                return self.add_source_mapping_with_original_name(location, name, ref_);
            }
            self.add_source_mapping(location);
        }

        #[inline(never)]
        fn add_source_mapping_with_original_name(
            &mut self,
            location: bun_ast::Loc,
            name: &[u8],
            ref_: Ref,
        ) {
            let symbols = self.symbols();
            match symbols.get_const(symbols.follow(ref_)) {
                Some(symbol) if symbol.original_name != name => {
                    self.source_map_builder.add_source_mapping_for_name(
                        location,
                        symbol.original_name,
                        ref_,
                        self.writer.slice(),
                    )
                }
                _ => self.add_source_mapping(location),
            }
        }

        /// For a name that no stack frame points at, which the runtime's maps leave out.
        fn add_optional_source_mapping_for_name(&mut self, name: js_ast::LocRef) {
            if self.options.full_source_map {
                self.add_source_mapping_for_name(
                    name.loc,
                    self.name_for_symbol(name.ref_),
                    name.ref_,
                );
            }
        }

        /// Not for Bun, whose stack traces would change: JavaScriptCore reports an error at the end of
        /// an identifier, which can be where the next token is.
        fn maps_every_token(&self) -> bool {
            self.options.full_source_map && self.dialect != Dialect::BunJs
        }

        fn close_brace_loc(&self, open_brace_loc: bun_ast::Loc) -> Option<bun_ast::Loc> {
            if !self.maps_every_token() {
                return None;
            }
            self.options.trivia.close_brace_loc(open_brace_loc)
        }

        fn print_symbol_at(&mut self, location: bun_ast::Loc, ref_: Ref) {
            let name = self.name_for_symbol(ref_);
            self.add_source_mapping_for_name(location, name, ref_);
            self.print_identifier(name);
        }

        pub(crate) fn print_symbol(&mut self, ref_: Ref) {
            debug_assert!(!ref_.is_empty()); // Invalid Symbol
            let name = self.name_for_symbol(ref_);
            self.print_identifier(name);
        }

        pub(crate) fn print_clause_alias(&mut self, alias: &[u8]) {
            if !strings::contains_non_bmp_code_point_or_is_invalid_identifier(alias) {
                self.print_space_before_identifier();
                self.print_identifier(alias);
            } else {
                self.print_string_literal_utf8(alias, false);
            }
        }

        pub(crate) fn print_fn_args(
            &mut self,
            open_paren_loc: Option<bun_ast::Loc>,
            args: &[G::Arg],
            has_rest_arg: bool,
        ) {
            // Never "a=>b", unlike in esbuild: libraries look for the parentheses in `fn.toString()`.
            if let Some(loc) = open_paren_loc {
                self.add_source_mapping(loc);
            }
            self.print(b"(");

            for (i, arg) in args.iter().enumerate() {
                if i != 0 {
                    self.print_comma(true);
                    self.print_space();
                }

                if has_rest_arg && i + 1 == args.len() {
                    self.print(b"...");
                }

                self.print_binding(arg.binding, TopLevelAndIsExport::default());

                if let Some(default) = &arg.default {
                    self.print_whitespacer(ws!(b" = "));
                    self.propagate_name_of_binding(arg.binding, default);
                    self.print_expr(*default, Level::Comma, ExprFlag::none());
                }
            }

            self.print(b")");
        }

        pub(crate) fn print_func(&mut self, func: &G::Fn) {
            let was_in_function = self.is_in_function;
            self.is_in_function |= !func.body.loc.is_empty() || func.name.is_some();
            self.print_fn_args(
                Some(func.open_parens_loc),
                slice_of(func.args),
                func.flags.contains(G::FnFlags::HasRestArg),
            );
            self.print_space();
            let is_method = func.flags.contains(G::FnFlags::IsUniqueFormalParameters);
            let start = is_method.then(|| self.writer.slice().len());
            let outer_start = core::mem::replace(&mut self.method_body_start, start);
            self.print_block(func.body.loc, slice_of(func.body.stmts), None);
            self.method_body_start = outer_start;
            self.is_in_function = was_in_function;
        }

        pub(crate) fn print_class(&mut self, class: &G::Class) {
            let mut name_to_keep = if self.keeps_names() {
                self.class_name_to_keep(class)
            } else {
                None
            };
            let was_in_class = core::mem::replace(&mut self.is_in_class, true);
            if let Some(extends) = &class.extends {
                self.print(b" extends");
                self.print_space();
                self.print_expr(*extends, Level::New.sub(1), ExprFlag::none());
            }

            self.print_space();

            self.add_source_mapping(class.body_loc);
            self.print(b"{");
            self.print_newline();
            self.indent();

            let properties = slice_of(class.properties);
            let mut moved_method = None;
            for (i, item) in properties.iter().enumerate() {
                if let Some(name) =
                    name_to_keep.take_if(|_| keep_names::is_static_initializer(item))
                {
                    // Unlike in esbuild, the first method goes ahead of the name block. Code that reads a
                    // constructor's parameters from `toString()` takes the first "(" in the class.
                    moved_method = keep_names::method_to_move_before(properties, i);
                    if let Some(method) = moved_method {
                        self.print_semicolon_if_needed();
                        self.print_indent();
                        self.print_property(&properties[method]);
                        self.print_newline();
                    }
                    self.print_class_name_block(class, name);
                }
                if moved_method == Some(i) {
                    continue;
                }
                self.print_semicolon_if_needed();
                self.print_indent();

                if item.kind == G::PropertyKind::ClassStaticBlock {
                    self.print(b"static");
                    self.print_space();
                    let csb = item.class_static_block_ref().unwrap();
                    self.print_block(csb.loc, csb.stmts.slice(), None);
                    self.print_newline();
                    continue;
                }

                self.print_property(item);

                if item.value.is_none() {
                    self.print_semicolon_after_statement();
                } else {
                    self.print_newline();
                }
            }

            if let Some(name) = name_to_keep {
                self.print_class_name_block(class, name);
            }

            self.needs_semicolon = false;
            self.unindent();
            self.print_indent();
            if class.close_brace_loc.start > class.body_loc.start {
                self.add_source_mapping(class.close_brace_loc);
            }
            self.print(b"}");
            self.is_in_class = was_in_class;
        }

        fn print_class_declaration(&mut self, class: &G::Class) {
            self.print_class(class);
            self.print_newline();
            if self.keeps_names() {
                self.print_name_after_class(class);
            }
        }

        pub(crate) fn best_quote_char_for_e_string(
            &self,
            str: &E::String,
            allow_backtick: bool,
        ) -> u8 {
            if self.dialect == Dialect::Json {
                return b'"';
            }
            if str.is_utf8() {
                best_quote_char_for_string(str.slice8(), allow_backtick)
            } else {
                best_quote_char_for_string(str.slice16(), allow_backtick)
            }
        }

        pub(crate) fn print_whitespacer(&mut self, spacer: Whitespacer) {
            if self.options.minify_whitespace {
                self.print(spacer.minify);
            } else {
                self.print(spacer.normal);
            }
        }

        /// "/* @__PURE__ */ (() => a)()" => "a", now that tree shaking is over and the comment is not printed.
        #[inline]
        fn value_of_pure_iife(&self, call: &E::Call, level: Level) -> Option<Expr> {
            let arrow = call.target.data.e_arrow()?;
            let [
                Stmt {
                    data: StmtData::SReturn(only),
                    ..
                },
            ] = arrow.body.stmts.slice()
            else {
                return None;
            };
            let can_be_inlined = self.options.minify_restructure
                && self.options.minify_whitespace
                && !self.options.print_dce_annotations
                && call.can_be_unwrapped_if_unused == E::CallUnwrap::IfUnused
                && call.args.is_empty()
                && arrow.args.is_empty()
                && !arrow.is_async
                // Not a callee or the operand of "delete", which look at the kind of expression
                && level.lt(Level::Conditional);
            only.value
                .filter(|value| can_be_inlined && !value.is_anonymous_named())
        }

        #[inline(never)]
        pub(crate) fn print_non_negative_float(&mut self, float: f64) {
            use bun_core::fmt::{ItoaBuf, itoa};
            use js_ast::number_literal::{as_decimal_integer, shortest_literal};

            let minify = self.options.minify_whitespace && self.dialect != Dialect::Json;
            // The first two cases print what `shortest_literal` would, in less time.
            if minify && let Some(int) = as_decimal_integer(float) {
                let mut buf = ItoaBuf::new();
                let digits = itoa(&mut buf, int);
                if int != 0 && int.is_multiple_of(1000) {
                    let zeros = digits.iter().rev().take_while(|&&it| it == b'0').count();
                    self.print(&digits[..digits.len() - zeros]);
                    self.print(b"e");
                    return self.print(itoa(&mut buf, zeros as u8));
                }
                self.print(digits);
            } else if minify && float > 1.0 && float.fract() != 0.0 {
                return self.print_readable_float(float);
            } else if minify && let Some(text) = shortest_literal(&mut [0; _], float) {
                self.print(text);
                if !text.iter().all(u8::is_ascii_digit) {
                    return;
                }
            } else {
                self.print_readable_float(float);
            }

            // Remember the end of the latest number
            self.prev_num_end = self.writer.written();
        }

        fn print_readable_float(&mut self, float: f64) {
            // Is this actually an integer?
            // @setRuntimeSafety(false) / @setFloatMode(.optimized) have no Rust equivalent.
            let floored = float.floor();
            let remainder = float - floored;
            let is_integer = remainder == 0.0;
            if float < (u64::MAX >> 12) as f64 /* maxInt(u52) */ && is_integer {
                // In JavaScript, numbers are represented as 64 bit floats
                // However, they could also be signed or unsigned int 32 (when doing bit shifts)
                // In this case, it's always going to unsigned since that conversion has already happened.
                let val = float as u64;
                // JSON.stringify prints every integer below 1e21 as plain digits.
                if self.dialect != Dialect::Json {
                    if let Some(e) = bun_core::fmt::pow10_exp_1e4_to_1e9(val) {
                        self.print(b"1e");
                        self.print(&[b'0' + e]);
                        return;
                    }
                }
                let mut buf = bun_core::fmt::ItoaBuf::new();
                self.print(bun_core::fmt::itoa(&mut buf, val));
                return;
            }

            // As Number.prototype.toString
            if self.dialect != Dialect::Json && !(1e-6..1e21).contains(&float) {
                let _ = self.fmt(format_args!("{:e}", float));
                return;
            }

            // `Display` for f64 emits the shortest digit string that
            // round-trips, never scientific notation.
            let _ = self.fmt(format_args!("{}", float));
        }

        pub(crate) fn print_string_characters_utf8(&mut self, mut text: &[u8], quote: u8) {
            // esbuild has only UTF-16. The loop for UTF-8 skips plain text with SIMD, and does not stop at a "/".
            while self.options.inline_script
                && let Some(slash) = strings::index_of_closing_tag(text, b"/script")
                && let Some((before, after)) = text.split_at_checked(slash)
            {
                self.print_unquoted::<{ Encoding::Utf8 }, false>(before, quote);
                self.print(b"\\");
                text = after;
            }
            self.print_unquoted::<{ Encoding::Utf8 }, false>(text, quote);
        }

        pub(crate) fn print_string_characters_utf16(&mut self, text: &[u16], quote: u8) {
            let text = bun_core::slice_as_bytes(text);
            if self.options.inline_script {
                self.print_unquoted::<{ Encoding::Utf16 }, true>(text, quote);
            } else {
                self.print_unquoted::<{ Encoding::Utf16 }, false>(text, quote);
            }
        }

        #[inline]
        fn print_unquoted<const ENCODING: Encoding, const INLINE_SCRIPT: bool>(
            &mut self,
            text: &[u8],
            quote: u8,
        ) {
            debug_assert!(matches!(quote, b'\'' | b'"' | b'`'));
            let mut writer = self.writer.std_writer();
            let _ = write_pre_quoted_string_inner::<_, ENCODING, INLINE_SCRIPT>(
                text,
                &mut writer,
                quote,
                self.dialect == Dialect::BunJs,
                self.dialect == Dialect::Json,
                match self.dialect {
                    Dialect::Json => NotUtf8::Keep,
                    _ => NotUtf8::Replace,
                },
            );
        }

        pub(crate) fn is_unbound_eval_identifier(&self, value: Expr) -> bool {
            match &value.data {
                ExprData::EIdentifier(ident) => {
                    if ident.ref_.is_source_contents_slice() {
                        return false;
                    }
                    let (_, Some(symbol)) = self.symbols().follow_and_get(ident.ref_) else {
                        return false;
                    };
                    symbol.kind == js_ast::symbol::Kind::Unbound && symbol.original_name == b"eval"
                }
                _ => false,
            }
        }

        #[inline]
        pub(crate) fn symbols(&self) -> &'a js_ast::symbol::Map<'a> {
            self.renamer.symbols
        }

        #[inline]
        pub(crate) fn name_for_symbol(&self, ref_: Ref) -> &'a [u8] {
            self.renamer.name_for_symbol(ref_)
        }

        // Emitting a `throw` shim is a diagnostic/error path — keep it out of the
        // hot `.text` so it lands in `.text.unlikely` even without PGO.
        #[cold]
        #[inline(never)]
        pub(crate) fn print_require_error(&mut self, text: &[u8]) {
            self.print(b"(()=>{throw new Error(\"Cannot require module \"+");
            self.print_string_literal_utf8(text, false);
            self.print(b");})()");
        }

        #[inline]
        pub(crate) fn import_record(&self, import_record_index: usize) -> &'a ImportRecord<'a> {
            // detached from `&self` so callers can interleave `&mut self` printing.
            &self.import_records[import_record_index]
        }

        #[inline]
        fn is_deferred_require(&self, ref_: Ref) -> bool {
            self.options.has_deferred_requires
                && !ref_.is_source_contents_slice()
                && (self.symbols().get_const(ref_)).is_some_and(|it| it.is_deferred_require())
        }

        pub(crate) fn is_unbound_identifier(&self, expr: &Expr) -> bool {
            let ExprData::EIdentifier(id) = &expr.data else {
                return false;
            };
            let ref_ = id.ref_;
            let Some(symbol) = self.symbols().get_const(self.symbols().follow(ref_)) else {
                return false;
            };
            symbol.kind == js_ast::symbol::Kind::Unbound
        }

        pub(crate) fn print_require_or_import_expr(
            &mut self,
            import_record_index: u32,
            was_unwrapped_require: bool,
            leading_interior_comments: &[ExprComment<'_>],
            import_options: Expr,
            level_: Level,
            flags: ExprFlagSet,
        ) {
            let mut level = level_;
            let wrap = level.gte(Level::New) || flags.contains(ExprFlag::IsNewTarget);
            if wrap {
                self.print(b"(");
            }
            // The wrapping ")" is closed at every `return` below.

            debug_assert!(self.import_records.len() > import_record_index as usize);
            let record = self.import_record(import_record_index as usize);
            let module_type = self.options.module_type;

            if self.dialect == Dialect::BunJs {
                // "bun" is not a real module. It's just globalThis.Bun.
                //
                //  transform from:
                //      const foo = await import("bun")
                //      const bar = require("bun")
                //
                //  transform to:
                //      const foo = await Promise.resolve(globalThis.Bun)
                //      const bar = globalThis.Bun
                //
                if record.tag == ImportRecordTag::Bun {
                    if record.kind == ImportKind::Dynamic && record.phase == ImportPhase::Evaluation
                    {
                        self.print_space_before_identifier();
                        self.print(b"Promise.resolve(globalThis.Bun)");
                        if wrap {
                            self.print(b")");
                        }
                        return;
                    } else if record.kind == ImportKind::Require || record.kind == ImportKind::Stmt
                    {
                        self.print_space_before_identifier();
                        self.print(b"globalThis.Bun");
                        if wrap {
                            self.print(b")");
                        }
                        return;
                    }
                }
            }

            if record.source_index.is_valid() && record.phase != ImportPhase::Source {
                let mut meta = self.options.require_or_import_meta_for_source(
                    record.source_index.get(),
                    was_unwrapped_require,
                );

                // Don't need the namespace object if the result is unused anyway
                if flags.contains(ExprFlag::ExprResultIsUnused) {
                    meta.exports_ref = Ref::NONE;
                }

                // Wrap this with a call to "__toESM()" if this is a CommonJS file
                let wrap_with_to_esm = record.flags.contains(ImportRecordFlags::WRAP_WITH_TO_ESM);
                // The linker bound every name read off the result, so the
                // namespace object may not exist: the result is `{}`.
                let namespace_unused = record.flags.contains(ImportRecordFlags::NAMESPACE_UNUSED);

                // Internal "import()" of async ESM
                if record.kind == ImportKind::Dynamic && meta.is_wrapper_async {
                    if meta.exports_ref.is_valid() {
                        self.print(b"(");
                    }
                    self.print_space_before_identifier();
                    self.print_symbol(meta.wrapper_ref);
                    self.print(b"()");
                    if meta.exports_ref.is_valid() {
                        // A wrapper that is still on the stack has no promise yet
                        self.print_whitespacer(ws!(b" || Promise.resolve().then("));
                        self.print_symbol(meta.wrapper_ref);
                        self.print(b"))");
                        let _ = self.print_dot_then_prefix();
                        self.print_space_before_identifier();
                        if namespace_unused {
                            self.print(b"({})");
                        } else {
                            if wrap_with_to_esm {
                                self.print_symbol(self.options.to_esm_ref);
                                self.print(b"(");
                            }
                            self.print_symbol(meta.exports_ref);
                            if wrap_with_to_esm {
                                self.print_to_esm_suffix();
                            }
                        }
                        self.print_dot_then_suffix();
                    }
                    if wrap {
                        self.print(b")");
                    }
                    return;
                }

                // Internal "require()" or "import()"
                let has_side_effects = meta.wrapper_ref.is_valid()
                    || meta.exports_ref.is_valid()
                    || meta.was_unwrapped_require
                    || self.options.input_files_for_dev_server.is_some();
                if record.kind == ImportKind::Dynamic {
                    self.print_space_before_identifier();
                    self.print(b"Promise.resolve()");
                    if has_side_effects {
                        level = self.print_dot_then_prefix();
                    }
                }

                if wrap_with_to_esm {
                    self.print_space_before_identifier();
                    self.print_symbol(self.options.to_esm_ref);
                    self.print(b"(");
                }

                // Make sure the comma operator is properly wrapped, always as a
                // call argument: `__toESM((init_foo(), exports_foo), 1)`.
                let wrap_comma_operator = meta.exports_ref.is_valid()
                    && meta.wrapper_ref.is_valid()
                    && (level.gte(Level::Comma) || wrap_with_to_esm);
                if wrap_comma_operator {
                    self.print(b"(");
                }

                if let Some(input_files) = self.options.input_files_for_dev_server {
                    debug_assert!(module_type == bundle_opts::Format::InternalBakeDev);
                    self.print_space_before_identifier();
                    self.print_symbol(self.options.hmr_ref);
                    self.print(b".require(");
                    let path = &input_files[record.source_index.get() as usize].path;
                    self.print_string_literal_utf8(path.pretty, false);
                    self.print(b")");
                } else if !has_side_effects && record.kind != ImportKind::Dynamic {
                    // An operand of a comma cannot be left out
                    self.print_space_before_identifier();
                    self.print(b"0");
                } else if !meta.was_unwrapped_require {
                    // Call the wrapper
                    if meta.wrapper_ref.is_valid() {
                        self.print_space_before_identifier();
                        if (record.flags).contains(ImportRecordFlags::KEEPS_ERROR_OF_COMMONJS) {
                            self.print_symbol(self.options.import_once_ref);
                            self.print(b"(");
                            self.print_symbol(meta.wrapper_ref);
                            self.print(b")");
                        } else {
                            self.print_symbol(meta.wrapper_ref);
                            self.print(b"()");
                        }

                        if meta.exports_ref.is_valid() {
                            self.print(b",");
                            self.print_space();
                        }
                    }

                    // Return the namespace object if this is an ESM file
                    if meta.exports_ref.is_valid() && namespace_unused {
                        // Without `init_x(), ` before it, `{}` could start an
                        // arrow body or a statement.
                        self.print(if meta.wrapper_ref.is_valid() {
                            b"{}".as_slice()
                        } else {
                            b"({})".as_slice()
                        });
                    } else if meta.exports_ref.is_valid() {
                        // Wrap this with a call to "__toCommonJS()" if this is an ESM file
                        let wrap_with_to_cjs = record
                            .flags
                            .contains(ImportRecordFlags::WRAP_WITH_TO_COMMONJS);
                        // With no `init_x(), ` before it, this is the first token.
                        self.print_space_before_identifier();
                        if wrap_with_to_cjs {
                            self.print_symbol(self.options.to_commonjs_ref);
                            self.print(b"(");
                        }
                        self.print_symbol(meta.exports_ref);
                        if wrap_with_to_cjs {
                            self.print(b")");
                        }
                        if record
                            .flags
                            .contains(ImportRecordFlags::RETURNS_MODULE_EXPORTS)
                        {
                            self.print(b"[\"module.exports\"]");
                        }
                    }
                } else {
                    if !meta.exports_ref.is_empty() {
                        self.print_symbol(meta.exports_ref);
                    }
                }

                if wrap_comma_operator {
                    self.print(b")");
                }
                if wrap_with_to_esm {
                    self.print_to_esm_suffix();
                }
                if record.kind == ImportKind::Dynamic && has_side_effects {
                    self.print_dot_then_suffix();
                }
                if wrap {
                    self.print(b")");
                }
                return;
            }

            // External "require()"
            if record.kind != ImportKind::Dynamic {
                self.print_space_before_identifier();

                if self.options.inline_require_and_import_errors
                    && !record.flags.contains(
                        ImportRecordFlags::WAS_ALIASED_REQUIRE | ImportRecordFlags::WAS_UNRESOLVED,
                    )
                {
                    if record.path.is_disabled
                        && record.flags.contains(
                            ImportRecordFlags::HANDLES_IMPORT_ERRORS
                                | ImportRecordFlags::WAS_UNRESOLVED,
                        )
                    {
                        self.print_require_error(record.path.text);
                        if wrap {
                            self.print(b")");
                        }
                        return;
                    }

                    if record.path.is_disabled {
                        self.print_disabled_import();
                        if wrap {
                            self.print(b")");
                        }
                        return;
                    }
                }

                let wrap_with_to_esm = record.flags.contains(ImportRecordFlags::WRAP_WITH_TO_ESM);

                if module_type == bundle_opts::Format::InternalBakeDev {
                    self.print_space_before_identifier();
                    self.print_symbol(self.options.hmr_ref);
                    if record.tag == ImportRecordTag::Builtin {
                        self.print(b".requireBuiltin(");
                    } else {
                        self.print(b".require(");
                    }
                    let path = &record.path;
                    self.print_string_literal_utf8(path.pretty, false);
                    self.print(b")");
                    if wrap {
                        self.print(b")");
                    }
                    return;
                } else if wrap_with_to_esm {
                    self.print_space_before_identifier();
                    self.print_symbol(self.options.to_esm_ref);
                    self.print(b"(");
                }

                // The chunk's `default` is the namespace object, which a call on a cycle can come too early for.
                let wrap_with_to_cjs = record
                    .flags
                    .contains(ImportRecordFlags::WRAP_WITH_TO_COMMONJS);
                if wrap_with_to_cjs {
                    // The renamer does not know about this parameter
                    let is_taken = self.name_for_symbol(self.options.to_commonjs_ref) == b"m";
                    let param = if is_taken { b"n" } else { b"m" };
                    self.print(b"((");
                    self.print(param);
                    self.print(b")=>");
                    self.print(param);
                    self.print(b".default?");
                    self.print_symbol(self.options.to_commonjs_ref);
                    self.print(b"(");
                    self.print(param);
                    self.print(b".default):");
                    self.print(param);
                    self.print(b")(");
                }

                if record
                    .flags
                    .contains(ImportRecordFlags::CROSS_CHUNK_REQUIRE)
                {
                    // A split `require()`: the path is a sibling chunk, resolved
                    // relative to this chunk — not through the runtime's
                    // `__require`, which would resolve it relative to the
                    // runtime's chunk.
                    if let Some(mi) = self.module_info() {
                        mi.flags.contains_import_meta = true;
                    }
                    self.print(b"import.meta.require");
                } else if let Some(ref_) = self.options.require_ref {
                    self.print_symbol(ref_);
                } else {
                    self.print(b"require");
                }

                self.print(b"(");
                self.print_expr_comments_at_loc(record.range.loc);
                self.print_import_record_path(record);
                self.print(b")");

                // A split `require()` of a module that is CommonJS at link
                // time: the chunk's only export is `default: module.exports`.
                if record
                    .flags
                    .contains(ImportRecordFlags::CROSS_CHUNK_REQUIRE_DEFAULT)
                {
                    self.print(b".default");
                }
                if wrap_with_to_cjs {
                    self.print(b")");
                }

                if wrap_with_to_esm {
                    self.print_to_esm_suffix();
                }
                if wrap {
                    self.print(b")");
                }
                return;
            }

            // External import()
            self.print_space_before_identifier();

            let preload = record.flags.contains(ImportRecordFlags::IMPORTS_CHUNK)
                && self.options.module_preload_ref.is_valid();
            let wrap_preload = preload && !wrap && level.gte(Level::Comma);
            if preload {
                if wrap_preload {
                    self.print(b"(");
                }
                self.print_symbol(self.options.module_preload_ref);
                self.print(b"(");
                self.print_string_literal_utf8(record.path.pretty, false);
                self.print(b"),");
                self.print_space();
            }

            // Wrap with __toESM if importing a CommonJS module
            let wrap_with_to_esm = record.flags.contains(ImportRecordFlags::WRAP_WITH_TO_ESM);

            // Allow it to fail at runtime, if it should
            if module_type != bundle_opts::Format::InternalBakeDev {
                self.print_import_call_start(record.phase);
                self.print_expr_comments(leading_interior_comments);
                self.print_import_record_path(record);
            } else {
                self.print_dev_server_import_call_start(record.phase);
                let path = &record.path;
                self.print_string_literal_utf8(path.pretty, false);
            }

            // A bundled target is now a JavaScript chunk: attributes such as
            // `with { type: "json" }` described the source file, not the chunk.
            if !import_options.is_missing()
                && !record.flags.intersects(
                    ImportRecordFlags::IMPORTS_CHUNK | ImportRecordFlags::IMPORTS_BUNDLED_SOURCE,
                )
            {
                self.print_whitespacer(ws!(b", "));
                self.print_expr(import_options, Level::Comma, ExprFlagSet::empty());
            }

            self.print(b")");

            if (record.flags).contains(ImportRecordFlags::CROSS_CHUNK_IMPORT_DEFAULT) {
                self.print(b".then((m)=>m.default)");
            }

            // For CJS modules, unwrap the default export and convert to ESM
            if wrap_with_to_esm {
                // The renamer does not know about this parameter
                let is_taken = self.name_for_symbol(self.options.to_esm_ref) == b"m";
                let param = if is_taken { b"n" } else { b"m" };
                self.print(b".then((");
                self.print(param);
                self.print(b")=>");
                self.print_symbol(self.options.to_esm_ref);
                self.print(b"(");
                self.print(param);
                self.print(b".default");
                if self.options.input_module_type == bundle_opts::ModuleType::Esm {
                    self.print(b",1");
                }
                self.print(b"))");
            }

            if wrap || wrap_preload {
                self.print(b")");
            }
        }

        fn print_import_call_start(&mut self, phase: ImportPhase) {
            match phase {
                ImportPhase::Evaluation => self.print(b"import("),
                ImportPhase::Defer => self.print(b"import.defer("),
                ImportPhase::Source => self.print(b"import.source("),
            }
        }

        fn print_dev_server_import_call_start(&mut self, phase: ImportPhase) {
            self.print_symbol(self.options.hmr_ref);
            match phase {
                ImportPhase::Evaluation | ImportPhase::Defer => self.print(b".dynamicImport("),
                ImportPhase::Source => self.print(b".importSource("),
            }
        }

        /// Closes a `__toESM(` call: `, 1` (`isNodeMode`) for an ES module by
        /// type, then `)`.
        fn print_to_esm_suffix(&mut self) {
            if self.options.input_module_type == bundle_opts::ModuleType::Esm {
                self.print(b",");
                self.print_space();
                self.print(b"1");
            }
            self.print(b")");
        }

        /// What starts at `comment_start` starts after the comment that was just printed there.
        fn restore_expr_start_flags(&mut self, comment_start: i32) {
            let comment_end = self.writer.written();
            for start in [
                &mut self.stmt_start,
                &mut self.export_default_start,
                &mut self.arrow_expr_start,
                &mut self.for_init_start,
            ] {
                if *start == comment_start {
                    *start = comment_end;
                }
            }
        }

        #[cold]
        fn print_no_side_effects_comment(&mut self) {
            if self.options.print_dce_annotations && !self.options.minify_whitespace {
                self.print(b"/* @__NO_SIDE_EFFECTS__ */ ");
            }
        }

        fn print_no_side_effects_comment_line(&mut self, func: &G::Fn) {
            if func.flags.contains(G::FnFlags::HasNoSideEffectsComment)
                && self.options.print_dce_annotations
                && !self.options.minify_whitespace
            {
                self.print_indent();
                self.print(b"// @__NO_SIDE_EFFECTS__\n");
            }
        }

        pub(crate) fn print_pure(&mut self) {
            if self.options.print_dce_annotations {
                let comment_start = self.writer.written();
                // Avoid forming a single-line comment
                if self.writer.prev_char() == b'/' {
                    self.print(b" ");
                }
                self.print_whitespacer(ws!(b"/* @__PURE__ */ "));
                self.restore_expr_start_flags(comment_start);
            }
        }

        pub(crate) fn print_string_literal_e_string(
            &mut self,
            str: &E::String,
            allow_backtick: bool,
        ) {
            if self.options.line_limit.bytes == 0
                && str.is_utf8()
                && let Some(quote) = quote_for_short_plain_text(str.slice8())
                && (quote == b'"' || self.dialect != Dialect::Json)
            {
                self.print(quote);
                self.print(str.slice8());
                self.print(quote);
                return;
            }
            let quote = self.best_quote_char_for_e_string(str, allow_backtick);
            self.print(quote);
            self.print_string_characters_e_string(str, quote);
            self.print(quote);
        }

        pub(crate) fn print_string_literal_utf8(&mut self, str: &[u8], allow_backtick: bool) {
            // WTF-8 = UTF-8 plus surrogate code points (U+D800..U+DFFF as
            // `ED A0 80`..`ED BF BF`), so validate UTF-8 shape minus the
            // surrogate exclusion.
            fn is_valid_wtf8(mut s: &[u8]) -> bool {
                while let Some(&b0) = s.first() {
                    let len = match b0 {
                        0x00..=0x7F => 1,
                        0xC2..=0xDF => 2,
                        0xE0..=0xEF => 3,
                        0xF0..=0xF4 => 4,
                        _ => return false,
                    };
                    if s.len() < len {
                        return false;
                    }
                    let cont_ok = s[1..len].iter().all(|&b| b & 0xC0 == 0x80);
                    if !cont_ok {
                        return false;
                    }
                    match (len, b0) {
                        (3, 0xE0) if s[1] < 0xA0 => return false, // overlong
                        (4, 0xF0) if s[1] < 0x90 => return false, // overlong
                        (4, 0xF4) if s[1] > 0x8F => return false, // > U+10FFFF
                        _ => {}
                    }
                    s = &s[len..];
                }
                true
            }
            debug_assert!(is_valid_wtf8(str));

            let quote = if self.dialect != Dialect::Json {
                best_quote_char_for_string(str, allow_backtick)
            } else {
                b'"'
            };

            self.print(quote);
            self.print_string_characters_utf8(str, quote);
            self.print(quote);
        }

        fn print_clause_item(&mut self, item: &js_ast::ClauseItem) {
            self.print_clause_item_as(item, ClauseItemAs::Import)
        }

        fn print_export_clause_item(&mut self, item: &js_ast::ClauseItem) {
            self.print_clause_item_as(item, ClauseItemAs::Export)
        }

        fn print_export_from_clause_item(&mut self, item: &js_ast::ClauseItem) {
            self.print_clause_item_as(item, ClauseItemAs::ExportFrom)
        }

        fn print_clause_item_as(&mut self, item: &js_ast::ClauseItem, as_: ClauseItemAs) {
            let name = self.name_for_symbol(item.name.ref_);

            match as_ {
                ClauseItemAs::Import => {
                    if name == item.alias.slice() {
                        self.print_identifier(name);
                    } else {
                        self.print_clause_alias(item.alias.slice());
                        self.print(b" as ");
                        self.add_source_mapping_for_name(item.alias_loc, name, item.name.ref_);
                        self.print_identifier(name);
                    }
                }
                ClauseItemAs::Var => {
                    self.print_clause_alias(item.alias.slice());
                    if name != item.alias.slice() {
                        self.print(b":");
                        self.print_space();
                        self.print_identifier(name);
                    }
                }
                ClauseItemAs::Export => {
                    self.print_identifier(name);
                    if name != item.alias.slice() {
                        self.print(b" as ");
                        self.add_source_mapping(item.alias_loc);
                        self.print_clause_alias(item.alias.slice());
                    }
                }
                ClauseItemAs::ExportFrom => {
                    // In `export { x } from 'mod'`, the "name" on the left of `as`
                    // refers to an export of the other module, not a local binding.
                    // It's stored as the raw source text on `item.original_name`
                    // (ECMAScript allows this to be a string literal like `"a b c"`)
                    // and the item's ref points to a synthesized intermediate symbol
                    // whose display name may be mangled by a minifier. We must print
                    // `original_name` via `printClauseAlias` so string literals stay
                    // quoted and mangling can't corrupt the foreign-module name.
                    let original = item.original_name.slice();
                    let from_name = if !original.is_empty() { original } else { name };
                    self.print_clause_alias(from_name);

                    if from_name != item.alias.slice() {
                        self.print(b" as ");
                        self.add_source_mapping(item.alias_loc);
                        self.print_clause_alias(item.alias.slice());
                    }
                }
            }
        }

        /// The name to print for a property key, if it needs no quotes.
        #[inline]
        fn key_as_identifier<'k>(
            &self,
            key: &'k E::String,
            flags: js_ast::flags::PropertySet,
        ) -> Option<&'k [u8]>
        where
            'a: 'k,
        {
            if self.dialect == Dialect::Json
                || (flags.contains(js_ast::flags::Property::PreferQuotedKey)
                    && !self.options.normalize)
            {
                None
            } else if key.is_utf8() {
                Some(key.slice8()).filter(|name| lexer::is_identifier(name))
            } else {
                lexer::is_latin1_identifier_u16(key.slice16()).then(|| key.string(self.bump))
            }
        }

        /// JavaScriptCore takes no hint from parentheses around a function.
        #[inline]
        fn keeps_function_parentheses(&self) -> bool {
            self.options.minify_restructure && self.dialect != Dialect::BunJs
        }

        /// Whether `value` is printed as the identifier `name`.
        #[inline]
        fn prints_as_name(&self, value: &Expr, name: &[u8]) -> bool {
            if self.folds_late() && self.imported_const_value(value).is_some() {
                return false;
            }
            match &value.data {
                ExprData::EIdentifier(e) => {
                    !self.is_deferred_require(e.ref_) && name == self.name_for_symbol(e.ref_)
                }
                ExprData::EImportIdentifier(e) => {
                    let symbol = self.symbols().get_const(self.symbols().follow(e.ref_));
                    self.options.input_files_for_dev_server.is_none()
                        && symbol.is_some_and(|symbol| {
                            symbol.namespace_alias.is_none()
                                && symbol.import_item_status != js_ast::ImportItemStatus::Missing
                        })
                        && name == self.name_for_symbol(e.ref_)
                }
                _ => false,
            }
        }

        fn print_raw_template_literal(&mut self, bytes: &[u8]) {
            if self.dialect != Dialect::BunJs {
                self.print(bytes);
                return;
            }

            // Translate any non-ASCII to unicode escape sequences
            // Note that this does not correctly handle malformed template literal strings
            // template literal strings can contain invalid unicode code points
            // and pretty much anything else
            //
            // we use WTF-8 here, but that's still not good enough.
            //
            let mut ascii_start: usize = 0;
            let mut is_ascii = false;
            let iter = CodepointIterator::init(bytes);
            let mut cursor = strings::Cursor::default();

            while iter.next(&mut cursor) {
                match cursor.c as u32 {
                    // unlike other versions, we only want to mutate > 0x7F
                    0..=LAST_ASCII => {
                        if !is_ascii {
                            ascii_start = cursor.i as usize;
                            is_ascii = true;
                        }
                    }
                    _ => {
                        let mut is_line_continuation = false;
                        if is_ascii {
                            let mut ascii = &bytes[ascii_start..(cursor.i as usize)];
                            let backslashes = ascii
                                .iter()
                                .rev()
                                .take_while(|&&byte| byte == b'\\')
                                .count();
                            if backslashes % 2 == 1 {
                                is_line_continuation = matches!(cursor.c, 0x2028 | 0x2029);
                                if !is_line_continuation {
                                    ascii = &ascii[..ascii.len() - 1];
                                }
                            }
                            self.print(ascii);
                            is_ascii = false;
                        }

                        match cursor.c as u32 {
                            // It still separates what stands before it from what stands after it: `$\<U+2028>{` is not `${`.
                            _ if is_line_continuation => self.print(b"\n"),
                            c @ 0..=0xFFFF => self.print(&bmp_escape(c)[..]),
                            _ => {
                                self.print(b"\\u{");
                                let _ = self.fmt(format_args!("{:x}", cursor.c));
                                self.print(b"}");
                            }
                        }
                    }
                }
            }

            if is_ascii {
                self.print(&bytes[ascii_start..]);
            }
        }

        pub(crate) fn check_stack_overflow(&self) -> crate::Result<()> {
            if self.stack_overflowed {
                return Err(crate::Error::StackOverflow);
            }
            Ok(())
        }

        pub(crate) fn print_expr(&mut self, mut expr: Expr, level: Level, in_flags: ExprFlagSet) {
            if !self.stack_check.is_safe_to_recurse() {
                self.stack_overflowed = true;
                return;
            }

            let mut flags = in_flags;
            if self.folds_late() && self.needs_late_fold(&expr, &mut flags) {
                expr = self.late_fold_with_flags(expr, flags);
            }

            match &expr.data {
                ExprData::EMissing(_) => {}
                ExprData::EUndefined(_) => {
                    self.add_source_mapping(expr.loc);
                    self.print_undefined(expr.loc, level);
                }
                ExprData::ESuper(_) => {
                    self.print_space_before_identifier();
                    self.add_source_mapping(expr.loc);
                    self.print(b"super");
                }
                ExprData::ENull(_) => {
                    self.print_space_before_identifier();
                    self.add_source_mapping(expr.loc);
                    self.print(b"null");
                }
                ExprData::EThis(_) => {
                    self.print_space_before_identifier();
                    self.add_source_mapping(expr.loc);
                    self.print(b"this");
                }
                ExprData::ESpread(e) => {
                    self.add_source_mapping(expr.loc);
                    self.print(b"...");
                    self.print_expr(e.value, Level::Comma, ExprFlag::none());
                }
                ExprData::ENewTarget(_) => {
                    self.print_space_before_identifier();
                    self.add_source_mapping(expr.loc);
                    self.print(b"new.target");
                }
                ExprData::EImportMeta(_) => {
                    self.print_space_before_identifier();
                    self.add_source_mapping(expr.loc);
                    if self.options.module_type == bundle_opts::Format::InternalBakeDev {
                        debug_assert!(self.options.hmr_ref.is_valid());
                        self.print_symbol(self.options.hmr_ref);
                        self.print(b".importMeta");
                    } else if self.options.import_meta_is_empty {
                        self.print(b"(");
                        // Not `var import_meta = {}`: in an import cycle this can run before the top of the file.
                        if self.options.import_meta_ref.is_valid() {
                            self.print_symbol(self.options.import_meta_ref);
                            self.print_space();
                            self.print(b"??=");
                            self.print_space();
                        }
                        self.print(b"{})");
                    } else if !self.options.import_meta_ref.is_valid() {
                        // Most of the time, leave it in there
                        if let Some(mi) = self.module_info() {
                            mi.flags.contains_import_meta = true;
                        }
                        self.print(b"import.meta");
                    } else {
                        // Note: The bundler will not hit this code path. The bundler will replace
                        // the ImportMeta AST node with a regular Identifier AST node.
                        //
                        // This is currently only used in Bun's runtime for CommonJS modules
                        // referencing import.meta
                        //
                        // TODO: This assertion trips when using `import.meta` with `--format=cjs`
                        debug_assert!(self.options.module_type == bundle_opts::Format::Cjs);

                        self.print_symbol(self.options.import_meta_ref);
                    }
                }
                ExprData::EImportMetaMain(data) => {
                    let has_import_meta_main = match self.options.module_type {
                        bundle_opts::Format::Esm => self.options.target != bun_ast::Target::Node,
                        // Bun loads an IIFE that was built for it as an ES module
                        bundle_opts::Format::Iife => self.options.target.is_bun(),
                        _ => false,
                    };
                    if has_import_meta_main {
                        // Node.js doesn't support import.meta.main
                        // Most of the time, leave it in there
                        let wrap = data.inverted && level.gte(Level::Prefix);
                        if wrap {
                            self.print(b"(");
                        }
                        if data.inverted {
                            self.add_source_mapping(expr.loc);
                            self.print(b"!");
                        } else {
                            self.print_space_before_identifier();
                            self.add_source_mapping(expr.loc);
                        }
                        if let Some(mi) = self.module_info() {
                            mi.flags.contains_import_meta = true;
                        }
                        self.print(b"import.meta.main");
                        if wrap {
                            self.print(b")");
                        }
                    } else {
                        debug_assert!(
                            self.options.module_type != bundle_opts::Format::InternalBakeDev
                        );

                        let wrap = level.gte(Level::Equals);
                        if wrap {
                            self.print(b"(");
                        }
                        self.print_space_before_identifier();
                        self.add_source_mapping(expr.loc);

                        if let Some(require) = self.options.require_ref {
                            self.print_symbol(require);
                        } else {
                            self.print(b"require");
                        }

                        if data.inverted {
                            self.print_whitespacer(ws!(b".main != "));
                        } else {
                            self.print_whitespacer(ws!(b".main == "));
                        }

                        if self.options.module_type == bundle_opts::Format::Iife {
                            // A script in a browser has no "module"
                            self.print(b"(typeof module");
                            self.print_whitespacer(ws!(b" == \"object\" && module)"));
                        } else if self.options.target == bun_ast::Target::Node {
                            // "__require.module"
                            if let Some(require) = self.options.require_ref {
                                self.print_symbol(require);
                                self.print(b".module");
                            } else {
                                self.print(b"module");
                            }
                        } else if self.options.commonjs_module_ref.is_valid() {
                            self.print_symbol(self.options.commonjs_module_ref);
                        } else {
                            self.print(b"module");
                        }
                        if wrap {
                            self.print(b")");
                        }
                    }
                }
                ExprData::ESpecial(special) => match special {
                    E::Special::Count(counter) => {
                        self.print_counter(*counter, Event::Reached, 1);
                        self.print(b"(0)");
                    }
                    E::Special::ModuleExports => {
                        self.print_space_before_identifier();
                        self.add_source_mapping(expr.loc);

                        if self.options.commonjs_module_exports_assigned_deoptimized {
                            if self.options.commonjs_module_ref.is_valid() {
                                self.print_symbol(self.options.commonjs_module_ref);
                            } else {
                                self.print(b"module");
                            }
                            self.print(b".exports");
                        } else {
                            self.print_symbol(self.options.commonjs_named_exports_ref);
                        }
                    }
                    E::Special::HotEnabled => {
                        debug_assert!(
                            self.options.module_type == bundle_opts::Format::InternalBakeDev
                        );
                        self.print_symbol(self.options.hmr_ref);
                        self.print(b".indirectHot");
                    }
                    E::Special::HotData => {
                        debug_assert!(
                            self.options.module_type == bundle_opts::Format::InternalBakeDev
                        );
                        self.print_symbol(self.options.hmr_ref);
                        self.print(b".data");
                    }
                    E::Special::HotAccept => {
                        debug_assert!(
                            self.options.module_type == bundle_opts::Format::InternalBakeDev
                        );
                        self.print_symbol(self.options.hmr_ref);
                        self.print(b".accept");
                    }
                    E::Special::HotAcceptVisited => {
                        debug_assert!(
                            self.options.module_type == bundle_opts::Format::InternalBakeDev
                        );
                        self.print_symbol(self.options.hmr_ref);
                        self.print(b".acceptSpecifiers");
                    }
                    E::Special::HotDisabled => {
                        debug_assert!(
                            self.options.module_type != bundle_opts::Format::InternalBakeDev
                        );
                        self.print_expr(
                            Expr {
                                data: ExprData::EUndefined(E::Undefined {}),
                                loc: expr.loc,
                            },
                            level,
                            in_flags,
                        );
                    }
                    E::Special::InlinedMacroResult => {
                        self.assignment_to_macro_result.get_or_insert(expr.loc);
                    }
                    E::Special::ResolvedSpecifierString(index) => {
                        debug_assert!(
                            self.options.module_type == bundle_opts::Format::InternalBakeDev
                        );
                        self.print_string_literal_utf8(
                            self.import_record(*index as usize).path.pretty,
                            true,
                        );
                    }
                },
                ExprData::ECommonjsExportIdentifier(id) => {
                    self.print_commonjs_export_identifier(*id, expr.loc, false);
                }
                ExprData::ENew(e) => {
                    let has_pure_comment = e.can_be_unwrapped_if_unused == E::CallUnwrap::IfUnused
                        && self.options.print_dce_annotations;
                    let wrap =
                        level.gte(Level::Call) || (has_pure_comment && level.gte(Level::Postfix));

                    if wrap {
                        self.print(b"(");
                    }

                    if has_pure_comment {
                        self.print_pure();
                    }

                    self.print_space_before_identifier();
                    self.add_source_mapping(expr.loc);
                    self.print(b"new");
                    self.print_space();
                    self.print_expr(e.target, Level::New, ExprFlag::is_new_target());
                    let args = e.args.slice();
                    if !args.is_empty() || level.gte(Level::Postfix) {
                        self.print(b"(");

                        self.print_call_args(args);

                        if e.close_parens_loc.start > expr.loc.start {
                            self.add_source_mapping(e.close_parens_loc);
                        }

                        self.print(b")");
                    }

                    if wrap {
                        self.print(b")");
                    }
                }
                ExprData::ECall(e) => {
                    js_ast::prefetch_after(&raw const **e);
                    js_ast::prefetch_after(e.args.as_ptr());
                    if let Some(value) = self.value_of_pure_iife(e, level) {
                        return self.print_expr(value, level, flags);
                    }

                    let mut wrap = level.gte(Level::New) || flags.contains(ExprFlag::IsNewTarget);
                    let mut target_flags = ExprFlag::none();
                    if e.optional_chain.is_none() {
                        target_flags = ExprFlag::has_non_optional_chain_parent();
                    } else if flags.contains(ExprFlag::HasNonOptionalChainParent) {
                        wrap = true;
                    }

                    let has_pure_comment = e.can_be_unwrapped_if_unused == E::CallUnwrap::IfUnused
                        && self.options.print_dce_annotations;
                    if has_pure_comment && level.gte(Level::Postfix) {
                        wrap = true;
                    }

                    if wrap {
                        self.print(b"(");
                    }

                    if has_pure_comment {
                        self.print_pure();
                    }
                    let target = self.late_fold(e.target);
                    // We only want to generate an unbound eval() in CommonJS
                    let is_unbound_eval = e.kind != E::CallKind::DirectEval
                        && self.is_unbound_eval_identifier(target)
                        && e.optional_chain.is_none();

                    let is_indirect = is_unbound_eval || self.must_drop_this(e.kind, &target);
                    self.print_callee(target, false, is_indirect, target_flags);

                    if e.optional_chain == Some(js_ast::OptionalChain::Start) {
                        self.print(b"?.");
                    }
                    self.add_source_mapping_of_call(&target);
                    self.print(b"(");
                    let args = e.args.slice();

                    self.print_call_args(args);
                    if e.close_paren_loc.start > expr.loc.start {
                        self.add_source_mapping(e.close_paren_loc);
                    }
                    self.print(b")");
                    if wrap {
                        self.print(b")");
                    }
                }
                ExprData::ERequireMain => {
                    self.print_space_before_identifier();
                    self.add_source_mapping(expr.loc);

                    if let Some(require_ref) = self.options.require_ref {
                        self.print_symbol(require_ref);
                        self.print(b".main");
                    } else if self.options.module_type == bundle_opts::Format::InternalBakeDev {
                        self.print(b"false"); // there is no true main entry point
                    } else {
                        self.print(b"require.main");
                    }
                }
                ExprData::ERequireCallTarget => {
                    self.print_space_before_identifier();
                    self.add_source_mapping(expr.loc);

                    if let Some(require_ref) = self.options.require_ref {
                        self.print_symbol(require_ref);
                    } else if self.options.module_type == bundle_opts::Format::InternalBakeDev {
                        self.print_symbol(self.options.hmr_ref);
                        self.print(b".require");
                    } else {
                        self.print(b"require");
                    }
                }
                ExprData::ERequireResolveCallTarget => {
                    self.print_space_before_identifier();
                    self.add_source_mapping(expr.loc);

                    if let Some(require_ref) = self.options.require_ref {
                        self.print_symbol(require_ref);
                        self.print(b".resolve");
                    } else if self.options.module_type == bundle_opts::Format::InternalBakeDev {
                        self.print_symbol(self.options.hmr_ref);
                        self.print(b".requireResolve");
                    } else {
                        self.print(b"require.resolve");
                    }
                }
                ExprData::ERequireString(e) => {
                    self.add_source_mapping(expr.loc);
                    self.print_require_or_import_expr(
                        e.import_record_index,
                        e.unwrapped_id.is_some(),
                        &[],
                        Expr::EMPTY,
                        level,
                        flags,
                    );
                }
                ExprData::ERequireResolveString(e) => {
                    let wrap = level.gte(Level::New) || flags.contains(ExprFlag::IsNewTarget);
                    if wrap {
                        self.print(b"(");
                    }

                    self.print_space_before_identifier();
                    self.add_source_mapping(expr.loc);

                    if let Some(require_ref) = self.options.require_ref {
                        self.print_symbol(require_ref);
                        self.print(b".resolve");
                    } else if self.options.module_type == bundle_opts::Format::InternalBakeDev {
                        self.print_symbol(self.options.hmr_ref);
                        self.print(b".requireResolve");
                    } else {
                        self.print(b"require.resolve");
                    }

                    self.print(b"(");
                    self.print_string_literal_utf8(
                        self.import_record(e.import_record_index as usize).path.text,
                        true,
                    );
                    self.print(b")");

                    if wrap {
                        self.print(b")");
                    }
                }
                ExprData::EImport(e) => {
                    // Handle non-string expressions
                    if let Some(phase) = e.phase_without_record() {
                        let wrap = level.gte(Level::New) || flags.contains(ExprFlag::IsNewTarget);
                        if wrap {
                            self.print(b"(");
                        }

                        self.print_space_before_identifier();
                        self.add_source_mapping(expr.loc);
                        let is_dev_server =
                            self.options.module_type == bundle_opts::Format::InternalBakeDev;
                        let has_loader = self.dialect == Dialect::BunJs;
                        if is_dev_server && !(has_loader && phase == ImportPhase::Defer) {
                            self.print_dev_server_import_call_start(phase);
                        } else {
                            self.print_import_call_start(phase);
                        }
                        self.print_expr_comments(self.options.trivia.import_comments.at(expr.loc));
                        self.print_expr(e.expr, Level::Comma, ExprFlag::none());

                        if !e.options.is_missing() {
                            self.print_whitespacer(ws!(b", "));
                            self.print_expr(e.options, Level::Comma, ExprFlagSet::empty());
                        }
                        // On the server, Bun's own loader finds a source that is not in the bundle.
                        if is_dev_server && has_loader && phase == ImportPhase::Source {
                            if e.options.is_missing() {
                                self.print(b", void 0");
                            }
                            self.print(b", (id, opts) => import.source(id, opts)");
                        }

                        self.print(b")");
                        if wrap {
                            self.print(b")");
                        }
                    } else if let record = self.import_record(e.import_record_index as usize)
                        && record
                            .flags
                            .contains(ImportRecordFlags::IMPORTS_BUNDLED_SOURCE)
                        && record.phase == ImportPhase::Evaluation
                    {
                        let wrap = level.gte(Level::New) || flags.contains(ExprFlag::IsNewTarget);
                        if wrap {
                            self.print(b"(");
                        }
                        self.add_source_mapping(expr.loc);
                        self.print_require_or_import_expr(
                            e.import_record_index,
                            false,
                            &[],
                            e.options,
                            Level::Postfix,
                            ExprFlagSet::empty(),
                        );
                        self.print_whitespacer(ws!(b".then((m) => m.default)"));
                        if wrap {
                            self.print(b")");
                        }
                    } else {
                        self.add_source_mapping(expr.loc);
                        self.print_require_or_import_expr(
                            e.import_record_index,
                            false,
                            self.options.trivia.import_comments.at(expr.loc),
                            e.options,
                            level,
                            flags,
                        );
                    }
                }
                ExprData::EDot(e) => {
                    js_ast::prefetch_after(&raw const **e);
                    let is_optional_chain = e.optional_chain == Some(js_ast::OptionalChain::Start);

                    let mut wrap = false;
                    if e.optional_chain.is_none() {
                        flags.insert(ExprFlag::HasNonOptionalChainParent);

                        // Inline cross-module TypeScript enum references here
                        if e.is_import_property_use
                            && let Some(inlined) =
                                self.try_to_get_imported_enum_value(e.target, &e.name)
                        {
                            self.print_inlined_enum(inlined, &e.name, level, expr.loc);
                            return;
                        }
                        if e.is_import_property_use
                            && let Some(binding) = self.import_member_binding(e.target, &e.name)
                        {
                            self.print_expr(binding, level, flags);
                            return;
                        }
                    } else {
                        if !flags.is_disjoint(ExprFlag::ENDS_OPTIONAL_CHAIN) {
                            wrap = true;
                            self.print(b"(");
                        }
                        flags -= ExprFlag::ENDS_OPTIONAL_CHAIN;
                    }

                    self.print_expr(
                        e.target,
                        Level::Postfix,
                        (flags & ExprFlag::ENDS_OPTIONAL_CHAIN) | ExprFlag::IsPropertyAccessTarget,
                    );

                    if lexer::is_identifier(&e.name) {
                        if is_optional_chain {
                            self.print(b"?.");
                        } else {
                            if self.prev_num_end == self.writer.written() {
                                // "1.toString" is a syntax error, so print "1 .toString" instead
                                self.print(b" ");
                            }
                            self.print(b".");
                        }

                        self.print_newline_past_line_limit();
                        self.add_source_mapping(e.name_loc);
                        self.print_identifier(&e.name);
                    } else {
                        if is_optional_chain {
                            self.print(b"?.[");
                        } else {
                            self.print(b"[");
                        }
                        self.print_string_literal_utf8(&e.name, false);
                        self.print(b"]");
                    }

                    if wrap {
                        self.print(b")");
                    }
                }
                ExprData::EIndex(e) => {
                    let mut wrap = false;
                    if e.optional_chain.is_none() {
                        flags.insert(ExprFlag::HasNonOptionalChainParent);

                        if e.is_import_property_use
                            && let Some(str) = e.index.data.as_e_string()
                        {
                            let str = str.flattened(self.bump);
                            if str.is_utf8() {
                                if let Some(value) =
                                    self.try_to_get_imported_enum_value(e.target, str.slice8())
                                {
                                    self.print_inlined_enum(value, str.slice8(), level, expr.loc);
                                    return;
                                }
                            }
                        }
                        if e.is_import_property_use
                            && let Some(str) = e.index.unwrap_inlined().data.as_e_string()
                            && let str = str.flattened(self.bump)
                            && str.is_utf8()
                            && let Some(binding) =
                                self.import_member_binding(e.target, str.slice8())
                        {
                            self.print_expr(binding, level, flags);
                            return;
                        }
                    } else {
                        if !flags.is_disjoint(ExprFlag::ENDS_OPTIONAL_CHAIN) {
                            wrap = true;
                            self.print(b"(");
                        }
                        flags -= ExprFlag::ENDS_OPTIONAL_CHAIN;
                    }

                    self.print_expr(
                        e.target,
                        Level::Postfix,
                        (flags & ExprFlag::ENDS_OPTIONAL_CHAIN) | ExprFlag::IsPropertyAccessTarget,
                    );

                    let is_optional_chain_start =
                        e.optional_chain == Some(js_ast::OptionalChain::Start);
                    if is_optional_chain_start {
                        self.print(b"?.");
                    }

                    match &e.index.data {
                        ExprData::EPrivateIdentifier(priv_) => {
                            if !is_optional_chain_start {
                                if self.prev_num_end == self.writer.written() {
                                    // "1.#a" is a syntax error, so print "1 .#a" instead
                                    self.print(b" ");
                                }
                                self.print(b".");
                            }
                            self.print_symbol_at(e.index.loc, priv_.ref_);
                        }
                        _ => {
                            self.print(b"[");
                            self.add_source_mapping(e.index.loc);
                            self.print_expr(e.index, Level::Lowest, ExprFlag::none());
                            self.print(b"]");
                        }
                    }

                    if wrap {
                        self.print(b")");
                    }
                }
                ExprData::EIf(e) => {
                    if expr.loc.is_empty() && self.try_to_print_dotted_type(e, level, flags) {
                        return;
                    }

                    let wrap = level.gte(Level::Conditional);
                    if wrap {
                        self.print(b"(");
                        flags.remove(ExprFlag::ForbidIn);
                    }
                    // "((a?.b) ? c : d)()": libraries find a match in the "return ((" of `fn.toString()`.
                    let inherited = ExprFlag::ForbidIn | ExprFlag::HasNonOptionalChainParent;
                    self.print_expr(
                        e.test,
                        Level::Conditional,
                        (flags & inherited) | ExprFlag::ParentWasUnaryOrBinaryOrIfTest,
                    );
                    self.print_space();
                    self.print(b"?");
                    self.print_newline_past_line_limit();
                    self.print_space();
                    self.print_expr(e.yes, Level::Yield, ExprFlag::none());
                    self.print_space();
                    self.print(b":");
                    self.print_newline_past_line_limit();
                    self.print_space();
                    self.print_expr(e.no, Level::Yield, flags & ExprFlag::ForbidIn);
                    if wrap {
                        self.print(b")");
                    }
                }
                ExprData::EArrow(e) => {
                    if self.keeps_names() && self.keep_expr_symbol_name(expr, level, flags) {
                        return;
                    }
                    let wrap = level.gte(Level::Assign)
                        || (e.flags.contains(js_ast::flags::Arrow::IsParenthesized)
                            && self.keeps_function_parentheses());

                    if wrap {
                        self.print(b"(");
                        flags.remove(ExprFlag::ForbidIn);
                    }

                    if expr.has_no_side_effects_comment() {
                        self.print_no_side_effects_comment();
                    }
                    if e.is_async {
                        self.add_source_mapping(expr.loc);
                        self.print_space_before_identifier();
                        self.print(b"async");
                        self.print_space();
                    }

                    let was_in_function = self.is_in_function;
                    self.is_in_function |= !e.body.loc.is_empty();
                    self.print_fn_args(
                        if e.is_async { None } else { Some(expr.loc) },
                        &e.args,
                        e.has_rest_arg,
                    );
                    self.print_whitespacer(ws!(b" => "));

                    let mut was_printed = false;
                    if e.body.stmts.len() == 1 && e.prefer_expr {
                        if let StmtData::SReturn(ret) = slice_of(e.body.stmts)[0].data {
                            if let Some(val) = &ret.value {
                                self.arrow_expr_start = self.writer.written();
                                self.print_expr(*val, Level::Comma, flags & ExprFlag::ForbidIn);
                                was_printed = true;
                            }
                        }
                    }

                    if !was_printed {
                        self.print_block(e.body.loc, slice_of(e.body.stmts), None);
                    }
                    self.is_in_function = was_in_function;

                    if wrap {
                        self.print(b")");
                    }
                }
                ExprData::EFunction(e) => {
                    if self.keeps_names() && self.keep_expr_symbol_name(expr, level, flags) {
                        return;
                    }
                    let n = self.writer.written();
                    let wrap = self.stmt_start == n
                        || self.export_default_start == n
                        || (e.func.flags.contains(G::FnFlags::IsParenthesized)
                            && self.keeps_function_parentheses());

                    if wrap {
                        self.print(b"(");
                    }

                    if expr.has_no_side_effects_comment() {
                        self.print_no_side_effects_comment();
                    }
                    self.print_space_before_identifier();
                    self.add_source_mapping(expr.loc);
                    if e.func.flags.contains(G::FnFlags::IsAsync) {
                        self.print(b"async ");
                    }
                    self.print(b"function");
                    if e.func.flags.contains(G::FnFlags::IsGenerator) {
                        self.print(b"*");
                        self.print_space();
                    }

                    if let Some(sym) = &e.func.name {
                        self.print_space_before_identifier();
                        self.print_symbol_at(sym.loc, sym.ref_);
                    }

                    self.print_func(&e.func);
                    if wrap {
                        self.print(b")");
                    }
                }
                ExprData::EClass(e) => {
                    if self.keeps_names() && self.keep_expr_symbol_name(expr, level, flags) {
                        return;
                    }
                    let n = self.writer.written();
                    let wrap = self.stmt_start == n || self.export_default_start == n;
                    if wrap {
                        self.print(b"(");
                    }

                    self.print_space_before_identifier();
                    self.add_source_mapping(expr.loc);
                    self.print(b"class");
                    if let Some(name) = &e.class_name {
                        self.print(b" ");
                        self.print_symbol_at(name.loc, name.ref_);
                    }
                    self.print_class(e);
                    if wrap {
                        self.print(b")");
                    }
                }
                ExprData::EArray(e) => {
                    self.add_source_mapping(expr.loc);
                    self.print(b"[");
                    let items = e.items.slice();
                    if !items.is_empty() {
                        if !e.is_single_line {
                            self.indent();
                        }

                        for (i, item) in items.iter().enumerate() {
                            if i != 0 {
                                self.print_comma(e.is_single_line);
                                if e.is_single_line {
                                    self.print_space();
                                }
                            }
                            if !e.is_single_line {
                                self.print_newline();
                                self.print_indent();
                            }
                            self.print_expr(*item, Level::Comma, ExprFlag::none());

                            if i == items.len() - 1 && matches!(item.data, ExprData::EMissing(_)) {
                                // Make sure there's a comma after trailing missing items
                                self.print(b",");
                            }
                        }

                        if !e.is_single_line {
                            self.unindent();
                            self.print_newline();
                            self.print_indent();
                        }
                    }

                    if e.close_bracket_loc.start > expr.loc.start {
                        self.add_source_mapping(e.close_bracket_loc);
                    }

                    self.print(b"]");
                }
                ExprData::EObject(e) => {
                    let n = self.writer.written();
                    let wrap = if self.dialect == Dialect::Json {
                        false
                    } else {
                        self.stmt_start == n || self.arrow_expr_start == n
                    };

                    let props = e.properties.slice();
                    let is_deferred = |it: &&G::Property| {
                        (it.flags).contains(js_ast::flags::Property::IsDeferredRequire)
                    };
                    let is_lazy = self.options.has_deferred_requires
                        && props.iter().any(|it| is_deferred(&it));
                    if wrap {
                        self.print(b"(");
                    }
                    if is_lazy {
                        self.print_space_before_identifier();
                        self.print(b"$Bun_lazy(");
                    }
                    self.add_source_mapping(expr.loc);
                    self.print(b"{");
                    if !props.is_empty() {
                        if !e.is_single_line || self.dialect == Dialect::Json {
                            self.indent();
                        }

                        if e.is_single_line && self.dialect != Dialect::Json {
                            self.print_space();
                        } else {
                            self.print_newline();
                            self.print_indent();
                        }
                        self.print_property(&props[0]);

                        if props.len() > 1 {
                            for property in &props[1..] {
                                self.print_comma(e.is_single_line);
                                if e.is_single_line && self.dialect != Dialect::Json {
                                    self.print_space();
                                } else {
                                    self.print_newline();
                                    self.print_indent();
                                }
                                self.print_property(property);
                            }
                        }

                        if e.is_single_line && self.dialect != Dialect::Json {
                            self.print_space();
                        } else {
                            self.unindent();
                            self.print_newline();
                            self.print_indent();
                        }
                    }
                    if e.close_brace_loc.start > expr.loc.start {
                        self.add_source_mapping(e.close_brace_loc);
                    }
                    self.print(b"}");
                    if is_lazy {
                        for key in props.iter().filter(is_deferred).filter_map(|it| it.key) {
                            self.print(b",");
                            self.print_expr(key, Level::Comma, ExprFlag::none());
                        }
                        self.print(b")");
                    }
                    if wrap {
                        self.print(b")");
                    }
                }
                ExprData::EObjectJSON(e) => {
                    let e = e.get();
                    let n = self.writer.written();
                    let wrap = self.dialect != Dialect::Json
                        && (self.stmt_start == n || self.arrow_expr_start == n);
                    if wrap {
                        self.print(b"(");
                    }
                    self.add_source_mapping(expr.loc);
                    self.print_object_json(e);
                    if wrap {
                        self.print(b")");
                    }
                }
                ExprData::EArrayJSON(e) => {
                    self.add_source_mapping(expr.loc);
                    self.print_array_json(e.get());
                }
                ExprData::EBoolean(e) | ExprData::EBranchBoolean(e) => {
                    self.add_source_mapping(expr.loc);
                    if self.options.minify_syntax {
                        if level.gte(Level::Prefix) {
                            self.print(if e.value { b"(!0)" } else { b"(!1)" });
                        } else {
                            self.print(if e.value { b"!0" } else { b"!1" });
                        }
                    } else {
                        self.print_space_before_identifier();
                        self.print(if e.value {
                            b"true".as_slice()
                        } else {
                            b"false".as_slice()
                        });
                    }
                }
                ExprData::EString(e) => {
                    // The `--no-bundle` data-loader path prints the TOML AST
                    // as-is; the bundler lowers these to a real call first.
                    if let Some(kind) = e.toml_datetime() {
                        let wrap = level.gte(Level::New) || flags.contains(ExprFlag::IsNewTarget);
                        if wrap {
                            self.print(b"(");
                        }
                        self.print_space_before_identifier();
                        self.add_source_mapping(expr.loc);
                        self.print(b"Temporal.");
                        self.print(kind.temporal_class());
                        self.print(b".from(\"");
                        // Always ASCII (validated by the TOML scanner); no escaping.
                        self.print(e.slice8());
                        self.print(b"\")");
                        if wrap {
                            self.print(b")");
                        }
                        return;
                    }

                    let e = e.flattened(self.bump);
                    self.add_source_mapping(expr.loc);

                    // If this was originally a template literal, print it as one as long as we're not minifying.
                    // One that is a whole statement stays a template literal: as a string it could be a directive.
                    if e.prefer_template
                        && (!self.options.minify_syntax
                            || (level == Level::Lowest
                                && flags.contains(ExprFlag::ExprResultIsUnused)))
                    {
                        self.print(b"`");
                        self.print_string_characters_e_string(&e, b'`');
                        self.print(b"`");
                        return;
                    }

                    self.print_string_literal_e_string(&e, true);
                }
                ExprData::ETemplate(e) => self.print_template(expr.loc, e, flags),
                ExprData::ERegExp(e) => {
                    self.add_source_mapping(expr.loc);
                    self.print_reg_exp_literal(e);
                }
                ExprData::EBigInt(e) => {
                    self.print_space_before_identifier();
                    self.add_source_mapping(expr.loc);
                    self.print(&e.value[..]);
                    self.print(b'n');
                }
                ExprData::ENumber(e) => {
                    self.add_source_mapping(expr.loc);
                    self.print_number(e.value(), level);
                }
                ExprData::EIdentifier(e) => {
                    let name = self.name_for_symbol(e.ref_);
                    let is_called = self.is_deferred_require(e.ref_);
                    let n = self.writer.written();
                    // "let[x]" would start a declaration, and "async of" an arrow function
                    let wrap = (name == b"let"
                        && (n == self.for_init_start
                            || (n == self.stmt_start
                                && flags.contains(ExprFlag::IsPropertyAccessTarget))))
                        || (flags.contains(ExprFlag::IsFollowedByOf) && name == b"async")
                        || is_called;

                    if wrap {
                        self.print(b"(");
                    }

                    self.print_space_before_identifier();
                    self.add_source_mapping_for_name(expr.loc, name, e.ref_);
                    self.print_identifier(name);
                    if is_called {
                        // A `var` can be read before its declaration.
                        self.print(b"?.()");
                    }

                    if wrap {
                        self.print(b")");
                    }
                }
                ExprData::EImportIdentifier(e) => {
                    // Potentially use a property access instead of an identifier
                    let mut did_print = false;

                    let ref_ = self.follow_import(*e);
                    let symbol = self.symbols().get_const(ref_).unwrap();

                    if symbol.import_item_status == js_ast::ImportItemStatus::Missing {
                        self.print_undefined(expr.loc, level);
                        did_print = true;
                    } else if let Some(namespace) = &symbol.namespace_alias {
                        if (namespace.import_record_index as usize) < self.import_records.len() {
                            let import_record =
                                self.import_record(namespace.import_record_index as usize);
                            if namespace.was_originally_property_access {
                                did_print = true;
                                self.print_space_before_identifier();
                                self.add_source_mapping(expr.loc);
                                self.print_namespace_alias(
                                    import_record,
                                    namespace,
                                    e.prefer_quoted_key(),
                                );
                            } else if import_record
                                .flags
                                .contains(ImportRecordFlags::WAS_ORIGINALLY_REQUIRE)
                                && import_record.path.is_disabled
                            {
                                self.add_source_mapping(expr.loc);

                                if import_record.flags.contains(
                                    ImportRecordFlags::HANDLES_IMPORT_ERRORS
                                        | ImportRecordFlags::WAS_UNRESOLVED,
                                ) {
                                    self.print_require_error(import_record.path.text);
                                } else {
                                    self.print_disabled_import();
                                }
                                did_print = true;
                            }
                        }

                        if !did_print {
                            did_print = true;
                            self.print_space_before_identifier();
                            self.add_source_mapping(expr.loc);
                            self.print_symbol(namespace.namespace_ref);
                            let alias = namespace.alias.slice();
                            if !e.prefer_quoted_key() && lexer::is_identifier(alias) {
                                self.print(b".");
                                // TODO: addSourceMappingForName
                                self.print_identifier(alias);
                            } else {
                                self.print(b"[");
                                // TODO: addSourceMappingForName
                                self.print_string_literal_utf8(alias, false);
                                self.print(b"]");
                            }
                        }
                    }

                    if !did_print {
                        self.print_space_before_identifier();
                        self.print_symbol_at(expr.loc, e.ref_);
                    }
                }
                ExprData::EAwait(e) => {
                    let wrap = level.gte(Level::Prefix);
                    if wrap {
                        self.print(b"(");
                    }

                    self.print_space_before_identifier();
                    self.add_source_mapping(expr.loc);
                    self.print(b"await");
                    self.print_space();
                    self.print_expr(e.value, Level::Prefix.sub(1), ExprFlag::none());

                    if wrap {
                        self.print(b")");
                    }
                }
                ExprData::EYield(e) => {
                    let wrap = level.gte(Level::Assign);
                    if wrap {
                        self.print(b"(");
                        flags.remove(ExprFlag::ForbidIn);
                    }

                    self.print_space_before_identifier();
                    self.add_source_mapping(expr.loc);
                    self.print(b"yield");

                    if let Some(val) = &e.value {
                        if e.is_star {
                            self.print(b"*");
                        }
                        self.print_space();
                        self.print_expr(*val, Level::Yield, flags & ExprFlag::ForbidIn);
                    }

                    if wrap {
                        self.print(b")");
                    }
                }
                ExprData::EUnary(e) => {
                    let entry: &'static OpInfo = Op::TABLE.get_ptr_const(e.op);
                    let wrap = level.gte(entry.level);

                    if wrap {
                        self.print(b"(");
                    }

                    if !Op::Code::is_prefix(e.op) {
                        self.print_expr(e.value, Level::Postfix.sub(1), ExprFlag::none());
                    }

                    if entry.is_keyword {
                        self.print_space_before_identifier();
                        self.add_source_mapping(expr.loc);
                        self.print(entry.text);
                        self.print_space();
                    } else {
                        self.print_space_before_operator(e.op);
                        if Op::Code::is_prefix(e.op) {
                            self.add_source_mapping(expr.loc);
                        }
                        self.print(entry.text);
                        self.prev_op = e.op;
                        self.prev_op_end = self.writer.written();
                    }

                    if Op::Code::is_prefix(e.op) {
                        // Never turn "typeof (0, x)" into "typeof x" or "delete (0, x)" into "delete x"
                        if (e.op == Op::Code::UnTypeof && !e.flags.contains(E::UnaryFlags::WAS_ORIGINALLY_TYPEOF_IDENTIFIER) && self.is_unbound_identifier(&e.value))
                        || (e.op == Op::Code::UnDelete && !e.flags.contains(E::UnaryFlags::WAS_ORIGINALLY_DELETE_OF_IDENTIFIER_OR_PROPERTY_ACCESS) && is_identifier_or_numeric_constant_or_property_access(&e.value))
                    {
                        self.print(b"(0,");
                        self.print_space();
                        self.print_expr(e.value, Level::Prefix.sub(1), ExprFlag::none());
                        self.print(b")");
                    } else {
                        self.print_expr(e.value, Level::Prefix.sub(1), ExprFlag::ParentWasUnaryOrBinaryOrIfTest.into());
                    }
                    }

                    if wrap {
                        self.print(b")");
                    }
                }
                ExprData::EBinary(e) => {
                    js_ast::prefetch_after(&raw const **e);
                    // The handling of binary expressions is convoluted because we're using
                    // iteration on the heap instead of recursion on the call stack to avoid
                    // stack overflow for deeply-nested ASTs.
                    let mut v = BinaryExpressionVisitor {
                        e: *e,
                        _phantom: core::marker::PhantomData,
                        level,
                        flags,
                        left_level: Level::Lowest,
                        left_flags: ExprFlag::none(),
                        entry: Op::TABLE.get_ptr_const(e.op),
                        wrap: false,
                        right_level: Level::Lowest,
                    };

                    // Use a single stack to reduce allocation overhead
                    let stack_bottom = self.binary_expression_stack.len();

                    loop {
                        if !self.binary_check_and_prepare(&mut v) {
                            break;
                        }

                        let left = v.e.left;

                        // Stop iterating if iteration doesn't apply to the left node
                        let ExprData::EBinary(lb) = left.data else {
                            self.print_expr(left, v.left_level, v.left_flags);
                            self.binary_visit_right_and_finish(&v);
                            break;
                        };

                        // Only allocate heap memory on the stack for nested binary expressions
                        let next = BinaryExpressionVisitor {
                            e: lb,
                            _phantom: core::marker::PhantomData,
                            level: v.left_level,
                            flags: v.left_flags,
                            left_level: Level::Lowest,
                            left_flags: ExprFlag::none(),
                            entry: Op::TABLE.get_ptr_const(lb.op), // overwritten in checkAndPrepare
                            wrap: false,
                            right_level: Level::Lowest,
                        };
                        self.binary_expression_stack.push(v);
                        v = next;
                    }

                    // Process all binary operations from the deepest-visited node back toward
                    // our original top-level binary operation
                    while self.binary_expression_stack.len() > stack_bottom {
                        let last = self.binary_expression_stack.pop().unwrap();
                        self.binary_visit_right_and_finish(&last);
                    }
                }
                ExprData::EInlinedEnum(e) => {
                    self.print_expr(e.value, level, flags);
                    if !self.options.minify_whitespace && !self.options.minify_identifiers {
                        self.print(b" /* ");
                        self.print(&*self.escape_comment(&e.comment));
                        self.print(b" */");
                    }
                }
                ExprData::ENameOfSymbol(e) => {
                    let name = self.mangled_prop_name(e.ref_);
                    self.add_source_mapping_for_name(expr.loc, name, e.ref_);

                    if !self.options.minify_whitespace && e.has_property_key_comment {
                        self.print(b" /* @__KEY__ */");
                    }

                    self.print(b'"');
                    self.print_string_characters_utf8(name, b'"');
                    self.print(b'"');
                }
                ExprData::EJsxElement(e) => self.print_jsx_element(expr.loc, e, level),
                ExprData::EJsxText(e) => {
                    self.add_source_mapping(expr.loc);
                    self.print(e.raw.slice());
                }
                ExprData::EPrivateIdentifier(_) => {
                    if cfg!(debug_assertions) {
                        Output::panic(format_args!(
                            "Unexpected expression of type .{}",
                            expr.data.tag_name()
                        ));
                    }
                }
            }
        }

        /// Inlined, this would be half of the frame of `print_expr`, which limits how deep expressions nest.
        #[inline(never)]
        fn print_template(&mut self, loc: bun_ast::Loc, e: &E::Template, flags: ExprFlagSet) {
            // Print from a thread-local shallow copy of the template
            // node. The fold below must NOT be persisted into the
            // shared AST: during bundling the same module's parts can
            // be printed concurrently into multiple chunks
            // (multi-entry, non-split builds), so writing the folded
            // template back through the arena pointer
            // would be a cross-thread data race. Re-prints recompute
            // the identical fold, so emitted output is unchanged.
            let mut e = E::Template {
                tag: e.tag,
                parts: e.parts,
                head: match &e.head {
                    E::TemplateContents::Cooked(c) => {
                        E::TemplateContents::Cooked(c.shallow_clone())
                    }
                    E::TemplateContents::Raw(r) => E::TemplateContents::Raw(*r),
                },
            };
            if e.tag.is_none() && (self.options.minify_syntax || self.was_lazy_export) {
                // `TemplatePart` is structurally
                // `Copy` but `EString` doesn't derive it; field-wise copy.
                #[inline]
                fn part_clone(p: &E::TemplatePart) -> E::TemplatePart {
                    E::TemplatePart {
                        value: p.value,
                        tail_loc: p.tail_loc,
                        tail: match &p.tail {
                            E::TemplateContents::Cooked(c) => {
                                E::TemplateContents::Cooked(c.shallow_clone())
                            }
                            E::TemplateContents::Raw(r) => E::TemplateContents::Raw(*r),
                        },
                    }
                }

                // Bump-allocated (printer arena) so the folded
                // template's parts outlive the inner block: the
                // thread-local `e` above keeps the parts slice alive
                // through the print loop at the end of this function.
                let mut replaced = bun_alloc::ArenaVec::<E::TemplatePart>::new_in(self.bump);
                for (i, _part) in e.parts().iter().enumerate() {
                    let mut part = part_clone(_part);
                    let inlined_value: Option<Expr> = match &part.value.data {
                        ExprData::ENameOfSymbol(e2) => Some(Expr::init(
                            E::String::init(self.mangled_prop_name(e2.ref_)),
                            part.value.loc,
                        )),
                        _ => None,
                    };

                    if let Some(value) = inlined_value {
                        if replaced.is_empty() {
                            replaced.extend(e.parts()[..i].iter().map(part_clone));
                        }
                        part.value = value;
                        replaced.push(part);
                    } else if !replaced.is_empty() {
                        replaced.push(part);
                    }
                }

                if !replaced.is_empty() {
                    // Build a
                    // local `Template` (not a StoreRef alias) so `fold`'s
                    // `mem::take(self.head)` doesn't clobber the AST node.
                    // `replaced` is leaked into the bump arena, so the
                    // parts slice stays valid past this block.
                    let parts_slice = js_ast::StoreSlice::from_bump(replaced);
                    let mut copy = E::Template {
                        tag: e.tag,
                        parts: parts_slice,
                        head: match &e.head {
                            E::TemplateContents::Cooked(c) => {
                                E::TemplateContents::Cooked(c.shallow_clone())
                            }
                            E::TemplateContents::Raw(r) => E::TemplateContents::Raw(*r),
                        },
                    };
                    let e2 = copy.fold(self.bump, loc);
                    match &e2.data {
                        ExprData::EString(s) => {
                            self.print(b'"');
                            self.print_string_characters_utf8(s.slice8(), b'"');
                            self.print(b'"');
                            return;
                        }
                        ExprData::ETemplate(t) => {
                            // Use the folded template for the print path
                            // below — assigned to the thread-local `e`,
                            // never written back into the shared AST node
                            // (see the comment at the top of this function).
                            // Field values are arena/store-backed in both
                            // fold paths (the bail-out path aliases the
                            // stack `copy`, but its `parts`/`head` payloads
                            // are bump-allocated above), so copying the
                            // fields out is safe even though `t` itself may
                            // point at `copy`.
                            e = E::Template {
                                tag: t.tag,
                                parts: t.parts,
                                head: match &t.head {
                                    E::TemplateContents::Cooked(c) => {
                                        E::TemplateContents::Cooked(c.shallow_clone())
                                    }
                                    E::TemplateContents::Raw(r) => E::TemplateContents::Raw(*r),
                                },
                            };
                        }
                        _ => {}
                    }
                }

                // Convert no-substitution template literals into strings if it's smaller
                if e.parts().is_empty() {
                    self.add_source_mapping(loc);
                    self.print_string_characters_e_string(e.head.cooked(), b'`');
                    return;
                }
            }

            if let Some(tag) = &e.tag {
                self.add_source_mapping(loc);
                let callee = self.late_fold(tag.expr);
                self.print_callee(
                    callee,
                    true,
                    self.must_drop_this(tag.kind, &callee),
                    ExprFlag::has_non_optional_chain_parent() | (flags & ExprFlag::IsNewTarget),
                );
                self.add_source_mapping_of_call(&callee);
            } else {
                self.add_source_mapping(loc);
            }

            self.print(b"`");
            match &e.head {
                E::TemplateContents::Raw(raw) => self.print_raw_template_literal(raw),
                E::TemplateContents::Cooked(cooked) => {
                    if cooked.is_present() {
                        let cooked = cooked.flattened(self.bump);
                        self.print_string_characters_e_string(&cooked, b'`');
                    }
                }
            }

            let part_flags = match e.tag {
                None => ExprFlag::ParentWasUnaryOrBinaryOrIfTest.into(),
                Some(_) => ExprFlag::none(),
            };
            for part in e.parts().iter() {
                self.print(b"${");
                self.print_expr(part.value, Level::Lowest, part_flags);
                self.print(b"}");
                match &part.tail {
                    E::TemplateContents::Raw(raw) => self.print_raw_template_literal(raw),
                    E::TemplateContents::Cooked(cooked) => {
                        if cooked.is_present() {
                            let local = cooked.flattened(self.bump);
                            self.print_string_characters_e_string(&local, b'`');
                        }
                    }
                }
            }
            self.print(b"`");
        }

        pub(crate) fn print_space_before_operator(&mut self, next: Op::Code) {
            if self.prev_op_end == self.writer.written() {
                let prev = self.prev_op;
                // "+ + y" => "+ +y"
                // "+ ++ y" => "+ ++y"
                // "x + + y" => "x+ +y"
                // "x ++ + y" => "x+++y"
                // "x + ++ y" => "x+ ++y"
                // "-- >" => "-- >"
                // "< ! --" => "<! --"
                if ((prev == Op::Code::BinAdd || prev == Op::Code::UnPos)
                    && (next == Op::Code::BinAdd
                        || next == Op::Code::UnPos
                        || next == Op::Code::UnPreInc))
                    || ((prev == Op::Code::BinSub || prev == Op::Code::UnNeg)
                        && (next == Op::Code::BinSub
                            || next == Op::Code::UnNeg
                            || next == Op::Code::UnPreDec))
                    || (prev == Op::Code::UnPostDec && next == Op::Code::BinGt)
                    || (prev == Op::Code::UnNot
                        && next == Op::Code::UnPreDec
                        && self.writer.written() > 1
                        && self.writer.prev_prev_char() == b'<')
                {
                    self.print(b" ");
                }
            }
        }

        #[inline]
        pub(crate) fn print_dot_then_suffix(&mut self) {
            self.print(b")");
        }

        // This assumes the string has already been quoted.
        pub(crate) fn print_string_characters_e_string(&mut self, str: &E::String, c: u8) {
            if self.options.line_limit.bytes > 0 {
                self.print_wrapped_string_characters(str, c);
            } else if !str.is_utf8() {
                self.print_string_characters_utf16(str.slice16(), c);
            } else {
                self.print_string_characters_utf8(str.slice8(), c);
            }
        }

        pub(crate) fn print_namespace_alias(
            &mut self,
            _import_record: &ImportRecord,
            namespace: &G::NamespaceAlias,
            prefer_quoted_key: bool,
        ) {
            self.print_symbol(namespace.namespace_ref);

            // In the case of code like this:
            // module.exports = require("foo")
            // if "foo" is bundled
            // then we access it as the namespace symbol itself
            // that means the namespace alias is empty
            if namespace.alias.is_empty() {
                return;
            }

            if !prefer_quoted_key && lexer::is_identifier(namespace.alias.slice()) {
                self.print(b".");
                self.print_identifier(namespace.alias.slice());
            } else {
                self.print(b"[");
                self.print_string_literal_utf8(namespace.alias.slice(), false);
                self.print(b"]");
            }
        }

        /// Whether a callee that was not written as a property access is printed as one.
        fn must_drop_this(&self, kind: E::CallKind, callee: &Expr) -> bool {
            match callee.data {
                // "(0, import_ns.fn)()"
                ExprData::EImportIdentifier(import) if kind == E::CallKind::Plain => self
                    .symbols()
                    .get_const(self.follow_import(import))
                    .is_some_and(|symbol| {
                        symbol.import_item_status != js_ast::ImportItemStatus::Missing
                            && symbol.namespace_alias.is_some()
                    }),
                // "(0, exports.fn)()"
                ExprData::ECommonjsExportIdentifier(id) if kind == E::CallKind::Plain => {
                    self.options.commonjs_named_exports_deoptimized
                        || (self.symbols().get_const(id.ref_))
                            .is_some_and(|it| it.called_as_method())
                }
                ExprData::ESpecial(E::Special::ModuleExports) => kind == E::CallKind::Plain,
                _ => kind.drops_this_of(callee),
            }
        }

        fn follow_import(&self, import: E::ImportIdentifier) -> Ref {
            if self.options.module_type == bundle_opts::Format::InternalBakeDev {
                import.ref_
            } else {
                self.symbols().follow(import.ref_)
            }
        }

        #[inline]
        fn print_expr_comments_at_loc(&mut self, loc: bun_ast::Loc) {
            let comments = self.options.trivia.expr_comments;
            if !comments.0.is_empty() {
                self.print_expr_comments(comments.at(loc));
            }
        }

        #[inline(never)]
        fn print_expr_comments(&mut self, comments: &[ExprComment<'_>]) {
            for &(_, text) in comments {
                // Bun counts the columns of its own output in bytes, and a source map does not. esbuild always ends the line.
                if text.starts_with(b"/*")
                    && (self.dialect != Dialect::BunJs || text.is_ascii())
                    && !strings::contains_char(text, b'\n')
                {
                    self.print(&*self.escape_comment(text));
                    self.print_space();
                } else {
                    self.print_indented_comment(text);
                    self.print_indent();
                }
            }
        }

        #[inline(always)] // Not one more stack frame for each level of "a(b(c()))"
        fn print_call_args(&mut self, args: &[Expr]) {
            for (i, arg) in args.iter().enumerate() {
                if i != 0 {
                    self.print_comma(true);
                    self.print_space();
                }
                self.print_expr_comments_at_loc(arg.loc);
                self.print_expr(*arg, Level::Comma, ExprFlag::none());
            }
        }

        /// Libraries look for a "(" there in `fn.toString()`.
        #[inline(never)]
        fn is_in_first_word_of_returned_value(&self) -> bool {
            let text = self.writer.slice();
            !self.options.minify_whitespace
                && strings::last_index_of_any(text, b" \t\n\x0C\r)")
                    .and_then(|end| text.get(..=end))
                    .is_some_and(|it| it.ends_with(b"return ") || it.ends_with(b"=> "))
        }

        /// The frame that calls an immediately called function gets this position. The mapping in front of it is inside the function.
        fn add_source_mapping_of_call(&mut self, target: &Expr) {
            if matches!(target.data, ExprData::EFunction(_) | ExprData::EArrow(_))
                && let Some(loc) = self.options.trivia.loc_of_call(target.loc)
            {
                self.add_source_mapping(loc);
            }
        }

        /// The target of a call, or the tag of a template.
        #[inline(always)] // Not one more stack frame for each link of "a()()()"
        fn print_callee(
            &mut self,
            callee: Expr,
            is_tag: bool,
            is_indirect: bool,
            flags: ExprFlagSet,
        ) {
            if is_indirect {
                self.print(b"(0,");
                let was_one_word = is_tag || matches!(callee.data, ExprData::EImportIdentifier(_));
                if !(was_one_word && self.is_in_first_word_of_returned_value()) {
                    self.print_space();
                }
                self.print_expr(callee, Level::Postfix, ExprFlag::none());
                self.print(b")");
            } else if let ExprData::ECommonjsExportIdentifier(id) = callee.data {
                self.print_commonjs_export_identifier(id, callee.loc, true);
            } else {
                self.print_expr(callee, Level::Postfix, flags);
            }
        }

        /// `exports.name`: the binding `$name`, or a property for a call that reads `this`.
        fn print_commonjs_export_identifier(
            &mut self,
            id: E::CommonJSExportIdentifier,
            loc: bun_ast::Loc,
            is_call_target: bool,
        ) {
            self.print_space_before_identifier();
            self.add_source_mapping(loc);

            let Some(exports) = self.options.commonjs_named_exports else {
                return;
            };
            let Some(idx) = exports
                .values()
                .iter()
                .position(|value| value.loc_ref.ref_.eql(id.ref_))
            else {
                return;
            };
            let key: &[u8] = &exports.keys()[idx];
            let value = &exports.values()[idx];
            let (binding, needs_decl) = (value.loc_ref.ref_, value.needs_decl);
            let call_needs_this = is_call_target
                && self
                    .symbols()
                    .get_const(id.ref_)
                    .is_some_and(|symbol| symbol.called_as_method() && !symbol.call_ignores_this());

            if !(self.options.commonjs_named_exports_deoptimized || needs_decl || call_needs_this) {
                self.print_symbol_at(loc, binding);
                return;
            }
            if self.options.commonjs_module_exports_assigned_deoptimized
                && id.base() == E::CommonJSExportIdentifierBase::ModuleDotExports
                && self.options.commonjs_module_ref.is_valid()
            {
                self.print_symbol(self.options.commonjs_module_ref);
                self.print(b".exports");
            } else {
                self.print_symbol(self.options.commonjs_named_exports_ref);
            }

            if lexer::is_identifier(key) {
                self.print(b".");
                self.print_identifier(key);
            } else {
                self.print(b"[");
                self.print_string_literal_utf8(key, false);
                self.print(b"]");
            }
        }

        pub(crate) fn print_reg_exp_literal(&mut self, e: &E::RegExp) {
            // Avoid forming a single-line comment or "</script" sequence
            let last = self.writer.prev_char();
            if last == b'/'
                || (last == b'<' && strings::has_prefix_case_insensitive(&e.value, b"/script"))
            {
                self.print(b" ");
            }

            if self.dialect == Dialect::BunJs {
                // Translate any non-ASCII to unicode escape sequences
                let mut ascii_start: usize = 0;
                let mut is_ascii = false;
                let iter = CodepointIterator::init(&e.value);
                let mut cursor = strings::Cursor::default();
                while iter.next(&mut cursor) {
                    match cursor.c as u32 {
                        FIRST_ASCII..=LAST_ASCII => {
                            if !is_ascii {
                                ascii_start = cursor.i as usize;
                                is_ascii = true;
                            }
                        }
                        _ => {
                            if is_ascii {
                                // The escape sequence replaces the backslash of "\é" too
                                let ascii = &e.value[ascii_start..(cursor.i as usize)];
                                let backslashes =
                                    ascii.iter().rev().take_while(|&&c| c == b'\\').count();
                                self.print(&ascii[..ascii.len() - backslashes % 2]);
                                is_ascii = false;
                            }

                            match cursor.c as u32 {
                                c @ 0..=0xFFFF => self.print(&bmp_escape(c)[..]),
                                c => self.print(&surrogate_pair_escape(c)[..]),
                            }
                        }
                    }
                }

                if is_ascii {
                    self.print(&e.value[ascii_start..]);
                }
            } else {
                // UTF8 sequence is fine
                self.print(&e.value[..]);
            }

            // Need a space before the next identifier to avoid it turning into flags
            self.need_space_before_identifier = self.writer.written();
        }

        /// Whether a number used as a non-computed property name must be printed as a
        /// computed property instead, because `print_number` would render it as
        /// something that is not a valid property name (e.g. "-1", "1/0", "1 / 0").
        pub(crate) fn number_property_key_must_be_computed(&self, value: f64) -> bool {
            value.is_sign_negative()
                || (value == f64::INFINITY && self.prints_infinity_as_division())
                || (value.is_nan() && self.may_shadow(b"NaN", &self.declares_nan))
        }

        /// Returns true if `key` must be printed as `[key]`. YAML and JSON5 keys can be any value.
        /// A bare array or object key is a syntax error, and `minify_syntax` prints a boolean as `!0`.
        pub(crate) fn property_key_must_be_computed(&self, key: &Expr) -> bool {
            match &key.data {
                ExprData::ENumber(e) => self.number_property_key_must_be_computed(e.value()),
                ExprData::EBoolean(_) | ExprData::EBranchBoolean(_) => self.options.minify_syntax,
                ExprData::EArray(_) | ExprData::EObject(_) => true,
                _ => false,
            }
        }

        /// `E::ObjectJSON` (JSON-only): always printed in JSON shape.
        pub(crate) fn print_object_json(&mut self, e: &E::ObjectJSON) {
            if !self.stack_check.is_safe_to_recurse() {
                self.stack_overflowed = true;
                return;
            }
            self.print(b"{");
            let props = e.properties();
            if !props.is_empty() {
                if !e.is_single_line {
                    self.indent();
                }
                for (i, prop) in props.iter().enumerate() {
                    if i > 0 {
                        self.print_comma(e.is_single_line);
                    }
                    if e.is_single_line {
                        if i > 0 || self.dialect != Dialect::Json {
                            self.print_space();
                        }
                    } else {
                        self.print_newline();
                        self.print_indent();
                    }
                    let key = E::String::init(prop.key.slice());
                    self.print_string_literal_e_string(&key, false);
                    self.print(b":");
                    self.print_space();
                    self.print_json_value(&prop.value);
                }
                if e.is_single_line {
                    if self.dialect != Dialect::Json {
                        self.print_space();
                    }
                } else {
                    self.unindent();
                    self.print_newline();
                    self.print_indent();
                }
            }
            self.print(b"}");
        }

        /// `E::ArrayJSON` (JSON-only).
        pub(crate) fn print_array_json(&mut self, e: &E::ArrayJSON) {
            if !self.stack_check.is_safe_to_recurse() {
                self.stack_overflowed = true;
                return;
            }
            self.print(b"[");
            let items = e.items();
            if !items.is_empty() {
                if !e.is_single_line {
                    self.indent();
                }
                for (i, item) in items.iter().enumerate() {
                    if i > 0 {
                        self.print_comma(e.is_single_line);
                    }
                    if e.is_single_line {
                        if i > 0 {
                            self.print_space();
                        }
                    } else {
                        self.print_newline();
                        self.print_indent();
                    }
                    self.print_json_value(item);
                }
                if !e.is_single_line {
                    self.unindent();
                    self.print_newline();
                    self.print_indent();
                }
            }
            self.print(b"]");
        }

        fn print_json_value(&mut self, value: &E::JsonValue) {
            match value {
                E::JsonValue::Null => self.print(b"null"),
                E::JsonValue::Boolean(true) => self.print(b"true"),
                E::JsonValue::Boolean(false) => self.print(b"false"),
                E::JsonValue::Number(n) => self.print_number(n.value(), Level::Lowest),
                E::JsonValue::String(s) => {
                    let s = E::String::init(s.slice());
                    self.print_string_literal_e_string(&s, false);
                }
                E::JsonValue::Object(o) => self.print_object_json(o.get()),
                E::JsonValue::Array(a) => self.print_array_json(a.get()),
            }
        }

        /// Node.js names a stack frame after the mapping that covers the start of its method.
        /// esbuild maps a modifier to `property.Loc`, which `G::Property` does not have.
        #[inline]
        fn end_name_before_modifier(&mut self, item: &G::Property) {
            if self.generate_source_map
                && self.maps_every_token()
                && item.flags.contains(js_ast::flags::Property::IsMethod)
            {
                self.source_map_builder.end_name(self.writer.slice());
            }
        }

        pub(crate) fn print_property(&mut self, item_in: &G::Property) {
            let mut item = *item_in;
            if self.dialect != Dialect::Json {
                if item.kind == G::PropertyKind::Spread {
                    self.print(b"...");
                    self.print_expr(
                        item.value.expect("infallible: prop has value"),
                        Level::Comma,
                        ExprFlag::none(),
                    );
                    return;
                }

                // Handle key syntax compression for cross-module constant inlining
                if self.options.minify_syntax
                    && item.flags.contains(js_ast::flags::Property::IsComputed)
                    && let Some(key) = item.key.and_then(|key| self.late_fold_key(key))
                {
                    item.key = Some(key);
                    item.flags.remove(js_ast::flags::Property::IsComputed);
                }

                if item.flags.contains(js_ast::flags::Property::IsStatic) {
                    self.print(b"static");
                    self.print_space();
                }

                match item.kind {
                    G::PropertyKind::Get => {
                        self.print_space_before_identifier();
                        self.end_name_before_modifier(&item);
                        self.print(b"get");
                        self.print_space();
                    }
                    G::PropertyKind::Set => {
                        self.print_space_before_identifier();
                        self.end_name_before_modifier(&item);
                        self.print(b"set");
                        self.print_space();
                    }
                    G::PropertyKind::AutoAccessor => {
                        self.print_space_before_identifier();
                        self.print(b"accessor");
                        self.print_space();
                    }
                    _ => {}
                }

                if let Some(val) = &item.value {
                    if let ExprData::EFunction(func) = &val.data {
                        if item.flags.contains(js_ast::flags::Property::IsMethod) {
                            if func.func.flags.contains(G::FnFlags::IsAsync) {
                                self.print_space_before_identifier();
                                self.end_name_before_modifier(&item);
                                self.print(b"async");
                            }
                            if func.func.flags.contains(G::FnFlags::IsGenerator) {
                                self.end_name_before_modifier(&item);
                                self.print(b"*");
                            }
                            if func.func.flags.contains(G::FnFlags::IsAsync) {
                                self.print_space();
                            }
                        }
                    }

                    // If var is declared in a parent scope and var is then written via destructuring pattern, key is null
                    if item.key.is_none() {
                        self.print_expr(*val, Level::Comma, ExprFlag::none());
                        return;
                    }
                }
            }

            let key = item.key.expect("infallible: prop has key");

            // Automatically print keys that would cause a syntax error as computed properties
            if self.dialect != Dialect::Json
                && !item.flags.contains(js_ast::flags::Property::IsComputed)
                && self.property_key_must_be_computed(&key)
            {
                // "{ -1: 0 }" must be printed as "{ [-1]: 0 }"
                // "{ 1/0: 0 }" must be printed as "{ [1/0]: 0 }"
                // "{ {x: 1}: 0 }" must be printed as "{ [{x: 1}]: 0 }"
                set_flag(&mut item.flags, js_ast::flags::Property::IsComputed, true);
            }

            if self.dialect != Dialect::Json
                && item.flags.contains(js_ast::flags::Property::IsComputed)
            {
                self.end_name_before_modifier(&item);
                self.print(b"[");
                self.print_expr(key, Level::Comma, ExprFlag::none());
                self.print(b"]");

                if let Some(val) = &item.value {
                    if let ExprData::EFunction(func) = &val.data {
                        if item.flags.contains(js_ast::flags::Property::IsMethod) {
                            self.print_func(&func.func);
                            return;
                        }
                    }
                    self.print(b":");
                    self.print_space();
                    self.print_expr(*val, Level::Comma, ExprFlag::none());
                }

                if let Some(initial) = &item.initializer {
                    self.print_property_initializer(&item, *initial);
                }
                return;
            }

            match &key.data {
                ExprData::EPrivateIdentifier(priv_) => {
                    debug_assert!(self.dialect != Dialect::Json);
                    self.print_symbol_at(key.loc, priv_.ref_);
                }
                ExprData::EString(key_str) => {
                    let key_str = key_str.flattened(self.bump);
                    if let Some(name) = self.key_as_identifier(&key_str, item.flags) {
                        self.print_space_before_identifier();
                        self.add_source_mapping(key.loc);

                        // "{ __proto__: x }" sets the prototype and "{ __proto__ }" does not
                        let is_proto = name == b"__proto__";
                        let was_shorthand =
                            item.flags.contains(js_ast::flags::Property::WasShorthand);

                        // Use a shorthand property if the names are the same
                        if (!is_proto || was_shorthand)
                            && item
                                .value
                                .is_some_and(|value| self.prints_as_name(&value, name))
                        {
                            self.print_identifier(name);
                            if let Some(initial) = item.initializer {
                                self.print_initializer(initial);
                            }
                            return;
                        }

                        if is_proto && was_shorthand {
                            self.print(b"[\"__proto__\"]");
                        } else {
                            self.print_identifier(name);
                        }
                    } else {
                        self.add_source_mapping(key.loc);
                        self.print_string_literal_e_string(&key_str, false);
                    }
                }
                _ => {
                    debug_assert!(self.dialect != Dialect::Json);
                    self.print_expr(key, Level::Lowest, ExprFlagSet::empty());
                }
            }

            if item.kind != G::PropertyKind::Normal && item.kind != G::PropertyKind::AutoAccessor {
                debug_assert!(self.dialect != Dialect::Json);
                if let ExprData::EFunction(func) = &item
                    .value
                    .as_ref()
                    .expect("infallible: prop has value")
                    .data
                {
                    self.print_func(&func.func);
                    return;
                }
            }

            if let Some(val) = &item.value {
                if let ExprData::EFunction(f) = &val.data {
                    if item.flags.contains(js_ast::flags::Property::IsMethod) {
                        self.print_func(&f.func);
                        return;
                    }
                }
                self.print(b":");
                self.print_space();
                self.print_expr(*val, Level::Comma, ExprFlagSet::empty());
            }

            if self.dialect == Dialect::Json {
                debug_assert!(item.initializer.is_none());
            }

            if let Some(initial) = &item.initializer {
                self.print_property_initializer(&item, *initial);
            }
        }

        fn print_property_initializer(&mut self, item: &G::Property, initial: Expr) {
            // "({ key: target = initial } = x)"
            if let Some(target) = item.value {
                return self.print_pattern_default(|p| {
                    p.propagate_name_of_target(&target, &initial);
                    p.print_initializer(initial);
                });
            }
            // "class { #target = initial }"
            if let Some(key) = item.key
                && let ExprData::EPrivateIdentifier(_) = key.data
            {
                self.propagate_name_of_target(&key, &initial);
            }
            self.print_initializer(initial);
        }

        pub(crate) fn print_initializer(&mut self, initial: Expr) {
            self.print_space();
            self.print(b"=");
            self.print_space();
            self.print_expr(initial, Level::Comma, ExprFlag::none());
        }

        pub(crate) fn print_binding(&mut self, binding: Binding, tlm: TopLevelAndIsExport) {
            if !self.stack_check.is_safe_to_recurse() {
                self.stack_overflowed = true;
                return;
            }

            match &binding.data {
                BindingData::BMissing(_) => {}
                BindingData::BIdentifier(b) => {
                    let b = b.get();
                    self.print_space_before_identifier();
                    self.print_symbol_at(binding.loc, b.r#ref);
                    if tlm.is_export && self.module_info.is_some() {
                        // reshaped for borrowck — fetch name before borrowing module_info.
                        let local_name = self.name_for_symbol(b.r#ref);
                        if let Some(mi) = self.module_info() {
                            let name_id = mi.str(local_name);
                            mi.add_export_info_local(name_id, name_id);
                        }
                    }
                }
                BindingData::BArray(b) => {
                    let b = b.get();
                    let items = slice_of(b.items);
                    self.print(b"[");
                    if !items.is_empty() {
                        if !b.is_single_line {
                            self.indent();
                        }

                        for (i, item) in items.iter().enumerate() {
                            if i != 0 {
                                self.print_comma(b.is_single_line);
                                if b.is_single_line {
                                    self.print_space();
                                }
                            }

                            if !b.is_single_line {
                                self.print_newline();
                                self.print_indent();
                            }

                            let is_last = i + 1 == items.len();
                            if b.has_spread && is_last {
                                self.print(b"...");
                            }

                            self.print_binding(item.binding, tlm);
                            self.maybe_print_default_binding_value(
                                item.binding,
                                item.default_value,
                            );

                            // Make sure there's a comma after trailing missing items
                            if is_last && matches!(item.binding.data, BindingData::BMissing(_)) {
                                self.print(b",");
                            }
                        }

                        if !b.is_single_line {
                            self.unindent();
                            self.print_newline();
                            self.print_indent();
                        }
                    }
                    self.print(b"]");
                }
                BindingData::BObject(b) => {
                    let b = b.get();
                    let properties = slice_of(b.properties);
                    // A local the linker bound to an export (`const { a } =
                    // await import(…)`) is that export, so it is not declared.
                    let is_bound = |printer: &Self, property: &B::Property| {
                        printer.options.has_dynamic_import_items
                            && matches!(&property.value.data, BindingData::BIdentifier(id)
                                if printer.symbols().get_const(id.get().r#ref)
                                    .is_some_and(|symbol| symbol.is_bound_import_item()))
                    };
                    self.print(b"{");
                    if !properties.is_empty()
                        && (!self.options.has_dynamic_import_items
                            || properties.iter().any(|property| !is_bound(self, property)))
                    {
                        if !b.is_single_line {
                            self.indent();
                        }

                        let mut printed = 0usize;
                        for property in properties.iter() {
                            if is_bound(self, property) {
                                continue;
                            }
                            if printed != 0 {
                                self.print_comma(b.is_single_line);
                            }
                            printed += 1;

                            if b.is_single_line {
                                self.print_space();
                            } else {
                                self.print_newline();
                                self.print_indent();
                            }

                            if property.flags.contains(js_ast::flags::Property::IsSpread) {
                                self.print(b"...");
                            } else {
                                // Automatically print numbers that would cause a syntax error as computed properties
                                let key_must_be_computed = matches!(
                                    &property.key.data,
                                    ExprData::ENumber(e) if self.number_property_key_must_be_computed(e.value())
                                );

                                if property.flags.contains(js_ast::flags::Property::IsComputed)
                                    || key_must_be_computed
                                {
                                    self.print(b"[");
                                    self.print_expr(property.key, Level::Comma, ExprFlag::none());
                                    self.print(b"]:");
                                    self.print_space();

                                    self.print_binding(property.value, tlm);
                                    self.maybe_print_default_binding_value(
                                        property.value,
                                        property.default_value,
                                    );
                                    continue;
                                }

                                match &property.key.data {
                                    ExprData::EString(str) => {
                                        let str = str.flattened(self.bump);
                                        self.add_source_mapping(property.key.loc);

                                        if let Some(name) =
                                            self.key_as_identifier(&str, property.flags)
                                        {
                                            self.print_space_before_identifier();
                                            self.print_identifier(name);

                                            // Use a shorthand property if the names are the same
                                            if let BindingData::BIdentifier(id) =
                                                &property.value.data
                                                && name == self.name_for_symbol(id.get().r#ref)
                                            {
                                                if tlm.is_export
                                                    && let Some(mi) = self.module_info()
                                                {
                                                    let name_id = mi.str(name);
                                                    mi.add_export_info_local(name_id, name_id);
                                                }
                                                self.maybe_print_default_binding_value(
                                                    property.value,
                                                    property.default_value,
                                                );
                                                continue;
                                            }
                                        } else {
                                            self.print_string_literal_e_string(&str, false);
                                        }
                                    }
                                    _ => {
                                        self.print_expr(
                                            property.key,
                                            Level::Lowest,
                                            ExprFlag::none(),
                                        );
                                    }
                                }

                                self.print(b":");
                                self.print_space();
                            }

                            self.print_binding(property.value, tlm);
                            self.maybe_print_default_binding_value(
                                property.value,
                                property.default_value,
                            );
                        }

                        if !b.is_single_line {
                            self.unindent();
                            self.print_newline();
                            self.print_indent();
                        } else {
                            self.print_space();
                        }
                    }
                    self.print(b"}");
                }
            }
        }

        fn maybe_print_default_binding_value(&mut self, binding: Binding, default: Option<Expr>) {
            if let Some(default) = default {
                self.print_pattern_default(|p| {
                    p.propagate_name_of_binding(binding, &default);
                    p.print_initializer(default);
                });
            }
        }

        pub(crate) fn print_stmt(&mut self, stmt: Stmt) {
            if !self.stack_check.is_safe_to_recurse() {
                self.stack_overflowed = true;
                return;
            }

            self.print_newline_past_line_limit();

            let prev_stmt_tag = self.prev_stmt_tag;
            // Borrowck: scopeguard would hold `&mut self.prev_stmt_tag`
            // across the whole match body and conflict with every `&mut self` call below. Instead
            // we assign `self.prev_stmt_tag = new_tag` at every return point (early + tail).
            let new_tag = stmt.data.tag();

            match &stmt.data {
                StmtData::SComment(s) => {
                    self.print_indent();
                    self.add_source_mapping(stmt.loc);
                    self.print_indented_comment(s.text.slice());
                    // The comment has the location of the next statement, which needs a mapping too.
                    if self.options.input_source_map.is_some() {
                        self.source_map_builder.prev_loc = bun_ast::Loc::EMPTY;
                    }
                }
                StmtData::SFunction(s) => {
                    self.print_no_side_effects_comment_line(&s.func);
                    self.print_indent();
                    self.print_space_before_identifier();
                    let name = s.func.name.as_ref().unwrap_or_else(|| {
                        Output::panic(format_args!(
                            "Internal error: expected func to have a name ref"
                        ))
                    });
                    let name_ref = name.ref_;

                    // `stmt.loc` is what follows `export`.
                    if s.func.flags.contains(G::FnFlags::IsExport) {
                        self.print(b"export ");
                    }
                    self.add_source_mapping(stmt.loc);
                    if s.func.flags.contains(G::FnFlags::IsAsync) {
                        self.print(b"async ");
                    }
                    self.print(b"function");
                    if s.func.flags.contains(G::FnFlags::IsGenerator) {
                        self.print(b"*");
                        self.print_space();
                    } else {
                        self.print_space_before_identifier();
                    }

                    let local_name = self.name_for_symbol(name_ref);
                    self.add_source_mapping_for_name(name.loc, local_name, name_ref);
                    self.print_identifier(local_name);
                    self.print_func(&s.func);

                    if s.func.flags.contains(G::FnFlags::IsExport) {
                        if let Some(mi) = self.module_info() {
                            let name_id = mi.str(local_name);
                            mi.add_export_info_local(name_id, name_id);
                        }
                    }

                    self.print_newline();
                }
                StmtData::SClass(s) => {
                    // Give an extra newline for readaiblity
                    if prev_stmt_tag != StmtTag::SEmpty {
                        self.print_newline();
                    }

                    self.print_indent();
                    self.print_space_before_identifier();
                    let name_ref = s.class.class_name.as_ref().unwrap().ref_;
                    if s.is_export {
                        self.print(b"export ");
                    }

                    self.add_source_mapping(stmt.loc);
                    self.print(b"class ");
                    let name_loc = s.class.class_name.map_or(stmt.loc, |name| name.loc);
                    let name_str = self.name_for_symbol(name_ref);
                    self.add_source_mapping_for_name(name_loc, name_str, name_ref);
                    self.print_identifier(name_str);
                    self.print_class_declaration(&s.class);

                    if s.is_export {
                        if let Some(mi) = self.module_info() {
                            let name_id = mi.str(name_str);
                            mi.add_export_info_local(name_id, name_id);
                        }
                    }
                }
                StmtData::SEmpty(_) => {
                    if prev_stmt_tag == StmtTag::SEmpty && self.options.indent.count == 0 {
                        self.prev_stmt_tag = new_tag;
                        return;
                    }
                    self.print_indent();
                    self.add_source_mapping(stmt.loc);
                    self.print(b";");
                    self.print_newline();
                }
                StmtData::SExportDefault(s) => {
                    if let js_ast::StmtOrExpr::Stmt(value) = &s.value
                        && let StmtData::SFunction(value) = &value.data
                    {
                        self.print_no_side_effects_comment_line(&value.func);
                    }
                    self.print_indent();
                    self.print_space_before_identifier();
                    if let js_ast::StmtOrExpr::Expr(_) = s.value {
                        self.add_source_mapping(stmt.loc);
                    }
                    self.print(b"export default ");

                    match s.value {
                        js_ast::StmtOrExpr::Expr(expr) => {
                            // Functions and classes must be wrapped to avoid confusion with their statement forms
                            self.export_default_start = self.writer.written();
                            self.print_expr(expr, Level::Comma, ExprFlag::none());
                            self.print_semicolon_after_statement();

                            if let Some(mi) = self.module_info() {
                                let default_id = mi.str(b"default");
                                mi.add_export_info_local(
                                    default_id,
                                    analyze_transpiled_module::StringID::STAR_DEFAULT,
                                );
                            }
                            self.prev_stmt_tag = new_tag;
                            return;
                        }
                        js_ast::StmtOrExpr::Stmt(s2) => {
                            self.add_source_mapping(s2.loc);
                            match &s2.data {
                                StmtData::SFunction(func) => {
                                    self.print_space_before_identifier();

                                    if func.func.flags.contains(G::FnFlags::IsAsync) {
                                        self.print(b"async ");
                                    }
                                    self.print(b"function");

                                    if func.func.flags.contains(G::FnFlags::IsGenerator) {
                                        self.print(b"*");
                                        self.print_space();
                                    } else {
                                        self.maybe_print_space();
                                    }

                                    let func_name: Option<&[u8]> = func
                                        .func
                                        .name
                                        .as_ref()
                                        .map(|name| self.name_for_symbol(name.ref_));
                                    if let Some(name) = func.func.name {
                                        self.add_optional_source_mapping_for_name(name);
                                        self.print_symbol(name.ref_);
                                    }

                                    self.print_func(&func.func);

                                    if let Some(mi) = self.module_info() {
                                        let local_name = match func_name {
                                            Some(f) => mi.str(f),
                                            None => {
                                                analyze_transpiled_module::StringID::STAR_DEFAULT
                                            }
                                        };
                                        let default_id = mi.str(b"default");
                                        mi.add_export_info_local(default_id, local_name);
                                    }

                                    self.print_newline();
                                }
                                StmtData::SClass(class) => {
                                    self.print_space_before_identifier();

                                    let class_name: Option<&[u8]> = class
                                        .class
                                        .class_name
                                        .as_ref()
                                        .map(|name| self.name_for_symbol(name.ref_));
                                    if let Some(name) = &class.class.class_name {
                                        self.print(b"class ");
                                        self.add_optional_source_mapping_for_name(*name);
                                        self.print_symbol(name.ref_);
                                    } else {
                                        self.print(b"class");
                                    }

                                    self.print_class_declaration(&class.class);

                                    if let Some(mi) = self.module_info() {
                                        let local_name = match class_name {
                                            Some(f) => mi.str(f),
                                            None => {
                                                analyze_transpiled_module::StringID::STAR_DEFAULT
                                            }
                                        };
                                        let default_id = mi.str(b"default");
                                        mi.add_export_info_local(default_id, local_name);
                                    }
                                }
                                _ => Output::panic(format_args!(
                                    "Internal error: unexpected export default stmt data"
                                )),
                            }
                        }
                    }
                }
                StmtData::SExportStar(s) => {
                    // Give an extra newline for readaiblity
                    if !prev_stmt_tag.is_export_like() {
                        self.print_newline();
                    }
                    self.print_indent();
                    self.print_space_before_identifier();
                    self.add_source_mapping(stmt.loc);

                    if s.alias.is_some() {
                        // The " as " literal must stay in BOTH fields (minify keeps it).
                        self.print_whitespacer(Whitespacer {
                            normal: b"export * as ",
                            minify: b"export* as ",
                        });
                    } else {
                        self.print_whitespacer(ws!(b"export * from "));
                    }

                    if let Some(alias) = &s.alias {
                        self.print_clause_alias(alias.original_name.slice());
                        self.print(b" ");
                        self.print_whitespacer(ws!(b"from "));
                    }

                    let import_record = self.import_record(s.import_record_index as usize);
                    self.print_import_record_path(import_record);
                    let printed_type = self.print_import_attributes(import_record);
                    self.print_semicolon_after_statement();

                    if let Some(mi) = self.module_info() {
                        let irp_id = mi.str(import_record.path.text);
                        let fetch_parameters = mi.fetch_parameters(printed_type);
                        mi.request_module(irp_id, fetch_parameters);
                        if let Some(alias) = &s.alias {
                            let alias_id = mi.str(alias.original_name.slice());
                            mi.add_export_info_namespace(alias_id, irp_id, fetch_parameters);
                        } else {
                            mi.add_export_info_star(irp_id, fetch_parameters);
                        }
                    }
                }
                StmtData::SExportClause(s) => {
                    // Give an extra newline for export default for readability
                    if !prev_stmt_tag.is_export_like() {
                        self.print_newline();
                    }

                    self.print_indent();
                    self.print_space_before_identifier();
                    self.add_source_mapping(stmt.loc);
                    self.print(b"export");
                    self.print_space();

                    if slice_of(s.items).is_empty() {
                        self.print(b"{}");
                        self.print_semicolon_after_statement();
                        self.prev_stmt_tag = new_tag;
                        return;
                    }

                    // No need to copy the items: build a Vec of arena
                    // borrows instead and swap-remove the borrows; the printer is
                    // the only consumer of the filtered list, and a re-print
                    // recomputes the identical filtering, so the AST write-back
                    // is unnecessary.
                    let mut array: Vec<&js_ast::ClauseItem> = slice_of(s.items).iter().collect();
                    {
                        let mut i: usize = 0;
                        while i < array.len() {
                            let item = array[i];

                            if !item.original_name.slice().is_empty() {
                                let symbol = self.symbols().get_const(item.name.ref_);
                                if let Some(symbol) = symbol {
                                    if let Some(namespace) = &symbol.namespace_alias {
                                        if namespace.was_originally_property_access {
                                            let import_record = self.import_record(
                                                namespace.import_record_index as usize,
                                            );
                                            self.print(b"var ");
                                            self.print_symbol(item.name.ref_);
                                            self.print_equals();
                                            self.print_namespace_alias(
                                                import_record,
                                                namespace,
                                                false,
                                            );
                                            self.print_semicolon_after_statement();
                                            array.swap_remove(i);

                                            if i < array.len() {
                                                self.print_indent();
                                                self.print_space_before_identifier();
                                                self.print(b"export");
                                                self.print_space();
                                            }

                                            continue;
                                        }
                                    }
                                }
                            }

                            i += 1;
                        }

                        if array.is_empty() {
                            self.prev_stmt_tag = new_tag;
                            return;
                        }
                        // The write-back into the AST is intentionally skipped (see note above).
                    }

                    self.print(b"{");

                    if !s.is_single_line {
                        self.indent();
                    } else {
                        self.print_space();
                    }

                    for (i, item) in array.iter().enumerate() {
                        if i != 0 {
                            self.print_comma(s.is_single_line);
                            if s.is_single_line {
                                self.print_space();
                            }
                        }

                        if !s.is_single_line {
                            self.print_newline();
                            self.print_indent();
                        }

                        let name = self.name_for_symbol(item.name.ref_);
                        self.print_export_clause_item(item);

                        if let Some(mi) = self.module_info() {
                            let alias_id = mi.str(item.alias.slice());
                            let name_id = mi.str(name);
                            mi.add_export_info_local(alias_id, name_id);
                        }
                    }

                    if !s.is_single_line {
                        self.unindent();
                        self.print_newline();
                        self.print_indent();
                    } else {
                        self.print_space();
                    }

                    self.print(b"}");
                    self.print_semicolon_after_statement();
                }
                StmtData::SExportFrom(s) => {
                    self.print_indent();
                    self.print_space_before_identifier();
                    self.add_source_mapping(stmt.loc);

                    let import_record = self.import_record(s.import_record_index as usize);

                    self.print_whitespacer(ws!(b"export {"));

                    if !s.is_single_line {
                        self.indent();
                    } else {
                        self.print_space();
                    }

                    for (i, item) in slice_of(s.items).iter().enumerate() {
                        if i != 0 {
                            self.print_comma(s.is_single_line);
                            if s.is_single_line {
                                self.print_space();
                            }
                        }
                        if !s.is_single_line {
                            self.print_newline();
                            self.print_indent();
                        }
                        self.print_export_from_clause_item(item);
                    }

                    if !s.is_single_line {
                        self.unindent();
                        self.print_newline();
                        self.print_indent();
                    } else {
                        self.print_space();
                    }

                    self.print_whitespacer(ws!(b"} from "));
                    self.print_import_record_path(import_record);
                    let printed_type = self.print_import_attributes(import_record);
                    self.print_semicolon_after_statement();

                    self.record_export_from(s, import_record, printed_type);
                }
                StmtData::SLocal(s) => {
                    // `const { a } = await import(…)` whose names are all bound
                    // to exports declares nothing: only the load is left. The
                    // other declarators keep their order around it.
                    let decls = s.decls.slice();
                    let mut run_start = 0;
                    if self.options.has_dynamic_import_items && !s.is_export {
                        for (i, decl) in decls.iter().enumerate() {
                            if !self.binds_only_bound_imports(decl) {
                                continue;
                            }
                            if run_start < i {
                                self.print_local_stmt(
                                    stmt.loc,
                                    false,
                                    s.kind,
                                    &decls[run_start..i],
                                );
                            }
                            run_start = i + 1;
                            if let Some(value) = decl.value {
                                self.print_unused_load(stmt.loc, value);
                            }
                        }
                    }
                    if run_start == 0 || run_start < decls.len() {
                        self.print_local_stmt(stmt.loc, s.is_export, s.kind, &decls[run_start..]);
                    }
                }
                StmtData::SIf(s) => {
                    self.print_indent();
                    self.print_if(s, stmt.loc);
                }
                StmtData::SDoWhile(s) => {
                    self.print_indent();
                    self.print_space_before_identifier();
                    self.add_source_mapping(stmt.loc);
                    self.print(b"do");
                    let body = self.print_counters_of_body(s.body);
                    match body.data {
                        StmtData::SBlock(block) => {
                            self.print_space();
                            self.print_block(
                                body.loc,
                                slice_of(block.stmts),
                                Some(block.close_brace_loc),
                            );
                            self.print_space();
                        }
                        _ => {
                            self.print_newline();
                            self.indent();
                            self.print_stmt(body);
                            self.print_semicolon_if_needed();
                            self.unindent();
                            self.print_indent();
                        }
                    }

                    self.print(b"while");
                    self.print_space();
                    self.print(b"(");
                    self.print_expr(s.test, Level::Lowest, ExprFlag::none());
                    self.print(b")");
                    self.print_semicolon_after_statement();
                }
                StmtData::SForIn(s) => {
                    self.print_indent();
                    self.print_space_before_identifier();
                    self.add_source_mapping(stmt.loc);
                    self.print(b"for");
                    self.print_space();
                    self.print(b"(");
                    self.print_for_loop_init(s.init, ExprFlag::none());
                    self.print_space();
                    self.print_space_before_identifier();
                    self.print(b"in");
                    self.print_space();
                    self.print_expr(s.value, Level::Lowest, ExprFlag::none());
                    self.print(b")");
                    self.print_body(s.body);
                }
                StmtData::SForOf(s) => {
                    self.print_indent();
                    self.print_space_before_identifier();
                    self.add_source_mapping(stmt.loc);
                    self.print(b"for");
                    if s.is_await {
                        self.print(b" await");
                    }
                    self.print_space();
                    self.print(b"(");
                    self.print_for_loop_init(s.init, ExprFlag::is_followed_by_of());
                    self.print_space();
                    self.print_space_before_identifier();
                    self.print(b"of");
                    self.print_space();
                    self.print_expr(s.value, Level::Comma, ExprFlag::none());
                    self.print(b")");
                    self.print_body(s.body);
                }
                StmtData::SWhile(s) => {
                    self.print_indent();
                    self.print_space_before_identifier();
                    self.add_source_mapping(stmt.loc);
                    self.print(b"while");
                    self.print_space();
                    self.print(b"(");
                    self.print_expr(s.test, Level::Lowest, ExprFlag::none());
                    self.print(b")");
                    self.print_body(s.body);
                }
                StmtData::SWith(s) => {
                    self.print_indent();
                    self.print_space_before_identifier();
                    self.add_source_mapping(stmt.loc);
                    self.print(b"with");
                    self.print_space();
                    self.print(b"(");
                    self.print_expr(s.value, Level::Lowest, ExprFlag::none());
                    self.print(b")");
                    self.with_nesting += 1;
                    self.print_body(s.body);
                    self.with_nesting -= 1;
                }
                StmtData::SLabel(s) => {
                    if !self.options.minify_whitespace && self.options.indent.count > 0 {
                        self.print_indent();
                    }
                    self.print_space_before_identifier();
                    self.print_symbol_at(stmt.loc, s.name.ref_);
                    self.print(b":");
                    self.print_body(s.stmt);
                }
                StmtData::STry(s) => {
                    self.print_indent();
                    self.print_space_before_identifier();
                    self.add_source_mapping(stmt.loc);
                    self.print(b"try");
                    self.print_space();
                    self.print_block(s.body_loc, slice_of(s.body), None);

                    if let Some(catch) = &s.catch {
                        self.print_space();
                        self.add_source_mapping(catch.loc);
                        self.print(b"catch");
                        if let Some(binding) = &catch.binding {
                            self.print_space();
                            self.print(b"(");
                            self.print_binding(*binding, TopLevelAndIsExport::default());
                            self.print(b")");
                        }
                        self.print_space();
                        self.print_block(catch.body_loc, slice_of(catch.body), None);
                    }

                    if let Some(finally) = &s.finally {
                        self.print_space();
                        self.add_source_mapping(finally.loc);
                        self.print(b"finally");
                        self.print_space();
                        self.print_block(finally.body_loc, slice_of(finally.stmts), None);
                    }

                    self.print_newline();
                }
                StmtData::SFor(s) => {
                    self.print_indent();
                    self.print_space_before_identifier();
                    self.add_source_mapping(stmt.loc);
                    self.print(b"for");
                    self.print_space();
                    self.print(b"(");

                    if let Some(init_) = &s.init
                        && !self.can_omit_statement(init_)
                    {
                        self.print_for_loop_init(*init_, ExprFlag::none());
                    }

                    self.print(b";");

                    if let Some(test) = &s.test {
                        self.print_expr(*test, Level::Lowest, ExprFlag::none());
                    }

                    self.print(b";");
                    self.print_space();

                    if let Some(update) = s.update.and_then(|it| self.late_fold_unused(it)) {
                        self.print_expr(update, Level::Lowest, ExprFlag::none());
                    }

                    self.print(b")");
                    self.print_body(s.body);
                }
                StmtData::SSwitch(s) => {
                    self.print_indent();
                    self.print_space_before_identifier();
                    self.add_source_mapping(stmt.loc);
                    self.print(b"switch");
                    self.print_space();
                    self.print(b"(");
                    self.print_expr(s.test, Level::Lowest, ExprFlag::none());
                    self.print(b")");
                    self.print_space();
                    self.print(b"{");
                    self.print_newline();
                    self.indent();

                    let mut must_name_functions = self.keeps_names();
                    for c in slice_of(s.cases).iter() {
                        self.print_semicolon_if_needed();
                        self.print_indent();
                        self.add_source_mapping(c.loc);

                        if let Some(val) = &c.value {
                            self.print(b"case");
                            self.print_space();
                            if core::mem::take(&mut must_name_functions) {
                                self.print_function_names_of_cases(&s.cases);
                            }
                            self.print_expr(*val, Level::LogicalAnd, ExprFlag::none());
                        } else {
                            self.print(b"default");
                        }

                        self.print(b":");
                        let mut c_body = slice_of(c.body);
                        if self.options.coverage.is_some() {
                            self.print_counters_in(c_body, Event::Reached);
                            c_body = &c_body[c_body.iter().map_while(Stmt::as_count).count()..];
                        }
                        if c_body.len() == 1 {
                            if let StmtData::SBlock(block) = &c_body[0].data {
                                self.print_space();
                                self.print_block(
                                    c_body[0].loc,
                                    slice_of(block.stmts),
                                    Some(block.close_brace_loc),
                                );
                                self.print_newline();
                                continue;
                            }
                        }

                        self.print_newline();
                        self.indent();
                        if must_name_functions && s.cases.len() == 1 {
                            self.print_function_names(c_body);
                        }
                        for st in c_body {
                            if self.can_omit_statement(st) {
                                continue;
                            }
                            self.print_semicolon_if_needed();
                            self.print_stmt(*st);
                        }
                        self.unindent();
                    }

                    self.unindent();
                    self.print_indent();
                    if let Some(loc) = self.close_brace_loc(s.body_loc) {
                        self.add_source_mapping(loc);
                    }
                    self.print(b"}");
                    self.print_newline();
                    self.needs_semicolon = false;
                }
                StmtData::SImport(s) => {
                    debug_assert!((s.import_record_index as usize) < self.import_records.len());
                    debug_assert!(self.options.module_type != bundle_opts::Format::InternalBakeDev);

                    let record: &ImportRecord = self.import_record(s.import_record_index as usize);
                    let has_star = binds_namespace(s, record);
                    self.print_indent();
                    self.print_space_before_identifier();
                    self.add_source_mapping(stmt.loc);

                    if self.dialect == Dialect::BunJs {
                        // `import source x from "bun"` is printed as written: "bun" has no module source, and the engine says so.
                        if record.tag == ImportRecordTag::Bun && record.phase != ImportPhase::Source
                        {
                            self.print_global_bun_import_statement(s);
                            self.prev_stmt_tag = new_tag;
                            return;
                        }
                    }

                    if record.path.is_disabled {
                        if has_star {
                            self.print(b"var ");
                            self.print_symbol(s.namespace_ref);
                            self.print_equals();
                            self.print_disabled_import();
                            self.print_semicolon_after_statement();
                        }

                        if !slice_of(s.items).is_empty() || s.default_name.is_some() {
                            self.print_semicolon_if_needed();
                            self.print_indent();
                            self.print_space_before_identifier();
                            self.print_whitespacer(ws!(b"var {"));

                            if let Some(default_name) = &s.default_name {
                                self.print_space();
                                self.print(b"default:");
                                self.print_space();
                                self.print_symbol(default_name.ref_);

                                if !slice_of(s.items).is_empty() {
                                    self.print_space();
                                    self.print(b",");
                                    self.print_space();
                                    for (i, item) in slice_of(s.items).iter().enumerate() {
                                        self.print_clause_item_as(item, ClauseItemAs::Var);
                                        if i < slice_of(s.items).len() - 1 {
                                            self.print(b",");
                                            self.print_space();
                                        }
                                    }
                                }
                            } else {
                                for (i, item) in slice_of(s.items).iter().enumerate() {
                                    self.print_clause_item_as(item, ClauseItemAs::Var);
                                    if i < slice_of(s.items).len() - 1 {
                                        self.print(b",");
                                        self.print_space();
                                    }
                                }
                            }

                            self.print(b"}");
                            self.print_equals();

                            if has_star {
                                self.print_symbol(s.namespace_ref);
                                self.print_semicolon_after_statement();
                            } else {
                                self.print_disabled_import();
                                self.print_semicolon_after_statement();
                            }
                        }

                        self.prev_stmt_tag = new_tag;
                        return;
                    }

                    self.print(b"import");

                    match record.phase {
                        ImportPhase::Evaluation => {}
                        ImportPhase::Defer => self.print(b" defer"),
                        ImportPhase::Source => self.print(b" source"),
                    }

                    let mut item_count: usize = 0;

                    if let Some(name) = &s.default_name {
                        self.print(b" ");
                        self.print_symbol(name.ref_);
                        item_count += 1;
                    }

                    if !slice_of(s.items).is_empty() {
                        if item_count > 0 {
                            self.print(b",");
                        }
                        self.print_space();

                        self.print(b"{");
                        if !s.is_single_line {
                            self.indent();
                        } else {
                            self.print_space();
                        }

                        for (i, item) in slice_of(s.items).iter().enumerate() {
                            if i != 0 {
                                self.print_comma(s.is_single_line);
                                if s.is_single_line {
                                    self.print_space();
                                }
                            }
                            if !s.is_single_line {
                                self.print_newline();
                                self.print_indent();
                            }
                            self.print_clause_item(item);
                        }

                        if !s.is_single_line {
                            self.unindent();
                            self.print_newline();
                            self.print_indent();
                        } else {
                            self.print_space();
                        }
                        self.print(b"}");
                        item_count += 1;
                    }

                    if has_star {
                        // One statement cannot have both.
                        if !slice_of(s.items).is_empty() {
                            self.print_whitespacer(ws!(b" from "));
                            self.print_import_record_path(record);
                            self.print_import_attributes(record);
                            self.print_whitespacer(ws!(b"; import"));
                        } else if item_count > 0 {
                            self.print(b",");
                        }
                        self.print_space();
                        self.print_whitespacer(ws!(b"* as"));
                        self.print(b" ");
                        self.print_symbol(s.namespace_ref);
                        item_count += 1;
                    }

                    if item_count > 0 {
                        if !self.options.minify_whitespace
                            || has_star
                            || slice_of(s.items).is_empty()
                        {
                            self.print(b" ");
                        }
                        self.print_whitespacer(ws!(b"from "));
                    }

                    self.print_import_record_path(record);
                    let printed_type = self.print_import_attributes(record);
                    self.print_semicolon_after_statement();

                    self.record_import(s, record, printed_type);
                }
                StmtData::SBlock(s) => {
                    self.print_indent();
                    self.print_block(stmt.loc, slice_of(s.stmts), Some(s.close_brace_loc));
                    self.print_newline();
                }
                StmtData::SDebugger(_) => {
                    self.print_indent();
                    self.print_space_before_identifier();
                    self.add_source_mapping(stmt.loc);
                    self.print(b"debugger");
                    self.print_semicolon_after_statement();
                }
                StmtData::SDirective(s) => {
                    debug_assert!(self.dialect != Dialect::Json);
                    self.print_indent();
                    self.print_space_before_identifier();
                    self.add_source_mapping(stmt.loc);
                    self.print_string_literal_utf8(s.value.slice(), false);
                    self.print_semicolon_after_statement();
                }
                StmtData::SBreak(s) => {
                    self.print_indent();
                    self.print_space_before_identifier();
                    self.add_source_mapping(stmt.loc);
                    self.print(b"break");
                    if let Some(label) = &s.label {
                        self.print(b" ");
                        self.add_optional_source_mapping_for_name(*label);
                        self.print_symbol(label.ref_);
                    }
                    self.print_semicolon_after_statement();
                }
                StmtData::SContinue(s) => {
                    self.print_indent();
                    self.print_space_before_identifier();
                    self.add_source_mapping(stmt.loc);
                    self.print(b"continue");
                    if let Some(label) = &s.label {
                        self.print(b" ");
                        self.add_optional_source_mapping_for_name(*label);
                        self.print_symbol(label.ref_);
                    }
                    self.print_semicolon_after_statement();
                }
                StmtData::SReturn(s) => {
                    self.print_indent();
                    self.print_space_before_identifier();
                    self.add_source_mapping(stmt.loc);
                    self.print(b"return");
                    if let Some(value) = s.value {
                        self.print_space();
                        self.print_expr(value, Level::Lowest, ExprFlag::none());
                    }
                    self.print_semicolon_after_statement();
                }
                StmtData::SThrow(s) => {
                    self.print_indent();
                    self.print_space_before_identifier();
                    self.add_source_mapping(stmt.loc);
                    self.print(b"throw");
                    self.print_space();
                    self.print_expr(s.value, Level::Lowest, ExprFlag::none());
                    self.print_semicolon_after_statement();
                }
                StmtData::SExpr(s) => {
                    if let Some(counter) = s.value.as_count() {
                        self.print_counter(counter, Event::Reached, 0);
                        return;
                    }
                    if !self.options.minify_whitespace && self.options.indent.count > 0 {
                        self.print_indent();
                    }
                    if let Some(value) = self.late_fold_unused(s.value) {
                        self.stmt_start = self.writer.written();
                        self.print_expr(value, Level::Lowest, ExprFlag::expr_result_is_unused());
                        self.print_semicolon_after_statement();
                    } else {
                        // "if (x) empty();" => "if (x) ;"
                        self.print(b";");
                        self.print_newline();
                    }
                }
                other => {
                    let name: &'static str = other.tag().into();
                    Output::panic(format_args!("Unexpected tag in printStmt: .{}", name));
                }
            }
            self.prev_stmt_tag = new_tag;
        }

        #[inline(never)]
        fn record_export_from(
            &mut self,
            s: &S::ExportFrom,
            import_record: &ImportRecord,
            printed_type: Option<bun_ast::Loader>,
        ) {
            let Some(mi) = &mut self.module_info else {
                return;
            };
            let irp_id = mi.str(import_record.path.text);
            let fetch_parameters = mi.fetch_parameters(printed_type);
            mi.request_module(irp_id, fetch_parameters);
            for item in slice_of(s.items).iter() {
                let name = self.renamer.name_for_symbol(item.name.ref_);
                let alias_id = mi.str(item.alias.slice());
                let name_id = mi.str(name);
                mi.add_export_info_indirect(alias_id, name_id, irp_id, fetch_parameters);
            }
        }

        #[inline(never)]
        fn record_import(
            &mut self,
            s: &S::Import,
            record: &ImportRecord,
            printed_type: Option<bun_ast::Loader>,
        ) {
            let Some(mi) = &mut self.module_info else {
                return;
            };
            let irp_id = mi.str(record.path.text);
            let fetch_parameters = mi.fetch_parameters(printed_type);
            mi.request_module_with_phase(irp_id, fetch_parameters, record.phase);

            if let Some(name) = &s.default_name {
                let local_name = self.renamer.name_for_symbol(name.ref_);
                let local_name_id = mi.str(local_name);
                if record.phase == ImportPhase::Source {
                    // `import source x from "mod"` binds the module source, not the default export.
                    mi.add_import_info_source(irp_id, local_name_id, fetch_parameters);
                } else {
                    let default_id = mi.str(b"default");
                    mi.add_import_info_single(
                        irp_id,
                        default_id,
                        local_name_id,
                        fetch_parameters,
                        false,
                    );
                }
            }

            for item in slice_of(s.items).iter() {
                let local_name = self.renamer.name_for_symbol(item.name.ref_);
                let local_name_id = mi.str(local_name);
                let alias_id = mi.str(item.alias.slice());
                mi.add_import_info_single(irp_id, alias_id, local_name_id, fetch_parameters, false);
            }

            if binds_namespace(s, record) {
                let local_name = self.renamer.name_for_symbol(s.namespace_ref);
                let local_name_id = mi.str(local_name);
                if record.phase == ImportPhase::Defer {
                    mi.add_import_info_namespace_defer(irp_id, local_name_id, fetch_parameters);
                } else {
                    mi.add_import_info_namespace(irp_id, local_name_id, fetch_parameters);
                }
            }
        }

        /// Always `with`: `assert` is a syntax error since Node.js 22 and Chrome 126.
        fn print_import_attributes(&mut self, record: &ImportRecord) -> Option<bun_ast::Loader> {
            // JSC keys a module by its `type`: with one that Bun ignores, it would load the file twice.
            let loader = record.attributes.loader()?;
            let is_supported = match self.dialect {
                // Bun runs a bundle without `add_re_export_import_record`.
                Dialect::BunJs => record.loader.is_some() || !self.options.bundling,
                // Node.js and browsers reject every other attribute.
                _ => matches!(loader, bun_ast::Loader::Json | bun_ast::Loader::Css),
            };
            if is_supported {
                self.print_whitespacer(ws!(b" with { type: "));
                self.print_string_literal_utf8(loader.type_attribute().as_bytes(), false);
                self.print_whitespacer(ws!(b" }"));
            }
            is_supported.then_some(loader)
        }

        pub(crate) fn print_import_record_path(&mut self, import_record: &ImportRecord) {
            debug_assert!(self.dialect != Dialect::Json);

            if self.maps_every_token() && import_record.range.len > 0 {
                self.add_source_mapping(import_record.range.loc);
            }
            let quote = best_quote_char_for_string(import_record.path.text, false);
            self.print(quote);
            self.print_string_characters_utf8(import_record.path.text, quote);
            self.print(quote);
        }

        #[inline]
        fn print_disabled_import(&mut self) {
            self.print_whitespacer(ws!(b"(() => ({}))"));
        }

        pub(crate) fn print_for_loop_init(&mut self, init_st: Stmt, extra_flags: ExprFlagSet) {
            match &init_st.data {
                StmtData::SExpr(s) => {
                    self.for_init_start = self.writer.written();
                    self.print_expr(
                        s.value,
                        Level::Lowest,
                        ExprFlag::ForbidIn | ExprFlag::ExprResultIsUnused | extra_flags,
                    );
                }
                StmtData::SLocal(s) => {
                    let flags = ExprFlag::ForbidIn.into();
                    self.print_decls(
                        s.kind,
                        s.decls.slice(),
                        flags,
                        TopLevelAndIsExport::default(),
                    );
                }
                // for(;)
                StmtData::SEmpty(_) => {}
                _ => Output::panic(format_args!("Internal error: Unexpected stmt in for loop")),
            }
        }

        pub(crate) fn print_if(&mut self, s: &S::If, loc: bun_ast::Loc) {
            // `else if` chains recurse here directly without passing through
            // `print_stmt`, so they need their own guard.
            if !self.stack_check.is_safe_to_recurse() {
                self.stack_overflowed = true;
                return;
            }

            self.print_space_before_identifier();
            self.add_source_mapping(loc);
            let mut no = s.no;
            if self.options.coverage.is_some()
                && let Some(counters) = no.take_if(|it| it.without_counters().is_none())
            {
                self.print_counters_in(counters.counters(), Event::Skipped);
            }
            self.print(b"if");
            self.print_space();
            self.print(b"(");
            self.print_expr(s.test, Level::Lowest, ExprFlag::none());
            self.print(b")");

            let yes = self.print_counters_of_body(s.yes);
            match &yes.data {
                StmtData::SBlock(block) => {
                    self.print_space();
                    self.print_block(yes.loc, slice_of(block.stmts), Some(block.close_brace_loc));
                    if no.is_some() {
                        self.print_space();
                    } else {
                        self.print_newline();
                    }
                }
                _ => {
                    if Self::wrap_to_avoid_ambiguous_else(yes) {
                        self.print_space();
                        self.print(b"{");
                        self.print_newline();

                        self.indent();
                        self.print_stmt(yes);
                        self.unindent();
                        self.needs_semicolon = false;

                        self.print_indent();
                        self.print(b"}");

                        if no.is_some() {
                            self.print_space();
                        } else {
                            self.print_newline();
                        }
                    } else {
                        self.print_newline();
                        self.indent();
                        self.print_stmt(yes);
                        self.unindent();

                        if no.is_some() {
                            self.print_indent();
                        }
                    }
                }
            }

            if let Some(no_block) = no {
                self.print_semicolon_if_needed();
                self.print_space_before_identifier();
                self.add_source_mapping(s.else_loc.to_nullable().unwrap_or(no_block.loc));
                self.print(b"else");
                let no_block = &self.print_counters_of_body(no_block);

                match &no_block.data {
                    StmtData::SBlock(block) => {
                        self.print_space();
                        let close_brace_loc =
                            self.maps_every_token().then_some(block.close_brace_loc);
                        self.print_block(no_block.loc, slice_of(block.stmts), close_brace_loc);
                        self.print_newline();
                    }
                    StmtData::SIf(s_if) => {
                        self.print_if(s_if, no_block.loc);
                    }
                    _ => {
                        self.print_newline();
                        self.indent();
                        self.print_stmt(*no_block);
                        self.unindent();
                    }
                }
            }
        }

        pub(crate) fn wrap_to_avoid_ambiguous_else(mut s: Stmt) -> bool {
            loop {
                s = match s.without_counters().unwrap_or(s).data {
                    StmtData::SIf(index) => match index.no.and_then(Stmt::without_counters) {
                        Some(no) => no,
                        None => return true,
                    },
                    StmtData::SFor(current) => current.body,
                    StmtData::SForIn(current) => current.body,
                    StmtData::SForOf(current) => current.body,
                    StmtData::SWhile(current) => current.body,
                    StmtData::SWith(current) => current.body,
                    StmtData::SLabel(current) => current.stmt,
                    _ => return false,
                }
            }
        }

        /// A declarator whose pattern binds only names the linker bound to
        /// exports, so it declares nothing.
        fn binds_only_bound_imports(&self, decl: &G::Decl) -> bool {
            let BindingData::BObject(object) = &decl.binding.data else {
                return false;
            };
            let properties = slice_of(object.get().properties);
            !properties.is_empty()
                && properties.iter().all(|property| {
                    matches!(&property.value.data, BindingData::BIdentifier(id)
                        if self.symbols().get_const(id.get().r#ref)
                            .is_some_and(|symbol| symbol.is_bound_import_item()))
                })
        }

        fn print_local_stmt(
            &mut self,
            loc: bun_ast::Loc,
            is_export: bool,
            kind: S::Kind,
            decls: &[G::Decl],
        ) {
            self.print_semicolon_if_needed();
            self.print_indent();
            self.print_space_before_identifier();
            self.print_decl_stmt(loc, is_export, kind, decls);
        }

        /// The initializer of such a declarator, as a statement. Its value is
        /// `{}`, so an `await` of it is unused too.
        fn print_unused_load(&mut self, loc: bun_ast::Loc, value: Expr) {
            if matches!(value.data, ExprData::EIdentifier(_)) {
                return;
            }
            self.print_semicolon_if_needed();
            if !self.options.minify_whitespace && self.options.indent.count > 0 {
                self.print_indent();
            }
            self.stmt_start = self.writer.written();
            self.add_source_mapping(loc);
            if let ExprData::EAwait(e) = value.data {
                self.print_space_before_identifier();
                self.print(b"await");
                self.print_space();
                self.print_expr(
                    e.value,
                    Level::Prefix.sub(1),
                    ExprFlag::expr_result_is_unused(),
                );
            } else {
                self.print_expr(value, Level::Lowest, ExprFlag::expr_result_is_unused());
            }
            self.print_semicolon_after_statement();
        }

        /// The import `target` names: an import identifier, or a local a
        /// pattern binds that the linker bound like one (`const { X } = await
        /// import(…)`).
        #[inline]
        pub(crate) fn import_ref(&self, target: Expr) -> Option<Ref> {
            match &target.data {
                ExprData::EImportIdentifier(id) => Some(id.ref_),
                ExprData::EIdentifier(id)
                    if self.options.has_dynamic_import_items
                        && self
                            .symbols()
                            .get_const(id.ref_)
                            .is_some_and(|symbol| symbol.is_bound_import_item()) =>
                {
                    Some(id.ref_)
                }
                _ => None,
            }
        }

        /// `X.name` where the linker bound the access straight to an export
        /// (`LinkerGraph::import_member_bindings`): the import identifier to
        /// print in its place.
        fn import_member_binding(&self, target: Expr, name: &[u8]) -> Option<Expr> {
            let import_ref = self.import_ref(target)?;
            let binding = *self
                .options
                .import_member_bindings?
                .get(&import_ref)?
                .get(name)?;
            Some(Expr::init(E::ImportIdentifier::new(binding), target.loc))
        }

        /// `typeof X === "undefined" || ... ? Object : X.a.b` in decorator metadata, where the linker looked into `X`.
        #[cold]
        fn try_to_print_dotted_type(
            &mut self,
            e: &E::If,
            level: Level,
            flags: ExprFlagSet,
        ) -> bool {
            let mut guard = e.test;
            while let ExprData::EBinary(binary) = guard.data {
                guard = binary.left;
            }
            let ExprData::EUnary(type_of) = guard.data else {
                return false;
            };
            if !(type_of.flags).contains(E::UnaryFlags::GUARDS_IMPORT_PROPERTY_USE)
                || !self.has_import_member_bindings(type_of.value)
            {
                return false;
            }

            let key = js_ast::dotted_type::key(e.no);
            let names_no_value = self.import_member_binding(type_of.value, &key).is_some();
            if names_no_value {
                self.print_expr(e.yes, level, flags);
                return true;
            }

            // In an import cycle the export may not be initialized yet, and then `typeof` throws too.
            debug_assert!(level.lt(Level::Conditional));
            self.print_whitespacer(ws!(b"(() => { try { return "));
            self.print_expr(e.no, Level::Lowest, ExprFlag::none());
            self.print_whitespacer(ws!(b" } catch {} })() ?? "));
            self.print_expr(e.yes, Level::NullishCoalescing, ExprFlag::none());
            true
        }

        #[cold]
        fn has_import_member_bindings(&self, target: Expr) -> bool {
            (self
                .options
                .import_member_bindings
                .zip(self.import_ref(target)))
            .is_some_and(|(bindings, import_ref)| bindings.contains(&import_ref))
        }

        pub(crate) fn try_to_get_imported_enum_value(
            &self,
            target: Expr,
            name: &[u8],
        ) -> Option<js_ast::InlinedEnumValueDecoded> {
            let base = self.import_ref(target)?;
            {
                let ref_ = self.symbols().follow(base);
                if let Some(symbol) = self.symbols().get_const(ref_) {
                    if symbol.kind == js_ast::symbol::Kind::TsEnum {
                        if let Some(enum_value) = self.options.ts_enums.and_then(|m| m.get(&ref_)) {
                            if let Some(value) = enum_value.get(name) {
                                return Some(value.decode());
                            }
                        }
                    }
                }
            }
            None
        }

        pub(crate) fn print_inlined_enum(
            &mut self,
            inlined: js_ast::InlinedEnumValueDecoded,
            comment: &[u8],
            level: Level,
            loc: bun_ast::Loc,
        ) {
            self.add_source_mapping(loc);
            match inlined {
                js_ast::InlinedEnumValueDecoded::Number(num) => self.print_number(num, level),
                // TODO: extract printString
                js_ast::InlinedEnumValueDecoded::String(str) => self.print_expr(
                    // Arena-owned `*const EString` (encoded non-null at NaN-box time);
                    // wrap via the safe `From<NonNull>` ctor — printer only reads it.
                    Expr {
                        data: ExprData::EString(js_ast::StoreRef::from(
                            NonNull::new(str.cast_mut()).expect("inlined enum string non-null"),
                        )),
                        loc: bun_ast::Loc::EMPTY,
                    },
                    level,
                    ExprFlagSet::empty(),
                ),
            }

            if !self.options.minify_whitespace && !self.options.minify_identifiers {
                if !strings::contains(comment, b"*/") {
                    self.print(b" /* ");
                    self.print(&*self.escape_comment(comment));
                    self.print(b" */");
                }
            }
        }

        pub(crate) fn print_decl_stmt(
            &mut self,
            loc: bun_ast::Loc,
            is_export: bool,
            kind: S::Kind,
            decls: &[G::Decl],
        ) {
            if is_export {
                self.print(b"export ");
            }
            self.add_source_mapping(loc);
            let tlm = TopLevelAndIsExport { is_export };
            self.print_decls(kind, decls, ExprFlag::none(), tlm);
            self.print_semicolon_after_statement();
        }

        #[inline]
        pub(crate) fn print_identifier(&mut self, identifier: &[u8]) {
            if self.dialect == Dialect::BunJs {
                self.print_identifier_ascii_only(identifier);
            } else {
                self.print(identifier);
            }
        }

        fn print_identifier_ascii_only(&mut self, identifier: &[u8]) {
            // Fast path: ~all identifiers are pure ASCII. A single SIMD scan + one
            // print() beats the per-byte CodepointIterator loop below. Valid JS
            // identifier bytes in the ASCII range are [$_a-zA-Z0-9], so the < 0x80
            // check is equivalent to the FIRST_ASCII..=LAST_ASCII range here.
            if strings::is_all_ascii(identifier) {
                self.print(identifier);
                return;
            }

            let mut ascii_start: usize = 0;
            let mut is_ascii = false;
            let iter = CodepointIterator::init(identifier);
            let mut cursor = strings::Cursor::default();
            while iter.next(&mut cursor) {
                match cursor.c as u32 {
                    FIRST_ASCII..=LAST_ASCII => {
                        if !is_ascii {
                            ascii_start = cursor.i as usize;
                            is_ascii = true;
                        }
                    }
                    _ => {
                        if is_ascii {
                            self.print(&identifier[ascii_start..(cursor.i as usize)]);
                            is_ascii = false;
                        }
                        self.print(b"\\u{");
                        let _ = self.fmt(format_args!("{:x}", cursor.c));
                        self.print(b"}");
                    }
                }
            }

            if is_ascii {
                self.print(&identifier[ascii_start..]);
            }
            self.need_space_before_identifier = self.writer.written();
        }

        pub(crate) fn print_number(&mut self, value: f64, level: Level) {
            let abs_value = value.abs();
            if self.dialect == Dialect::Json && !value.is_finite() {
                // JSON has no token for these. As JSON.stringify.
                self.print_space_before_identifier();
                self.print(b"null");
            } else if value.is_nan() {
                if !self.may_shadow(b"NaN", &self.declares_nan) {
                    self.print_space_before_identifier();
                    self.print(b"NaN");
                } else if level.gte(Level::Multiply) {
                    self.print_whitespacer(ws!(b"(0 / 0)"));
                } else {
                    self.print_space_before_identifier();
                    self.print_whitespacer(ws!(b"0 / 0"));
                }
            } else if value.is_infinite() {
                let is_neg_inf = value.is_sign_negative();
                let wrap = (self.prints_infinity_as_division() && level.gte(Level::Multiply))
                    || (is_neg_inf && level.gte(Level::Prefix));

                if wrap {
                    self.print(b"(");
                }

                if is_neg_inf {
                    self.print_space_before_operator(Op::Code::UnNeg);
                    self.print(b"-");
                } else {
                    self.print_space_before_identifier();
                }

                if !self.prints_infinity_as_division() {
                    self.print(b"Infinity");
                } else if self.options.minify_whitespace {
                    self.print(b"1/0");
                } else {
                    self.print(b"1 / 0");
                }

                if wrap {
                    self.print(b")");
                }
            } else if !value.is_sign_negative() {
                self.print_space_before_identifier();
                self.print_non_negative_float(abs_value);
            } else if level.gte(Level::Prefix) {
                // Expressions such as "(-1).toString" need to wrap negative numbers.
                // Instead of testing for "value < 0" we test for "signbit(value)" and
                // "!isNaN(value)" because we need this to be true for "-0" and "-0 < 0"
                // is false.
                self.print(b"(-");
                self.print_non_negative_float(abs_value);
                self.print(b")");
            } else {
                self.print_space_before_operator(Op::Code::UnNeg);
                self.print(b"-");
                self.print_non_negative_float(abs_value);
            }
        }

        fn escape_comment<'t>(&self, text: &'t [u8]) -> std::borrow::Cow<'t, [u8]> {
            if self.options.inline_script {
                strings::escape_closing_tag(text, b"/script")
            } else {
                text.into()
            }
        }

        pub(crate) fn print_indented_comment(&mut self, text: &[u8]) {
            let escaped = self.escape_comment(text);
            let mut text = &*escaped;
            if text.starts_with(b"/*") {
                // Re-indent multi-line comments
                while let Some(newline_index) = strings::index_of_char(text, b'\n') {
                    let newline_index = newline_index as usize;
                    // Skip over \r if it precedes \n
                    if newline_index > 0 && text[newline_index - 1] == b'\r' {
                        self.print(&text[..newline_index - 1]);
                        self.print(b"\n");
                    } else {
                        self.print(&text[..newline_index + 1]);
                    }
                    self.print_indent();
                    text = &text[newline_index + 1..];
                }
                self.print(text);
                self.print_newline();
            } else {
                // Print a mandatory newline after single-line comments
                if !text.is_empty() && text[text.len() - 1] == b'\r' {
                    text = &text[..text.len() - 1];
                }
                self.print(text);
                self.print(b"\n");
            }
        }

        pub(crate) fn init(
            writer: W,
            bump: &'a bun_alloc::Arena,
            import_records: &'a [ImportRecord<'a>],
            opts: Options<'a>,
            renamer: rename::Renamer<'a>,
            source_map_builder: SourceMap::chunk::Builder<'a>,
        ) -> Self {
            Self {
                bump,
                dialect: Dialect::Js,
                generate_source_map: false,
                import_records,
                needs_semicolon: false,
                stmt_start: -1,
                options: opts,
                export_default_start: -1,
                arrow_expr_start: -1,
                for_init_start: -1,
                prev_op: Op::Code::BinAdd,
                prev_op_end: -1,
                prev_num_end: -1,
                need_space_before_identifier: -1,
                with_nesting: 0,
                declares_nan: core::cell::OnceCell::new(),
                declares_undefined: core::cell::OnceCell::new(),
                writer,
                renamer,
                prev_stmt_tag: StmtTag::SEmpty,
                line_start: Default::default(),
                source_map_builder,
                temporary_bindings: Vec::new(),
                binary_expression_stack: Vec::new(),
                stack_check: bun_core::StackCheck::init(),
                stack_overflowed: false,
                assignment_to_macro_result: None,
                name_to_keep: None,
                shadows_naming_global: false,
                is_in_function: false,
                method_body_start: None,
                is_in_class: false,
                was_lazy_export: false,
                module_info: None,
            }
        }

        pub(crate) fn print_dev_server_module(
            &mut self,
            source: &bun_ast::Source,
            ast: &BundledAstView,
            part: &js_ast::Part,
        ) {
            self.indent();
            self.print_indent();

            self.print_string_literal_utf8(source.path.pretty, false);

            let stmts = slice_of(part.stmts);
            let func = &stmts[0]
                .data
                .s_expr()
                .unwrap()
                .value
                .data
                .e_function()
                .expect("infallible: variant checked")
                .func;

            // Special-case lazy-export AST. The `SLazyExport` stmt is only
            // still present when linking skipped `generate_code_for_lazy_export`
            // (the dev server's incremental graph); the full `link()` used by
            // `bun build --format=internal_bake_dev` rewrites it into a
            // `module.exports = ...` assignment printed by the CommonJS branch
            // below.
            let body_stmts = slice_of(func.body.stmts);
            if ast.has_lazy_export
                && let Some(lazy) = body_stmts
                    .first()
                    .and_then(|stmt| stmt.data.s_lazy_export())
            {
                if self.options.wasm_file_for_dev_server.is_some() {
                    self.print(b": Object.assign(function ");
                }
                self.print_fn_args(
                    Some(func.open_parens_loc),
                    slice_of(func.args),
                    func.flags.contains(G::FnFlags::HasRestArg),
                );
                self.print_space();
                self.print(b"{\n");
                if !matches!(*lazy, ExprData::EUndefined(_)) {
                    self.indent();
                    self.print_indent();
                    self.print_symbol(self.options.hmr_ref);
                    self.print(b".cjs.exports = ");
                    if self.options.input_loader == Some(bun_ast::Loader::Binary) {
                        self.print_symbol(self.options.hmr_ref);
                        self.print(b".bytes = ");
                    }
                    self.print_expr(
                        Expr {
                            data: *lazy,
                            loc: body_stmts[0].loc,
                        },
                        Level::Comma,
                        ExprFlagSet::empty(),
                    );
                    self.print(b"; // bun .s_lazy_export\n");
                    self.unindent();
                }
                self.print_indent();
                if let Some(wasm) = self.options.wasm_file_for_dev_server.take() {
                    self.print(b"}, { wasmUrl: ");
                    let url = Expr {
                        data: *lazy,
                        loc: body_stmts[0].loc,
                    };
                    self.print_expr(url, Level::Comma, ExprFlagSet::empty());
                    match wasm {
                        DevServerWasmFile::Fetched => {}
                        DevServerWasmFile::OnDisk => {
                            self.print(b", wasmPath: ");
                            self.print_string_literal_utf8(source.path.text, false);
                        }
                        DevServerWasmFile::Base64(contents) => {
                            self.print(b", wasmBase64: ");
                            self.print_string_literal_utf8(&contents, false);
                        }
                    }
                    self.print(b" }),\n");
                } else {
                    self.print(b"},\n");
                }
                return;
            }
            // ESM is represented by an array tuple [ dependencies, exports, starImports, load, async ];
            if ast.exports_kind == js_ast::ExportsKind::Esm {
                self.print(b": [ [");
                // Print the dependencies.
                if stmts.len() > 1 {
                    self.indent();
                    self.print(b"\n");
                    for stmt in &stmts[1..] {
                        self.print_indent();
                        let import = stmt.data.s_import().unwrap();
                        let record = self.import_record(import.import_record_index as usize);
                        if record.phase == ImportPhase::Source {
                            // The prefix is `sourceIdPrefix` of hmr-module.ts.
                            let id = [b"bun:source:", record.path.pretty].concat();
                            self.print_string_literal_utf8(&id, false);
                        } else {
                            self.print_string_literal_utf8(record.path.pretty, false);
                        }

                        let item_count = u32::from(import.default_name.is_some())
                            + u32::try_from(slice_of(import.items).len()).expect("int cast");
                        let _ = self.fmt(format_args!(", {},", item_count));
                        if item_count == 0 {
                            // Add a comment explaining why the number could be zero
                            self.print(if !import.star_name_loc.is_empty() {
                                b" // namespace import".as_slice()
                            } else {
                                b" // bare import".as_slice()
                            });
                        } else {
                            if import.default_name.is_some() {
                                self.print(b" \"default\",");
                            }
                            for item in slice_of(import.items).iter() {
                                self.print(b" ");
                                self.print_string_literal_utf8(item.alias.slice(), false);
                                self.print(b",");
                            }
                        }
                        self.print(b"\n");
                    }
                    self.unindent();
                    self.print_indent();
                }
                self.print(b"], [");

                // Print the exports
                if ast.named_exports.count() > 0 {
                    self.indent();
                    let mut len: usize = usize::MAX;
                    for key in ast.named_exports.keys() {
                        if len > 120 {
                            self.print_newline();
                            self.print_indent();
                            len = 0;
                        } else {
                            self.print(b" ");
                        }
                        len += key.len();
                        self.print_string_literal_utf8(key, false);
                        self.print(b",");
                    }
                    self.unindent();
                    self.print_newline();
                    self.print_indent();
                }
                self.print(b"], [");

                // Print export stars
                self.indent();
                let mut had_any_stars = false;
                for &star in ast.export_star_import_records {
                    let record = self.import_record(star as usize);
                    // The runtime defines names from this list, so not for a module the barrel optimization left out.
                    if record.path.is_disabled
                        || record.flags.contains(ImportRecordFlags::IS_UNUSED)
                    {
                        continue;
                    }
                    had_any_stars = true;
                    self.print_newline();
                    self.print_indent();
                    self.print_string_literal_utf8(record.path.pretty, false);
                    self.print(b",");
                }
                self.unindent();
                if had_any_stars {
                    self.print_newline();
                    self.print_indent();
                }
                self.print(b"], ");

                // Print the closure that declares the module and returns its body.
                self.print_fn_args(
                    Some(func.open_parens_loc),
                    slice_of(func.args),
                    func.flags.contains(G::FnFlags::HasRestArg),
                );
                self.print(b" => {\n");
                self.indent();
                let body = body_stmts.split_last().and_then(|(last, declarations)| {
                    match last.data {
                        StmtData::SReturn(st) => st.value,
                        _ => None,
                    }
                    .filter(|value| matches!(value.data, ExprData::EArrow(_)))
                    .map(|body| (body, declarations))
                });
                if let Some((body, declarations)) = body {
                    self.print_block_body(declarations);
                    self.print_semicolon_if_needed();
                    self.print_indent();
                    // The first statement of the body is the nearest source position for this line.
                    if let ExprData::EArrow(arrow) = body.data
                        && let Some(first) = slice_of(arrow.body.stmts).first()
                    {
                        self.add_source_mapping(first.loc);
                    }
                    self.print(b"return ");
                    // In parentheses, so that V8 compiles the body with this closure and does not parse it twice.
                    self.print_expr(body, Level::Assign, ExprFlag::none());
                    self.print_semicolon_after_statement();
                } else {
                    self.print_block_body(body_stmts);
                }
                self.unindent();
                self.print_indent();
                self.print(b"}, ");

                // Print isAsync
                self.print(if ast.has_top_level_await {
                    b"true".as_slice()
                } else {
                    b"false".as_slice()
                });
                self.print(b"],\n");
            } else {
                debug_assert!(ast.exports_kind == js_ast::ExportsKind::Cjs);
                self.print_func(func);
                self.print(b",\n");
            }

            self.unindent();
        }
    }
} // mod __gated_printer

// ───────────────────────────────────────────────────────────────────────────
// PrintArg helper trait (polymorphic args for `print()`)
// ───────────────────────────────────────────────────────────────────────────

pub trait PrintArg {
    fn print_into<W: WriterTrait>(self, w: &mut W);
}
impl PrintArg for u8 {
    fn print_into<W: WriterTrait>(self, w: &mut W) {
        w.print_byte(self);
    }
}
impl PrintArg for &[u8] {
    fn print_into<W: WriterTrait>(self, w: &mut W) {
        w.print_slice(self);
    }
}
impl<const N: usize> PrintArg for &[u8; N] {
    fn print_into<W: WriterTrait>(self, w: &mut W) {
        match *self.as_slice() {
            [byte] => w.print_byte(byte),
            _ => w.print_slice(self),
        }
    }
}

// ───────────────────────────────────────────────────────────────────────────
// Writer (NewWriter)
// ───────────────────────────────────────────────────────────────────────────

/// Backend operations a `Writer` context provides.
pub trait WriterContext {
    fn write_byte(&mut self, char: u8);
    fn write_all(&mut self, buf: &[u8]);
    fn get_last_byte(&self) -> u8;
    fn get_last_last_byte(&self) -> u8;
    fn reserve_next(&mut self, count: u64);
    fn slice(&self) -> &[u8];
    fn take_buffer(&mut self) -> MutableString;
    fn done(&mut self) {}
}

/// Abstracted writer interface used by `Printer` (the methods Printer calls on `p.writer`).
pub trait WriterTrait {
    fn written(&self) -> i32;
    fn prev_char(&self) -> u8;
    fn prev_prev_char(&self) -> u8;
    fn print_byte(&mut self, b: u8);
    fn print_slice(&mut self, s: &[u8]);
    fn reserve(&mut self, count: u64);
    fn slice(&self) -> &[u8];
    fn done(&mut self);
    fn std_writer(&mut self) -> StdWriterAdapter<'_, Self>
    where
        Self: Sized,
    {
        StdWriterAdapter(self)
    }
    fn take_buffer(&mut self) -> MutableString;
    // No `ctx`/`get_mutable_buffer` accessor: source-map chunk generation reads
    // the written bytes through `slice()`.
}

pub struct StdWriterAdapter<'a, W: ?Sized>(&'a mut W);
impl<'a, W: WriterTrait + ?Sized> Write for StdWriterAdapter<'a, W> {
    fn write_all(&mut self, bytes: &[u8]) -> bun_io::Result<()> {
        self.0.print_slice(bytes);
        Ok(())
    }
}

#[derive(Default)]
pub struct Writer<C: WriterContext> {
    pub ctx: C,
}

impl<C: WriterContext> Writer<C> {
    pub fn init(ctx: C) -> Self {
        Self { ctx }
    }

    pub(crate) fn take_buffer(&mut self) -> MutableString {
        self.ctx.take_buffer()
    }
    pub(crate) fn slice(&self) -> &[u8] {
        self.ctx.slice()
    }

    #[inline]
    pub(crate) fn prev_char(&self) -> u8 {
        self.ctx.get_last_byte()
    }
    #[inline]
    pub(crate) fn prev_prev_char(&self) -> u8 {
        self.ctx.get_last_last_byte()
    }

    pub(crate) fn reserve(&mut self, count: u64) {
        self.ctx.reserve_next(count)
    }

    #[inline]
    pub(crate) fn print_byte(&mut self, b: u8) {
        self.ctx.write_byte(b);
    }

    #[inline]
    pub(crate) fn print_slice(&mut self, s: &[u8]) {
        self.ctx.write_all(s);
    }

    pub(crate) fn done(&mut self) {
        self.ctx.done()
    }
}

impl<C: WriterContext> WriterTrait for Writer<C> {
    /// Bytes in `ctx`'s buffer. The printer's position fields use -1 for "none".
    #[inline]
    fn written(&self) -> i32 {
        self.ctx.slice().len() as i32
    }
    #[inline]
    fn prev_char(&self) -> u8 {
        self.prev_char()
    }
    #[inline]
    fn prev_prev_char(&self) -> u8 {
        self.prev_prev_char()
    }
    #[inline]
    fn print_byte(&mut self, b: u8) {
        self.print_byte(b)
    }
    #[inline]
    fn print_slice(&mut self, s: &[u8]) {
        self.print_slice(s)
    }
    #[inline]
    fn reserve(&mut self, count: u64) {
        self.reserve(count)
    }
    #[inline]
    fn slice(&self) -> &[u8] {
        self.slice()
    }
    #[inline]
    fn done(&mut self) {
        self.done()
    }
    #[inline]
    fn take_buffer(&mut self) -> MutableString {
        self.take_buffer()
    }
}

// `&mut W` forwards to `W` so `printWithWriter(*BufferPrinter, ...)` works.
impl<W: WriterTrait> WriterTrait for &mut W {
    #[inline]
    fn written(&self) -> i32 {
        (**self).written()
    }
    #[inline]
    fn prev_char(&self) -> u8 {
        (**self).prev_char()
    }
    #[inline]
    fn prev_prev_char(&self) -> u8 {
        (**self).prev_prev_char()
    }
    #[inline]
    fn print_byte(&mut self, b: u8) {
        (**self).print_byte(b)
    }
    #[inline]
    fn print_slice(&mut self, s: &[u8]) {
        (**self).print_slice(s)
    }
    #[inline]
    fn reserve(&mut self, count: u64) {
        (**self).reserve(count)
    }
    #[inline]
    fn slice(&self) -> &[u8] {
        (**self).slice()
    }
    #[inline]
    fn done(&mut self) {
        (**self).done()
    }
    #[inline]
    fn take_buffer(&mut self) -> MutableString {
        (**self).take_buffer()
    }
}

// ───────────────────────────────────────────────────────────────────────────
// DirectWriter / BufferWriter
// ───────────────────────────────────────────────────────────────────────────

#[derive(Default)]
pub struct BufferWriter {
    pub buffer: MutableString,
    /// Watermark into `buffer.list` set by `done()`. Rust can't keep a
    /// self-borrowing slice in a field, so store the length and
    /// reslice on read (`written()` / `written_without_trailing_zero()`). Avoids the O(n)
    /// `to_vec().into_boxed_slice()` copy the previous port did on every `done()`.
    pub(crate) written_len: usize,
    pub append_newline: bool,
}

impl BufferWriter {
    pub(crate) fn take_buffer(&mut self) -> MutableString {
        core::mem::replace(&mut self.buffer, MutableString::init_empty())
    }

    pub fn get_written(&self) -> &[u8] {
        self.buffer.list.as_slice()
    }

    /// Slice set by `done()` — zero-cost reslice of `buffer`.
    pub fn written(&self) -> &[u8] {
        &self.buffer.list[..self.written_len]
    }

    pub fn init() -> BufferWriter {
        BufferWriter {
            buffer: MutableString::init_empty(),
            written_len: 0,
            append_newline: false,
        }
    }

    /// Like [`init`], but pre-sizes the output buffer. The transpiled output is
    /// almost always within a small factor of the source length, so reserving up
    /// front avoids the repeated grow+`memmove` the `Vec` doubling would
    /// otherwise do as the printer appends token-by-token. (`MutableString::init`
    /// is a no-op when `capacity == 0`.)
    pub(crate) fn with_capacity(capacity: usize) -> BufferWriter {
        BufferWriter {
            buffer: MutableString::init(capacity),
            written_len: 0,
            append_newline: false,
        }
    }

    #[inline]
    pub(crate) fn write_byte(&mut self, byte: u8) {
        self.buffer.list.push(byte);
    }

    #[inline]
    pub(crate) fn write_all(&mut self, bytes: &[u8]) {
        self.buffer.list.extend_from_slice(bytes);
    }

    #[inline]
    pub(crate) fn slice(&self) -> &[u8] {
        self.buffer.list.as_slice()
    }

    /// `prev_char` for the printer. The 2-byte window the printer queries is
    /// derived lazily from the tail of `buffer` here (a rare query site) rather
    /// than maintained after every `write_byte`/`write_all` (the hot path).
    #[inline]
    pub(crate) fn get_last_byte(&self) -> u8 {
        let list = &self.buffer.list;
        let len = list.len();
        if len >= 1 { list[len - 1] } else { 0 }
    }
    #[inline]
    pub(crate) fn get_last_last_byte(&self) -> u8 {
        let list = &self.buffer.list;
        let len = list.len();
        if len >= 2 { list[len - 2] } else { 0 }
    }

    pub(crate) fn reserve_next(&mut self, count: u64) {
        let n = usize::try_from(count).expect("int cast");
        self.buffer.list.reserve(n);
    }

    pub fn reset(&mut self) {
        self.buffer.reset();
        self.written_len = 0;
    }

    pub fn written_without_trailing_zero(&self) -> &[u8] {
        let mut written = &self.buffer.list[..self.written_len];
        while !written.is_empty() && written[written.len() - 1] == 0 {
            written = &written[..written.len() - 1];
        }
        written
    }

    pub(crate) fn done(&mut self) {
        if self.append_newline {
            self.append_newline = false;
            self.buffer.list.push(b'\n');
        }
        self.written_len = self.buffer.list.len();
    }
}

impl WriterContext for BufferWriter {
    #[inline]
    fn write_byte(&mut self, c: u8) {
        self.write_byte(c)
    }
    #[inline]
    fn write_all(&mut self, buf: &[u8]) {
        self.write_all(buf)
    }
    #[inline]
    fn get_last_byte(&self) -> u8 {
        self.get_last_byte()
    }
    #[inline]
    fn get_last_last_byte(&self) -> u8 {
        self.get_last_last_byte()
    }
    #[inline]
    fn reserve_next(&mut self, count: u64) {
        self.reserve_next(count)
    }
    #[inline]
    fn slice(&self) -> &[u8] {
        self.slice()
    }
    #[inline]
    fn take_buffer(&mut self) -> MutableString {
        self.take_buffer()
    }
    #[inline]
    fn done(&mut self) {
        self.done()
    }
}

pub type BufferPrinter = Writer<BufferWriter>;

// ───────────────────────────────────────────────────────────────────────────
// Format / GenerateSourceMap
// ───────────────────────────────────────────────────────────────────────────

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Format {
    Esm,
    // bun.js must escape non-latin1 identifiers in the output This is because
    // we load JavaScript as a UTF-8 buffer instead of a UTF-16 buffer
    // JavaScriptCore does not support UTF-8 identifiers when the source code
    // string is loaded as const char* We don't want to double the size of code
    // in memory...
    EsmAscii,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum GenerateSourceMap {
    Disable,
    Lazy,
    Eager,
}

impl GenerateSourceMap {
    pub(crate) fn lazy_if(generate: bool) -> Self {
        if generate { Self::Lazy } else { Self::Disable }
    }
    pub(crate) fn eager_if(generate: bool) -> Self {
        if generate { Self::Eager } else { Self::Disable }
    }
}

// ───────────────────────────────────────────────────────────────────────────
// Top-level print entry points — `get_source_map_builder` / `print` /
// `print_with_writer` are live (the
// `bun_crash_handler::current_action` / `bun_core::perf::trace` /
// `bun_sourcemap::chunk::Builder: Default` blockers are all real now, so the
// former `__gated_entry_points` wrapper has been flattened away).
// ───────────────────────────────────────────────────────────────────────────
use self::__gated_printer::{Dialect, Printer, slice_of};
use SourceMap::chunk::LineOffsetTables;
use js_ast::Ast;

pub(crate) fn get_source_map_builder<'a>(
    is_bun_platform: bool,
    generate_source_map: GenerateSourceMap,
    opts: &mut Options<'a>,
    source: &'a bun_ast::Source<'a>,
    approximate_newline_count: usize,
) -> SourceMap::chunk::Builder<'a> {
    if generate_source_map == GenerateSourceMap::Disable {
        return SourceMap::chunk::Builder::default();
    }

    let mut builder = SourceMap::chunk::Builder {
        source_map: SourceMap::chunk::SourceMapFormat::init(
            // opts.source_map_allocator orelse opts.allocator — allocator dropped
            if (is_bun_platform || opts.internal_source_map)
                && !opts.full_source_map
                && generate_source_map == GenerateSourceMap::Lazy
            {
                MappingsFormat::Internal
            } else {
                MappingsFormat::Vlq
            },
        ),
        input_source_map: opts.input_source_map.map(|map| (map, 0)),
        // Repeating the last mapping of a map from another tool gives strange results.
        cover_lines_without_mappings: opts.input_source_map.is_none(),
        line_offset_tables: match opts.line_offset_tables.take() {
            Some(table) => LineOffsetTables::Borrowed(table),
            None if generate_source_map == GenerateSourceMap::Lazy => LineOffsetTables::Deferred {
                contents: source.contents(),
                approximate_line_count: i32::try_from(approximate_newline_count).expect("int cast"),
            },
            None => LineOffsetTables::None,
        },
        ..Default::default()
    };
    // Pre-size the VLQ mappings buffer. With `--minify` we emit roughly one
    // mapping per token; growing from 0 by doubling means ~16 reallocs and
    // O(n) memmoves on a large module. The estimate is intentionally
    // conservative — undershooting still saves the early small reallocs and
    // the buffer doubles from there. Only the bundler/external path uses
    // `data` directly; the internal (Lazy) path writes through
    // `internal` and would just waste the reservation.
    if builder.source_map.ctx.internal.is_none() {
        let hint = (source.contents.len() / 4).max(approximate_newline_count.saturating_mul(4));
        let _ = builder.source_map.ctx.data.grow_if_needed(hint);
    }
    builder
}

// ───────────────────────────────────────────────────────────────────────────
// Top-level print entry points
// ───────────────────────────────────────────────────────────────────────────

pub fn print_ast<'a>(
    writer: &mut BufferPrinter,
    bump: &'a bun_alloc::Arena,
    tree: &'a Ast,
    mut symbols: js_ast::symbol::Map,
    source: &'a bun_ast::Source<'a>,
    opts: Options<'a>,
    is_bun_platform: bool,
    generate_source_map: bool,
) -> crate::Result<usize> {
    bun_crash_handler::scoped_action!(bun_crash_handler::Action::Print(source.path.text));

    // Declared out here so that what `renamer` borrows outlives the branch that makes it.
    let mut minify_renamer;
    let module_scope = &tree.module_scope;
    let stable_source_indices = [source.index.0];
    let renamer = if opts.minify_identifiers {
        // Any other file may be a script, whose top-level names are globals.
        let is_module = !tree.export_keyword.is_empty()
            || !tree.top_level_await_keyword.is_empty()
            || tree.uses_exports_ref
            || tree.uses_module_ref
            || tree.uses_require_ref
            || matches!(
                source.path.name().ext,
                b".mjs" | b".mts" | b".cjs" | b".cts"
            )
            || (tree.parts.iter())
                .filter(|part| part.tag != js_ast::PartTag::Runtime)
                .flat_map(|part| part.stmts.iter())
                .any(|stmt| matches!(stmt.data, js_ast::StmtData::SImport(_)));
        let is_global = |symbol: &js_ast::Symbol| !is_module && !symbol.hides_defined_path();
        let globals: Vec<Ref> = (module_scope.members.values())
            .map(|member| member.ref_)
            .filter(|&ref_| symbols.get_const(ref_).is_some_and(is_global))
            .collect();

        // Pinned before the reserved names are computed so no slot takes one of these names.
        let dont_break_the_code = [tree.module_ref, tree.exports_ref, tree.require_ref]
            .into_iter()
            .chain(globals)
            .chain(tree.named_exports.values().iter().map(|export| export.ref_));
        for mut ref_ in dont_break_the_code {
            // `export var t; var t` exports a linked ref, and the renamer names the symbol it links to.
            while let Some(symbol) = symbols.get_mut(ref_) {
                symbol.set_must_not_be_renamed(true);
                if !symbol.has_link() {
                    break;
                }
                ref_ = symbol.link.get();
            }
        }

        let mut reserved_names =
            rename::compute_initial_reserved_names(opts.module_type, opts.keep_names);
        rename::compute_reserved_names_for_scope(module_scope, &symbols, &mut reserved_names);
        minify_renamer =
            rename::MinifyRenamer::init(&tree.nested_scope_slot_counts, reserved_names);

        let mut top_level_symbols = rename::StableSymbolCountArray::new();

        let uses_exports_ref = tree.uses_exports_ref;
        let uses_module_ref = tree.uses_module_ref;
        let exports_ref = tree.exports_ref;
        let module_ref = tree.module_ref;
        let parts = &tree.parts;

        if uses_exports_ref {
            minify_renamer.accumulate_symbol_use_count(
                &symbols,
                &mut top_level_symbols,
                exports_ref,
                1,
                &stable_source_indices,
            );
        }
        if uses_module_ref {
            minify_renamer.accumulate_symbol_use_count(
                &symbols,
                &mut top_level_symbols,
                module_ref,
                1,
                &stable_source_indices,
            );
        }

        for part in parts.iter() {
            minify_renamer.accumulate_symbol_use_counts(
                &symbols,
                &mut top_level_symbols,
                &part.symbol_uses,
                &stable_source_indices,
            );
            for declared_ref in part.declared_symbols.refs() {
                minify_renamer.accumulate_symbol_use_count(
                    &symbols,
                    &mut top_level_symbols,
                    *declared_ref,
                    1,
                    &stable_source_indices,
                );
            }
        }

        top_level_symbols.sort_by_number(rename::StableSymbolCount::order);

        minify_renamer.allocate_top_level_symbol_slots(&symbols, &top_level_symbols);
        if opts.keep_names {
            minify_renamer.keep_names(&symbols, &mut core::iter::once(module_scope));
        }
        // `None` if the JS parser did not build `tree`: an empty file, a data loader.
        let char_freq = tree.char_freq.as_deref().copied().unwrap_or_default();
        minify_renamer.assign_names_by_frequency(&char_freq.compile());

        minify_renamer.as_renamer(&symbols)
    } else {
        rename::Renamer::no_op(&symbols, source)
    };

    // Pre-size the output buffer ~proportional to the source. Transpiled output
    // is almost always within a small factor of the input, so reserving up front
    // keeps the per-token appends below from repeatedly growing+memmoving the
    // backing `Vec`. Cheap no-op on a reused (already-grown) writer.
    writer.reserve(source.contents().len() as u64);

    let mut opts = opts;
    opts.has_deferred_requires = tree.has_deferred_requires;
    opts.trivia = tree.trivia;
    if opts.full_source_map {
        opts.input_source_map = opts.source_map_handler.and_then(|it| it.input_source_map());
    }
    let source_map_builder = get_source_map_builder(
        is_bun_platform,
        GenerateSourceMap::lazy_if(generate_source_map),
        &mut opts,
        source,
        tree.approximate_newline_count,
    );
    let mut printer = Printer {
        dialect: if is_bun_platform {
            Dialect::BunJs
        } else {
            Dialect::Js
        },
        generate_source_map,
        was_lazy_export: tree.has_lazy_export,
        module_info: if is_bun_platform {
            opts.module_info.take()
        } else {
            None
        },
        ..Printer::init(
            writer,
            bump,
            tree.import_records.as_slice(),
            opts,
            renamer,
            source_map_builder,
        )
    };

    // The directive prologue comes ahead of every statement the printer adds.
    for stmt in tree.directives.slice() {
        printer.print_stmt(*stmt);
        printer.print_semicolon_if_needed();
    }

    if !printer.options.bundling
        && tree.uses_require_ref
        && tree.exports_kind == js_ast::ExportsKind::Esm
        && printer.options.target == bun_ast::Target::Bun
    {
        // Hoist the `var {require}=import.meta;` declaration. Previously,
        // `import.meta.require` was inlined into transpiled files, which
        // meant calling `func.toString()` on a function with `require`
        // would observe `import.meta.require` inside of the source code.
        // https://github.com/oven-sh/bun/issues/15738#issuecomment-2574283514
        //
        // This is never a symbol collision because `uses_require_ref` means
        // `require` must be an unbound variable.
        printer.print(b"var {require}=import.meta;");

        if let Some(mi) = printer.module_info.as_deref_mut() {
            mi.flags.contains_import_meta = true;
        }
    }

    if printer.keeps_names() {
        printer.print_top_level_function_names(tree);
    }

    for part in tree.parts.iter() {
        for stmt in slice_of(part.stmts).iter() {
            printer.print_stmt(*stmt);
            printer.print_semicolon_if_needed();
        }
    }
    printer.check_stack_overflow()?;

    if let Some(module_info) = &mut printer.module_info {
        module_info.finalize();
    }

    if let Some(coverage) = &mut printer.options.coverage {
        coverage.move_to_tokens(printer.writer.slice());
    }

    if generate_source_map {
        if let Some(handler) = &printer.options.source_map_handler {
            // WriterTrait exposes the written buffer via `slice()`.
            let chunk = printer
                .source_map_builder
                .generate_chunk(printer.writer.slice());
            handler.on_source_map_chunk(
                chunk,
                source,
                &mut printer.writer.ctx.buffer,
                printer.module_info.as_deref(),
                printer.options.coverage.as_deref(),
            )?;
        }
    }

    printer.writer.done();

    Ok(printer.writer.slice().len())
}

pub fn print_json<W: WriterTrait>(
    _writer: W,
    expr: js_ast::Expr,
    source: &bun_ast::Source,
    opts: PrintJsonOptions<'_>,
) -> crate::Result<usize> {
    let writer = _writer;
    // The printer only needs default-empty `import_records` and `symbols` for
    // the no-op renamer; construct them directly without an `Ast`.
    let bump = bun_alloc::Arena::new();
    let symbols = js_ast::symbol::Map::init_list(vec![Vec::new()]);

    let full_opts = Options {
        indent: opts.indent,
        mangled_props: opts.mangled_props,
        minify_whitespace: opts.minify_whitespace,
        ..Default::default()
    };
    let mut printer = Printer::init(
        writer,
        &bump,
        &[], // ast.import_records.slice()
        full_opts,
        rename::Renamer::no_op(&symbols, source),
        SourceMap::chunk::Builder::default(), // undefined
    );
    printer.dialect = Dialect::Json;
    printer.binary_expression_stack = Vec::new();

    printer.print_expr(expr, js_ast::op::Level::Lowest, ExprFlagSet::empty());
    printer.check_stack_overflow()?;
    printer.writer.done();

    Ok(printer.writer.slice().len())
}

/// What printing a file's statements into a chunk reads from the file's AST.
pub struct BundledAstView<'a> {
    pub approximate_newline_count: usize,
    pub has_lazy_export: bool,
    pub has_top_level_await: bool,
    pub exports_kind: js_ast::ExportsKind,
    pub named_exports: &'a js_ast::NamedExports,
    pub export_star_import_records: &'a [u32],
}

/// Without a source map.
pub fn print<'a>(
    bump: &'a bun_alloc::Arena,
    target: bun_ast::Target,
    ast: &BundledAstView,
    source: &'a bun_ast::Source<'a>,
    opts: Options<'a>,
    import_records: &'a [ImportRecord<'a>],
    parts: &[js_ast::Part],
    renamer: rename::Renamer<'a>,
) -> PrintResult {
    let _trace = bun_core::perf::trace("JSPrinter.print");

    // Pre-size the output buffer ~proportional to the source so the per-token
    // appends below don't repeatedly grow+memmove the backing `Vec`.
    let buffer_writer = BufferWriter::with_capacity(source.contents().len());
    let mut buffer_printer = BufferPrinter::init(buffer_writer);

    print_with_writer(
        &mut buffer_printer,
        bump,
        target,
        ast,
        source,
        opts,
        import_records,
        parts,
        renamer,
        false,
    )
}

pub fn print_with_writer<'a, W: WriterTrait>(
    mut writer: W,
    bump: &'a bun_alloc::Arena,
    target: bun_ast::Target,
    ast: &BundledAstView,
    source: &'a bun_ast::Source<'a>,
    opts: Options<'a>,
    import_records: &'a [ImportRecord<'a>],
    parts: &[js_ast::Part],
    renamer: rename::Renamer<'a>,
    generate_source_maps: bool,
) -> PrintResult {
    bun_crash_handler::scoped_action!(bun_crash_handler::Action::Print(source.path.text));

    // See `print_ast`: pre-size the output buffer to avoid grow+memmove churn.
    writer.reserve(source.contents().len() as u64);

    let is_bun_platform = target.is_bun();
    let module_type = opts.module_type;
    let mut opts = opts;
    let source_map_builder = get_source_map_builder(
        is_bun_platform,
        GenerateSourceMap::eager_if(generate_source_maps),
        &mut opts,
        source,
        ast.approximate_newline_count,
    );
    let mut printer = Printer {
        dialect: if is_bun_platform {
            Dialect::BunJs
        } else {
            Dialect::Js
        },
        generate_source_map: generate_source_maps,
        was_lazy_export: ast.has_lazy_export,
        module_info: if is_bun_platform {
            opts.module_info.take()
        } else {
            None
        },
        ..Printer::init(
            writer,
            bump,
            import_records,
            opts,
            renamer,
            source_map_builder,
        )
    };

    // `Index::is_runtime` ⇔ `index.value == 0`.
    if module_type == bundle_opts::Format::InternalBakeDev && source.index.0 != 0 {
        printer.print_dev_server_module(source, ast, &parts[0]);
    } else {
        // The IIFE wrapper is done in `postProcessJSChunk`, so we just manually
        // trigger an indent.
        if module_type == bundle_opts::Format::Iife {
            printer.indent();
        }

        for part in parts {
            for stmt in slice_of(part.stmts) {
                if printer.can_omit_statement(stmt) {
                    continue;
                }
                printer.print_stmt(*stmt);
                printer.print_semicolon_if_needed();
            }
        }
    }

    // What comes next is printed in parallel, as if it started a line.
    if printer.options.line_limit.bytes > 0 {
        printer.print_newline_past(1);
    }

    if let Err(err) = printer.check_stack_overflow() {
        return PrintResult::Err(err);
    }
    if let Some(loc) = printer.assignment_to_macro_result {
        return PrintResult::Err(crate::Error::AssignmentToMacroResult(loc));
    }

    printer.writer.done();

    // `slice()` exposes the written buffer.
    let written = printer.writer.slice();
    let source_map: Option<SourceMap::Chunk> = if generate_source_maps {
        'brk: {
            if written.is_empty() || printer.source_map_builder.source_map.should_ignore() {
                // Drop handles cleanup
                break 'brk None;
            }
            let chunk = printer.source_map_builder.generate_chunk(written);
            debug_assert!(!chunk.should_ignore);
            break 'brk Some(chunk);
        }
    } else {
        None
    };

    let code_len = written.len();
    if printer.keeps_names() && module_type != bundle_opts::Format::InternalBakeDev {
        printer.print_function_names_of_parts(parts);
    }
    let mut code = printer.writer.take_buffer().take_slice();

    PrintResult::Result(PrintResultSuccess {
        function_names: code.split_off(code_len).into(),
        code: code.into(),
        source_map,
    })
}

/// Serializes ModuleInfo (its own string table, then its body) to an owned
/// byte slice. Returns `None` on failure.
pub fn serialize_module_info(
    module_info: Option<&mut analyze_transpiled_module::ModuleInfo>,
) -> Option<Box<[u8]>> {
    let mi = module_info?;
    if !mi.finalized {
        mi.finalize();
    }
    let deserialized = mi.as_deserialized();
    let mut buf: Vec<u8> = Vec::new();
    if deserialized.serialize(&mut buf).is_err() {
        return None;
    }
    Some(buf.into_boxed_slice())
}

/// Serializes only ModuleInfo's body, with its strings referenced through
/// `table_ids` (from `ModuleInfoSlotTableBuilder::intern_all`) into a table of
/// `table_count` strings that is stored once for many modules.
pub fn serialize_module_info_body(
    mi: &analyze_transpiled_module::ModuleInfo,
    table_count: u32,
    table_ids: &[u32],
) -> Box<[u8]> {
    debug_assert!(mi.finalized);
    let mut buf: Vec<u8> = Vec::new();
    mi.as_deserialized()
        .serialize_body(&mut buf, table_count, |id| table_ids[id as usize])
        .expect("Vec<u8> write");
    buf.into_boxed_slice()
}
