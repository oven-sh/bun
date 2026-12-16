// `#[thread_local]` for the per-node-allocation hot-path TLS
// (`NODE_ARENA`, `DATA_STORE_OVERRIDE`, `Expr/Stmt::data::Store::INSTANCE`): bare
// `__thread` slot, vs the `thread_local!`
// macro's `LocalKey` wrapper. No destructor, const init.
#![feature(thread_local)]
#![feature(hint_prefetch)]
//! A [`Source`] borrows for `'a`. A diagnostic owns its bytes, so a [`Log`] may outlive the `Source`.

use core::cell::Cell;
use core::fmt;
use std::borrow::Cow;

// `bun_alloc::AllocError` removed — the `add_*` / `clone` family is now
// infallible (`Vec::push` / `io::Write` on `Vec<u8>` cannot fail in Rust).
use bun_core::Output;
use bun_ptr::{CellExt as _, VecCellExt as _};

// Discriminants are wire-stable for serialization.
#[repr(u8)]
#[derive(
    Clone,
    Copy,
    PartialEq,
    Eq,
    Hash,
    Debug,
    Default,
    enum_map::Enum,
    strum::IntoStaticStr,
    strum::FromRepr,
)]
pub enum ImportKind {
    /// An entry point provided to `bun run` or `bun`
    #[strum(serialize = "entry_point_run")]
    EntryPointRun = 0,
    /// An entry point provided to `bun build` or `Bun.build`
    #[strum(serialize = "entry_point_build")]
    EntryPointBuild = 1,
    /// An ES6 import or re-export statement
    #[default]
    #[strum(serialize = "stmt")]
    Stmt = 2,
    /// A call to "require()"
    #[strum(serialize = "require")]
    Require = 3,
    /// An "import()" expression with a string argument
    #[strum(serialize = "dynamic")]
    Dynamic = 4,
    /// A call to "require.resolve()"
    #[strum(serialize = "require_resolve")]
    RequireResolve = 5,
    /// A CSS "@import" rule
    #[strum(serialize = "at")]
    At = 6,
    /// A CSS "@import" rule with import conditions
    #[strum(serialize = "at_conditional")]
    AtConditional = 7,
    /// A CSS "url(...)" token
    #[strum(serialize = "url")]
    Url = 8,
    /// A CSS "composes" property
    #[strum(serialize = "composes")]
    Composes = 9,
    #[strum(serialize = "html_manifest")]
    HtmlManifest = 10,
    #[strum(serialize = "internal")]
    Internal = 11,
}

// E0015: EnumMap indexing isn't const; the lookup table is folded into match
// arms inside label()/error_label() below — zero runtime init (PORTING.md §Concurrency: prefer no-lock over OnceLock
// when the data is pure const).
//
// If these are changed, make sure to update
// - src/js/builtins/codegen/replacements.ts
// - packages/bun-types/bun.d.ts

impl ImportKind {
    /// With code splitting, whether an edge of this kind puts its target in a
    /// chunk of its own that is loaded when the expression runs, rather than
    /// in the importer's static closure. `require()` qualifies only when the
    /// output runs in Bun, which loads the chunk synchronously through
    /// `import.meta.require`.
    #[inline]
    pub fn can_be_lazy_chunk(self, target_is_bun: bool) -> bool {
        match self {
            ImportKind::Dynamic => true,
            ImportKind::Require => target_is_bun,
            _ => false,
        }
    }

    #[inline]
    pub fn label(self) -> &'static [u8] {
        match self {
            ImportKind::EntryPointRun => b"entry-point-run",
            ImportKind::EntryPointBuild => b"entry-point-build",
            ImportKind::Stmt => b"import-statement",
            ImportKind::Require => b"require-call",
            ImportKind::Dynamic => b"dynamic-import",
            ImportKind::RequireResolve => b"require-resolve",
            ImportKind::At => b"import-rule",
            ImportKind::AtConditional => b"",
            ImportKind::Url => b"url-token",
            ImportKind::Composes => b"composes",
            ImportKind::Internal => b"internal",
            ImportKind::HtmlManifest => b"html_manifest",
        }
    }

    #[inline]
    pub fn error_label(self) -> &'static [u8] {
        match self {
            ImportKind::EntryPointRun => b"entry point (run)",
            ImportKind::EntryPointBuild => b"entry point (build)",
            ImportKind::Stmt => b"import",
            ImportKind::Require => b"require()",
            ImportKind::Dynamic => b"import()",
            ImportKind::RequireResolve => b"require.resolve()",
            ImportKind::At => b"@import",
            ImportKind::AtConditional => b"",
            ImportKind::Url => b"url()",
            ImportKind::Internal => b"<bun internal>",
            ImportKind::Composes => b"composes",
            ImportKind::HtmlManifest => b"HTML import",
        }
    }

    #[inline]
    pub fn is_common_js(self) -> bool {
        matches!(self, Self::Require | Self::RequireResolve)
    }

    #[inline]
    pub fn is_entry_point(self) -> bool {
        matches!(self, Self::EntryPointRun | Self::EntryPointBuild)
    }

    pub fn is_from_css(self) -> bool {
        self == Self::AtConditional
            || self == Self::At
            || self == Self::Url
            || self == Self::Composes
    }
}

// ───────────────────────────────────────────────────────────────────────────
// Ref / Symbol
// ───────────────────────────────────────────────────────────────────────────

/// Tag bits of `Ref`.
#[repr(u8)]
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, strum::IntoStaticStr)]
#[strum(serialize_all = "snake_case")]
pub enum RefTag {
    Invalid = 0,
    AllocatedName = 1,
    SourceContentsSlice = 2,
    Symbol = 3,
}

/// Packed-u64 symbol reference: `{inner_index: u28, user: u3, tag: u2, source_index: u31}`.
///
/// LSB-first packing for the `tag`/`source_index` fields, with 3 bits stolen
/// from `inner_index` (31 → 28 bits, max 268M symbols/file —
/// three.js peaks at ~50K) so that `E::Identifier` / `E::ImportIdentifier` /
/// `E::CommonJSExportIdentifier` can pack their boolean side-flags inline,
/// shrinking `expr::Data` from 24→16 bytes and `Expr` from 32→24. The
/// rarely-set flags (`with`-stmt guard, known-pure-global hints) ride in
/// otherwise-dead bits instead of forcing 8 bytes of struct padding on every
/// identifier node.
///
/// User bits are *not* part of the ref's identity: `eq`/`hash`/`eql`/`as_u64`
/// all mask them off, so `id.ref_` (which may carry flags) compares/hashes
/// identically to the symbol-table key it indexes. `pack()` always writes 0
/// into the user-bit lane, so for every `Ref` constructed via `new`
/// the masking is a no-op and hashing is bit-identical to the pre-shrink
/// layout — preserving output sha-identity.
///
/// `packed(4)` lowers the alignment to 4 without changing the single-scalar
/// representation, so `Ref` is still passed/returned in one register and
/// `self.0` is still one `mov`. The align-4 part is what lets the inline
/// identifier payloads — and therefore `expr::Data` and `Expr` — pack into 16
/// bytes. All accessors take `self` by value (`Copy`), so the packed-field
/// reference restriction never applies.
#[repr(C, packed(4))]
#[derive(Clone, Copy)]
pub struct Ref(u64);

const _: () = assert!(core::mem::size_of::<Ref>() == 8);
const _: () = assert!(core::mem::align_of::<Ref>() == 4);

/// We mask to 31 bits for `source_index`, 28 for `inner_index`.
pub type RefInt = u32;

impl Ref {
    const INNER_MASK: u64 = (1u64 << 31) - 1;
    /// `inner_index` width — 28 bits, leaving 3 user bits.
    /// `debug_assert!` in `pack()` catches any source large enough to overflow
    /// (would require >268M symbols or a >268MB source-contents-slice offset).
    const INNER_BITS: u64 = (1u64 << 28) - 1;
    /// Bits 28..31 — opaque per-node flags (E::Identifier side-effect hints,
    /// E::CommonJSExportIdentifier
    /// `base`). Never set by `pack()`; only via `set_user_bit`. Masked out of
    /// identity (`eq`/`hash`/`as_u64`).
    const USER_BITS_MASK: u64 = 0b111 << 28;
    const SRC_SHIFT: u32 = 33;

    /// Represents a null state without using an extra bit.
    pub const NONE: Ref = Ref(0); // tag=Invalid, inner=0, src=0

    /// Raw 64-bit representation **including** user bits, which [`Self::as_u64`] masks.
    #[inline]
    pub const fn to_raw_bits(self) -> u64 {
        self.0
    }

    #[inline]
    pub const fn new(inner_index: RefInt, source_index: RefInt, tag: RefTag) -> Ref {
        Self::pack(inner_index, tag, source_index)
    }

    #[inline]
    const fn pack(inner: u32, tag: RefTag, src: u32) -> Ref {
        debug_assert!(
            (inner as u64) <= Self::INNER_BITS,
            "Ref.inner_index overflows 28 bits — file has >268M symbols or >268MB source slice",
        );
        Ref((inner as u64 & Self::INNER_BITS)
            | ((tag as u64) << 31)
            | ((src as u64 & Self::INNER_MASK) << Self::SRC_SHIFT))
    }

    #[inline]
    pub const fn inner_index(self) -> u32 {
        (self.0 & Self::INNER_BITS) as u32
    }
    #[inline]
    pub const fn source_index(self) -> u32 {
        (self.0 >> Self::SRC_SHIFT) as u32 & Self::INNER_MASK as u32
    }
    #[inline]
    pub const fn tag(self) -> RefTag {
        match (self.0 >> 31) as u8 & 0b11 {
            0 => RefTag::Invalid,
            1 => RefTag::AllocatedName,
            2 => RefTag::SourceContentsSlice,
            _ => RefTag::Symbol,
        }
    }

    #[inline]
    pub const fn is_empty(self) -> bool {
        // Mask user bits so a flagged `Ref::NONE` (e.g. the define-template
        // `E::Identifier::init(Ref::NONE).with_can_be_removed_if_unused(true)`)
        // still reports null — keeps `is_empty`/`is_null` consistent with
        // `eq`/`hash`/`eql`/`as_u64`, which all ignore the user-bit lane.
        (self.0 & !Self::USER_BITS_MASK) == 0
    }
    #[inline]
    pub const fn is_valid(self) -> bool {
        !matches!(self.tag(), RefTag::Invalid)
    }
    #[inline]
    pub const fn is_symbol(self) -> bool {
        matches!(self.tag(), RefTag::Symbol)
    }
    #[inline]
    pub const fn is_source_contents_slice(self) -> bool {
        matches!(self.tag(), RefTag::SourceContentsSlice)
    }
    #[inline]
    pub(crate) fn is_source_index_null(i: u32) -> bool {
        i == Self::INNER_MASK as u32 // maxInt(u31)
    }

    /// Identity bits (user/flag lane masked off). For all refs constructed via
    /// `new`/`pack` this equals the raw `self.0` (user bits are 0 there),
    /// so wyhash output is unchanged vs the pre-shrink layout.
    #[inline]
    pub(crate) const fn as_u64(self) -> u64 {
        self.0 & !Self::USER_BITS_MASK
    }

    // ── User bits (E::Identifier-family side flags) ──────────────────────
    // Three spare bits at 28..31, freed by narrowing `inner_index` to u28.
    // These ride along on the inline `pub ref_: Ref` field of identifier
    // expression nodes so the node fits in 8 bytes (the niche-free size of
    // every other inline `expr::Data` payload). They are masked out of
    // identity (eq/hash/as_u64/inner_index) so `id.ref_` remains a valid
    // symbol-map key regardless of flag state.
    #[inline]
    pub(crate) const fn user_bit(self, n: u32) -> bool {
        debug_assert!(n < 3);
        (self.0 >> (28 + n)) & 1 != 0
    }
    #[inline]
    pub(crate) fn set_user_bit(&mut self, n: u32, v: bool) {
        debug_assert!(n < 3);
        let bit = 1u64 << (28 + n);
        self.0 = (self.0 & !bit) | ((v as u64) << (28 + n));
    }
    #[inline]
    pub(crate) const fn with_user_bit(mut self, n: u32, v: bool) -> Ref {
        debug_assert!(n < 3);
        let bit = 1u64 << (28 + n);
        self.0 = (self.0 & !bit) | ((v as u64) << (28 + n));
        self
    }
    /// Identity bits only (user/flag lane zeroed). Use when handing a
    /// flag-carrying `E::Identifier.ref_` to a context that stores its own
    /// flags in the same lane (e.g. `E::CommonJSExportIdentifier`), so stale
    /// `can_be_removed_if_unused`/`call_can_be_unwrapped_if_unused` bits don't
    /// leak across node kinds.
    #[inline]
    pub(crate) const fn without_user_bits(self) -> Ref {
        Ref(self.0 & !Self::USER_BITS_MASK)
    }
    #[inline]
    pub const fn eql(self, other: Ref) -> bool {
        // User-bit lane is not part of identity — see type-level doc.
        self.as_u64() == other.as_u64()
    }
    /// `Ref::NONE` → `None`, otherwise `Some(self)`. For sites that previously
    /// stored `Option<Ref>` and want option combinators on the sentinel form.
    #[inline]
    pub fn to_nullable(self) -> Option<Ref> {
        if self.is_empty() { None } else { Some(self) }
    }
}

impl Default for Ref {
    fn default() -> Self {
        Ref::NONE
    }
}

// Identity excludes the user-bit lane (bits 28..31). For every Ref produced by
// `pack()` those bits are 0, so this is bit-identical to `#[derive(...)]` on
// the raw u64 — the mask only matters for `E::Identifier.ref_` & friends where
// flag bits may be set, and there it ensures `HashMap<Ref, _>` lookups via
// `id.ref_` resolve to the same bucket as the flag-free symbol-table key.
impl PartialEq for Ref {
    #[inline]
    fn eq(&self, other: &Self) -> bool {
        self.eql(*other)
    }
}
impl Eq for Ref {}
impl core::hash::Hash for Ref {
    #[inline]
    fn hash<H: core::hash::Hasher>(&self, state: &mut H) {
        self.as_u64().hash(state)
    }
}

impl fmt::Display for Ref {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(
            f,
            "Ref[inner={}, src={}, .{}]",
            self.inner_index(),
            self.source_index(),
            <&'static str>::from(self.tag()),
        )
    }
}

/// Nodes of one size lie in source order, so a pass soon reads what comes after `node`.
/// A large file is out of the cache by then, and has too many such runs for the hardware to follow.
#[inline(always)]
pub fn prefetch_after<T>(node: *const T) {
    use core::hint::{Locality, prefetch_read};
    for line in 0..size_of::<T>().div_ceil(64) {
        prefetch_read(node.wrapping_byte_add(512 + 64 * line), Locality::L1);
    }
}

impl fmt::Debug for Ref {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        fmt::Display::fmt(self, f)
    }
}

/// Owned/borrowed → `Cow<'static, [u8]>` for `Data.text`. Superset of the old
/// `impl Into<Cow<'static, [u8]>>` bound on [`range_data`] that additionally
/// admits `&'static str` (so `concat!()` literals work) and `&[u8; N]`.
pub trait IntoText {
    fn into_text(self) -> Cow<'static, [u8]>;
}
impl IntoText for Cow<'static, [u8]> {
    #[inline]
    fn into_text(self) -> Cow<'static, [u8]> {
        self
    }
}
impl IntoText for &'static [u8] {
    #[inline]
    fn into_text(self) -> Cow<'static, [u8]> {
        Cow::Borrowed(self)
    }
}
impl<const N: usize> IntoText for &'static [u8; N] {
    #[inline]
    fn into_text(self) -> Cow<'static, [u8]> {
        Cow::Borrowed(self)
    }
}
impl IntoText for &'static str {
    #[inline]
    fn into_text(self) -> Cow<'static, [u8]> {
        Cow::Borrowed(self.as_bytes())
    }
}
impl IntoText for Vec<u8> {
    #[inline]
    fn into_text(self) -> Cow<'static, [u8]> {
        Cow::Owned(self)
    }
}
impl IntoText for String {
    #[inline]
    fn into_text(self) -> Cow<'static, [u8]> {
        Cow::Owned(self.into_bytes())
    }
}
impl IntoText for Box<[u8]> {
    #[inline]
    fn into_text(self) -> Cow<'static, [u8]> {
        Cow::Owned(self.into_vec())
    }
}

// ───────────────────────────────────────────────────────────────────────────
// Kind
// ───────────────────────────────────────────────────────────────────────────

#[repr(u8)]
#[derive(Copy, Clone, PartialEq, Eq, Debug, strum::IntoStaticStr)]
pub enum Kind {
    Err = 0,
    Warn = 1,
    Note = 2,
    Debug = 3,
    Verbose = 4,
}

impl Kind {
    #[inline]
    pub fn should_print(self, other: Level) -> bool {
        match other {
            Level::Err => matches!(self, Kind::Err | Kind::Note),
            Level::Warn => matches!(self, Kind::Err | Kind::Warn | Kind::Note),
            Level::Info | Level::Debug => self != Kind::Verbose,
            Level::Verbose => true,
        }
    }

    #[inline]
    pub fn string(self) -> &'static [u8] {
        match self {
            Kind::Err => b"error",
            Kind::Warn => b"warn",
            Kind::Note => b"note",
            Kind::Debug => b"debug",
            Kind::Verbose => b"verbose",
        }
    }

    pub fn label(self) -> Label {
        use bun_core::output::ansi::{BLUE, BOLD, DIM, RED, YELLOW};
        let (color, text_color) = match self {
            Kind::Err => (RED, BOLD),
            Kind::Warn => (YELLOW, BOLD),
            Kind::Note => (BLUE, BLUE),
            Kind::Debug | Kind::Verbose => (DIM, const_format::concatcp!(DIM, BOLD)),
        };
        Label {
            word: self.string(),
            color,
            text_color,
        }
    }
}

/// The word in front of the text of a message, and the colors of the two.
#[derive(Copy, Clone)]
pub struct Label {
    pub word: &'static [u8],
    pub color: &'static str,
    pub text_color: &'static str,
}

// ───────────────────────────────────────────────────────────────────────────
// Loc
// ───────────────────────────────────────────────────────────────────────────

#[derive(Copy, Clone, PartialEq, Eq, Debug, Hash)]
#[repr(transparent)]
pub struct Loc {
    pub start: i32,
}

impl Default for Loc {
    fn default() -> Self {
        Loc { start: -1 }
    }
}

impl Loc {
    pub const EMPTY: Loc = Loc { start: -1 };

    #[inline]
    pub fn to_nullable(self) -> Option<Loc> {
        if self.start == -1 { None } else { Some(self) }
    }

    #[inline]
    pub fn to_usize(self) -> usize {
        self.i()
    }

    #[inline]
    pub fn i(self) -> usize {
        usize::try_from(self.start.max(0)).expect("int cast")
    }

    #[inline]
    pub fn eql(self, other: Loc) -> bool {
        self.start == other.start
    }

    #[inline]
    pub fn is_empty(self) -> bool {
        self.eql(Self::EMPTY)
    }
}

// ───────────────────────────────────────────────────────────────────────────
// Location
// ───────────────────────────────────────────────────────────────────────────

/// Owns its bytes: a diagnostic outlives the [`Source`] it describes.
#[derive(Clone)]
pub struct Location {
    pub file: Box<[u8]>,
    pub namespace: Box<[u8]>,
    /// Text on the line, avoiding the need to refetch the source code. It may be prefixed by the
    /// preceding lines, which are printed too.
    pub line_text: Option<Box<[u8]>>,
    /// Number of bytes this location should highlight.
    /// 0 to just point at a single character
    pub length: usize,
    // TODO: document or remove
    pub offset: usize,

    /// 1-based line number.
    /// Line <= 0 means there is no line and column information.
    // TODO: move to `bun.Ordinal`
    pub line: i32,
    // TODO: figure out how this is interpreted, convert to `bun.Ordinal`
    // 1-based, in UTF-16 code units, when `init_or_null` computes it from a `Source`.
    pub column: i32,
}

impl Default for Location {
    fn default() -> Self {
        Location {
            file: Box::default(),
            namespace: Box::from(b"file".as_slice()),
            line_text: None,
            length: 0,
            offset: 0,
            line: 0,
            column: 0,
        }
    }
}

impl Location {
    /// Writes `at file:line:column` on its own line, under a message of `kind`. Writes nothing if there's no file.
    pub fn write_place<const ENABLE_ANSI_COLORS: bool>(
        &self,
        to: &mut dyn fmt::Write,
        kind: Kind,
    ) -> fmt::Result {
        self.write_place_to(to, ENABLE_ANSI_COLORS, kind)
    }

    /// Not generic: every kind of writer would have a copy of its own.
    fn write_place_to(
        &self,
        to: &mut dyn fmt::Write,
        enable_ansi_colors: bool,
        kind: Kind,
    ) -> fmt::Result {
        if self.file.is_empty() {
            return Ok(());
        }
        to.write_str("\n")?;
        write_n_bytes(to, b' ', (kind.string().len() + ": ".len()) - "at ".len())?;
        bun_core::write_pretty!(
            to,
            enable_ansi_colors,
            "<d>at <r><cyan>{}<r>",
            bun_core::fmt::EscapeControlChars(bstr::BStr::new(&self.file))
        )?;
        if self.line > 0 && self.column > -1 {
            bun_core::write_pretty!(
                to,
                enable_ansi_colors,
                "<d>:<r><yellow>{}<r><d>:<r><yellow>{}<r>",
                self.line,
                self.column,
            )?;
        } else if self.line > -1 {
            bun_core::write_pretty!(to, enable_ansi_colors, "<d>:<r><yellow>{}<r>", self.line)?;
        }
        Ok(())
    }

    pub fn init_or_null(_source: Option<&Source>, r: Range) -> Option<Location> {
        Self::init_or_null_impl(_source, r, None)
    }

    /// `init_or_null`, but computing the line/column through a
    /// [`LineColumnTracker`] so repeated diagnostics against the same source
    /// don't rescan it from the start for every message.
    fn init_or_null_tracked(
        _source: Option<&Source>,
        r: Range,
        tracker: &mut LineColumnTracker,
    ) -> Option<Location> {
        Self::init_or_null_impl(_source, r, Some(tracker))
    }

    fn init_or_null_impl(
        _source: Option<&Source>,
        r: Range,
        tracker: Option<&mut LineColumnTracker>,
    ) -> Option<Location> {
        if let Some(source) = _source {
            let file = Box::from(source.path.text);
            let namespace = Box::from(source.path.namespace);
            if r.is_empty() {
                return Some(Location {
                    file,
                    namespace,
                    line: -1,
                    column: -1,
                    length: 0,
                    line_text: Some(Box::default()),
                    offset: 0,
                });
            }
            let offset = error_stop_offset(&source.contents, r.loc);
            let data = match tracker {
                Some(tracker) => tracker.error_position(source, offset),
                None => source.init_error_position(offset),
            };
            let mut full_line = &source.contents[data.line_start..data.line_end];
            // Window a long line to ~120 bytes around the error. Bounds are
            // BYTE offsets; the gate keeps the original shape (no left trim for
            // an error in the last 80 bytes) so `write_format`'s caret aligns.
            let offset_in_line = offset.saturating_sub(data.line_start).min(full_line.len());
            if full_line.len() > 80 + offset_in_line {
                let mut lo = offset_in_line.saturating_sub(40);
                let mut hi = (offset_in_line + 80).min(full_line.len());
                while lo > 0 && !bun_core::strings::is_utf8_char_boundary(full_line[lo]) {
                    lo -= 1;
                }
                while hi < full_line.len()
                    && !bun_core::strings::is_utf8_char_boundary(full_line[hi])
                {
                    hi += 1;
                }
                full_line = &full_line[lo..hi];
            }

            debug_assert!(data.column_count >= 1);
            return Some(Location {
                file,
                namespace,
                line: usize2loc(data.line_count).start,
                column: usize2loc(data.column_count).start,
                length: if let Ok(len) = u32::try_from(r.len) {
                    len as usize
                } else {
                    1
                },
                line_text: Some(Box::from(bun_core::trim_left(full_line, b"\n\r"))),
                offset: usize::try_from(r.loc.start.max(0)).expect("int cast"),
            });
        }
        None
    }
}

// ───────────────────────────────────────────────────────────────────────────
// Data
// ───────────────────────────────────────────────────────────────────────────

#[derive(Clone)]
pub struct Data {
    pub text: Cow<'static, [u8]>,
    pub location: Option<Location>,
}

impl Default for Data {
    fn default() -> Self {
        Data {
            text: Cow::Borrowed(b""),
            location: None,
        }
    }
}

impl Data {
    fn write_format_to(
        &self,
        to: &mut dyn fmt::Write,
        enable_ansi_colors: bool,
        kind: Kind,
        redact_sensitive_information: bool,
    ) -> fmt::Result {
        self.write_labeled_to(
            to,
            enable_ansi_colors,
            kind,
            kind.label(),
            redact_sensitive_information,
        )
    }

    /// Laid out like a message of `kind`, under another label.
    pub fn write_labeled<const ENABLE_ANSI_COLORS: bool>(
        &self,
        to: &mut dyn fmt::Write,
        kind: Kind,
        label: Label,
        redact_sensitive_information: bool,
    ) -> fmt::Result {
        self.write_labeled_to(
            to,
            ENABLE_ANSI_COLORS,
            kind,
            label,
            redact_sensitive_information,
        )
    }

    /// Not generic: every kind of writer would have a copy of its own.
    fn write_labeled_to(
        &self,
        to: &mut dyn fmt::Write,
        enable_ansi_colors: bool,
        kind: Kind,
        label: Label,
        redact_sensitive_information: bool,
    ) -> fmt::Result {
        if self.text.is_empty() {
            return Ok(());
        }

        macro_rules! pretty_write {
            ($fmt:literal $(, $arg:expr)* $(,)?) => {
                if enable_ansi_colors {
                    write!(to, bun_core::pretty_fmt!($fmt, true) $(, $arg)*)
                } else {
                    write!(to, bun_core::pretty_fmt!($fmt, false) $(, $arg)*)
                }
            };
        }

        let (message_color, color_name) = (label.text_color, label.color);

        if let Some(location) = &self.location {
            if let Some(line_text_) = location.line_text.as_deref() {
                let line_text_right_trimmed = bun_core::trim_right(line_text_, b" \r\n\t");
                let line_text = bun_core::trim_left(line_text_right_trimmed, b"\n\r");
                // The creator of the location may have included the lines preceding its own line.
                let mut lines_before: Vec<&[u8]> =
                    bun_core::strings::split(line_text, b"\n").collect();
                let line_text = lines_before.pop().unwrap_or_default();
                if location.column > 0 && !line_text.is_empty() {
                    let mut line_offset_for_second_line: usize = width_before(
                        line_text,
                        usize::try_from(location.column - 1).expect("int cast"),
                    );
                    let gutter = bun_core::fmt::digit_count(location.line);
                    for (line, text) in
                        (location.line - lines_before.len() as i32..).zip(lines_before)
                    {
                        pretty_write!("<d>{:>1$} | <r>", line, gutter)?;
                        writeln!(
                            to,
                            "{}",
                            bun_core::fmt::fmt_javascript(
                                &printable(text),
                                bun_core::fmt::HighlighterOptions {
                                    enable_colors: enable_ansi_colors,
                                    redact_sensitive_information,
                                    ..Default::default()
                                },
                            )
                        )?;
                    }

                    if location.line > -1 {
                        let bold = matches!(kind, Kind::Err | Kind::Warn);
                        // bold the line number for error but dim for the attached note
                        if bold {
                            pretty_write!("<b>{} | <r>", location.line)?;
                        } else {
                            pretty_write!("<d>{} | <r>", location.line)?;
                        }

                        line_offset_for_second_line +=
                            bun_core::fmt::digit_count(location.line) + " | ".len();
                    }

                    writeln!(
                        to,
                        "{}",
                        bun_core::fmt::fmt_javascript(
                            &printable(line_text),
                            bun_core::fmt::HighlighterOptions {
                                enable_colors: enable_ansi_colors,
                                redact_sensitive_information,
                                ..Default::default()
                            },
                        )
                    )?;

                    write_n_bytes(to, b' ', line_offset_for_second_line)?;
                    if enable_ansi_colors {
                        to.write_str(message_color)?;
                        to.write_str(color_name)?;
                        // always bold the ^
                        to.write_str(bun_core::output::ansi::BOLD)?;

                        to.write_char('^')?;

                        to.write_str("\x1b[0m\n")?;
                    } else {
                        to.write_str("^\n")?;
                    }
                }
            }
        }

        if enable_ansi_colors {
            to.write_str(color_name)?;
        }

        write!(to, "{}", bstr::BStr::new(label.word))?;

        pretty_write!("<r><d>: <r>")?;

        if enable_ansi_colors {
            to.write_str(message_color)?;
        }

        pretty_write!("{}<r>", bstr::BStr::new(&*self.text))?;

        if let Some(location) = &self.location {
            location.write_place_to(to, enable_ansi_colors, kind)?;
        }

        Ok(())
    }
}

/// Returns a source line as it is shown in a diagnostic: control characters other than tabs are
/// written as escape sequences such as `\x1b`.
fn printable(line: &[u8]) -> Vec<u8> {
    let mut printed = Vec::with_capacity(line.len());
    // NUL bytes are copied through unescaped because a terminal ignores them.
    for (i, part) in bun_core::strings::split(line, b"\0").enumerate() {
        if i > 0 {
            printed.push(0);
        }
        let part = bun_core::fmt::escape_control_chars_multiline(part);
        printed.extend_from_slice(part.to_string().as_bytes());
    }
    printed
}

/// Width in terminal columns of the first `units` UTF-16 code units of `line`, as `printable`
/// renders them. A tab counts as one column.
fn width_before(line: &[u8], units: usize) -> usize {
    use bun_core::strings;
    let before = &line[..strings::wtf8_offset_of_utf16_index(line, units as u32)];
    let past_the_end = units.saturating_sub(strings::wtf8_len_utf16(before) as usize);
    let before = printable(before);
    if strings::is_all_ascii(line) {
        return before.len() + past_the_end;
    }
    // The width of a tab is 0 there.
    let tabs = strings::count_char(&before, b'\t');
    strings::visible::width::exclude_ansi_colors::utf8(&before) + tabs + past_the_end
}

fn write_n_bytes(to: &mut dyn fmt::Write, b: u8, n: usize) -> fmt::Result {
    // `to` can be unbuffered
    to.write_str(&char::from(b).encode_utf8(&mut [0; 4]).repeat(n))
}

// ───────────────────────────────────────────────────────────────────────────
// BabyString
// ───────────────────────────────────────────────────────────────────────────

#[repr(transparent)]
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub struct BabyString(u32);

impl BabyString {
    #[inline]
    pub const fn new(offset: u16, len: u16) -> Self {
        // LSB-first packing: offset = low 16 bits, len = high 16.
        BabyString((offset as u32) | ((len as u32) << 16))
    }

    #[inline]
    pub(crate) const fn offset(self) -> u16 {
        self.0 as u16
    }

    #[inline]
    pub const fn len(self) -> u16 {
        (self.0 >> 16) as u16
    }

    /// Locates `substring` inside `container` (the string later passed to
    /// [`BabyString::slice`]) and records its offset and length.
    pub fn r#in(container: &[u8], substring: &[u8]) -> BabyString {
        // Not found for `import ""`, or for a non-UTF-8 specifier that was formatted lossily.
        let Some(off) = bun_core::strings::index_of(container, substring) else {
            return BabyString::new(0, 0);
        };
        BabyString::new(off as u16, substring.len() as u16) // @truncate
    }

    pub fn slice<'a>(self, container: &'a [u8]) -> &'a [u8] {
        let off = self.offset() as usize;
        &container[off..off + self.len() as usize]
    }
}

// ───────────────────────────────────────────────────────────────────────────
// Msg
// ───────────────────────────────────────────────────────────────────────────

#[derive(Clone)]
pub struct Msg {
    pub kind: Kind,
    pub data: Data,
    pub metadata: Metadata,
    pub notes: Box<[Data]>,
    pub redact_sensitive_information: bool,
}

impl Default for Msg {
    fn default() -> Self {
        Msg {
            kind: Kind::Err,
            data: Data::default(),
            metadata: Metadata::Build,
            notes: Box::default(),
            redact_sensitive_information: false,
        }
    }
}

impl Msg {
    // `to_js`/`from_js` live as extension-trait methods in `bun_logger_jsc`.

    pub fn write_format<const ENABLE_ANSI_COLORS: bool>(
        &self,
        to: &mut impl fmt::Write,
    ) -> fmt::Result {
        // `to` can be stderr without a buffer.
        let mut text = String::new();
        self.write_format_to(&mut text, ENABLE_ANSI_COLORS)?;
        to.write_str(&text)
    }

    fn write_format_to(&self, to: &mut dyn fmt::Write, enable_ansi_colors: bool) -> fmt::Result {
        self.data.write_format_to(
            to,
            enable_ansi_colors,
            self.kind,
            self.redact_sensitive_information,
        )?;

        if !self.notes.is_empty() {
            to.write_str("\n")?;
        }

        for note in self.notes.iter() {
            to.write_str("\n")?;
            note.write_format_to(
                to,
                enable_ansi_colors,
                Kind::Note,
                self.redact_sensitive_information,
            )?;
        }
        Ok(())
    }
}

#[derive(Copy, Clone)]
pub enum Metadata {
    Build,
    Resolve(MetadataResolve),
    /// An error of TypeScript's, by its code: `TS2322`.
    TypeScript {
        code: u32,
        kind: TypeScriptKind,
    },
}

/// How TypeScript reports an error, which decides what suppresses it.
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub enum TypeScriptKind {
    /// `parseErrorAtRange`
    Parse,
    /// `grammarErrorOnNode`
    Grammar,
    /// `Checker.error`
    Checker,
}

#[derive(Copy, Clone)]
pub struct MetadataResolve {
    pub specifier: BabyString,
    pub import_kind: ImportKind,
    pub err: crate::Error,
}

// ───────────────────────────────────────────────────────────────────────────
// Range
// ───────────────────────────────────────────────────────────────────────────

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub struct Range {
    pub loc: Loc,
    pub len: i32,
}

impl Default for Range {
    fn default() -> Self {
        Range {
            loc: Loc::EMPTY,
            len: 0,
        }
    }
}

/// Was `bun_js_parser::lexer::rangeOfIdentifier`.
/// Moved into logger to break logger→js_parser. Includes the full Unicode
/// `isIdentifierStart/Continue` tables (via `bun_core::identifier`) and
/// `\u{...}` escape skipping.
pub(crate) fn range_of_identifier(contents: &[u8], loc: Loc) -> Range {
    if loc.start < 0 || (loc.start as usize) >= contents.len() {
        return Range::NONE;
    }
    let text = &contents[loc.start as usize..];
    let mut r = Range { loc, len: 0 };
    if text.is_empty() {
        return r;
    }
    let end = text.len() as u32;

    let iter = bun_core::strings::CodepointIterator::init(text);
    let mut cursor = bun_core::strings::Cursor::default();
    if !iter.next(&mut cursor) {
        return r;
    }

    // Handle private names
    if cursor.c == '#' as i32 {
        if !iter.next(&mut cursor) {
            r.len = 1;
            return r;
        }
    }

    // Skip over bracketed unicode escapes such as "\u{10000}". The cursor is
    // positioned on a `\`; advance `cursor.i` one past the closing `}` and
    // zero `cursor.width` so the next decode starts exactly there (the manual
    // advance already consumed the backslash's width — leaving `width` set
    // would skip the byte after `}`).
    let skip_bracketed_escape = |cursor: &mut bun_core::strings::Cursor| {
        if cursor.i + 2 < end
            && text[cursor.i as usize + 1] == b'u'
            && text[cursor.i as usize + 2] == b'{'
        {
            cursor.i += 2;
            while cursor.i < end {
                if text[cursor.i as usize] == b'}' {
                    cursor.i += 1;
                    break;
                }
                cursor.i += 1;
            }
            cursor.width = 0;
        }
    };

    if bun_core::identifier::is_identifier_start(cursor.c) || cursor.c == '\\' as i32 {
        // An identifier may *start* with an escape (e.g. `\u{61}bc`); skip it
        // here too, or the loop below reads the `u`/`{` as ordinary codepoints
        // and truncates the range at the `{`.
        if cursor.c == '\\' as i32 {
            skip_bracketed_escape(&mut cursor);
        }
        while iter.next(&mut cursor) {
            if cursor.c == '\\' as i32 {
                skip_bracketed_escape(&mut cursor);
            } else if !lexer_tables::is_identifier_continue(cursor.c) {
                r.len = i32::try_from(cursor.i).expect("int cast");
                return r;
            }
        }

        // EOF inside the identifier: the cursor holds the *start* offset and
        // width of the last codepoint read — include that codepoint.
        r.len = i32::try_from(cursor.i + cursor.width as u32).expect("int cast");
    }

    r
}

impl Range {
    /// Deprecated: use `NONE`
    #[allow(non_upper_case_globals)]
    pub const None: Range = Self::NONE;
    pub const NONE: Range = Range {
        loc: Loc::EMPTY,
        len: 0,
    };

    pub fn is_empty(self) -> bool {
        self.len == 0 && self.loc.start == Loc::EMPTY.start
    }

    pub fn end(self) -> Loc {
        Loc {
            start: self.loc.start + self.len,
        }
    }

    pub fn end_i(self) -> usize {
        // Saturates negatives to 0.
        (self.loc.start + self.len).max(0) as usize
    }
}

// ───────────────────────────────────────────────────────────────────────────
// Log
// ───────────────────────────────────────────────────────────────────────────

pub struct Log {
    pub warnings: Cell<u32>,
    pub errors: Cell<u32>,
    pub msgs: Msgs,
    pub level: Cell<Level>,

    /// Incremental line/column scanner for the messages this log creates, so
    /// a flood of diagnostics against one source doesn't rescan it from byte
    /// 0 for every message; see [`LineColumnTracker`]. Boxed and allocated
    /// lazily by the first located diagnostic: most logs never report
    /// anything, and `Log` is embedded by value in types that are sensitive
    /// to its size.
    pub line_column_tracker: Cell<Option<Box<LineColumnTracker>>>,
}

/// The messages of a [`Log`].
pub struct Msgs(Cell<Vec<Msg>>);

impl Msgs {
    pub fn len(&self) -> usize {
        self.0.len()
    }

    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }

    /// Moves the messages out while `f` runs. Messages added re-entrantly are appended afterwards.
    pub fn with_taken<R>(&self, f: impl FnOnce(&mut Vec<Msg>) -> R) -> R {
        let mut msgs = self.take();
        let result = f(&mut msgs);
        msgs.append(&mut self.take());
        self.0.set(msgs);
        result
    }

    pub fn get_mut(&mut self) -> &mut Vec<Msg> {
        self.0.get_mut()
    }

    pub fn take(&self) -> Vec<Msg> {
        self.0.take()
    }

    pub fn push(&self, msg: Msg) {
        self.0.with_taken(|msgs| msgs.push(msg));
    }

    fn append(&self, mut msgs: Vec<Msg>) {
        if self.is_empty() {
            self.0.set(msgs);
        } else {
            self.0.with_taken(|to| to.append(&mut msgs));
        }
    }

    pub fn truncate(&self, len: usize) {
        if len < self.len() {
            self.0.with_taken(|msgs| msgs.truncate(len));
        }
    }

    pub fn clear(&self) {
        self.truncate(0);
    }
}

/// RAII guard that restores the contents of a [`Log`] on drop.
#[must_use]
pub struct LogScope<'a> {
    log: &'a Log,
    saved: Log,
}

impl LogScope<'_> {
    /// Restores the saved contents and returns the current ones.
    pub fn end(self) -> Log {
        self.log.replace(Log::default())
    }
}

impl Drop for LogScope<'_> {
    fn drop(&mut self) {
        self.log.replace(core::mem::take(&mut self.saved));
    }
}

impl Default for Log {
    fn default() -> Self {
        Log::empty()
    }
}

#[repr(i8)]
#[derive(
    Copy, Clone, PartialEq, Eq, PartialOrd, Ord, Debug, enum_map::Enum, strum::IntoStaticStr,
)]
pub enum Level {
    Verbose, // 0
    Debug,   // 1
    Info,    // 2
    Warn,    // 3
    Err,     // 4
}
// SAFETY: `#[repr(i8)]`, five variants, no payload — 1 byte, no padding.
bun_core::unsafe_impl_atom!(Level);

impl Level {
    pub fn at_least(self, other: Level) -> bool {
        (self as i8) <= (other as i8)
    }

    pub const MAP: __ComptimeStringMap_LEVEL_MAP = __ComptimeStringMap_LEVEL_MAP(());

    // `from_js` lives in `bun_logger_jsc`.
}

bun_core::comptime_string_map! {
    /// Backing map for [`Level::MAP`].
    pub static LEVEL_MAP: Level = {
        b"verbose" => Level::Verbose,
        b"debug" => Level::Debug,
        b"info" => Level::Info,
        b"warn" => Level::Warn,
        b"error" => Level::Err,
    };
}

// PORTING.md §Global mutable state: written by CLI startup, read by every
// `Log::init()` (including from bundler worker threads). `AtomicCell<Level>`
// — Acquire/Release, no `unsafe` at call sites.
pub static DEFAULT_LOG_LEVEL: bun_core::AtomicCell<Level> = bun_core::AtomicCell::new(Level::Warn);

impl Log {
    const fn empty() -> Log {
        Log {
            warnings: Cell::new(0),
            errors: Cell::new(0),
            msgs: Msgs(Cell::new(Vec::new())),
            level: Cell::new(if cfg!(debug_assertions) {
                Level::Info
            } else {
                Level::Warn
            }),
            line_column_tracker: Cell::new(None),
        }
    }

    /// [`range_data`], but with the line/column computed through this log's
    /// [`LineColumnTracker`] so successive diagnostics against the same
    /// source resume the previous scan instead of restarting from byte 0.
    fn tracked_range_data(&self, source: Option<&Source>, r: Range, text: impl IntoText) -> Data {
        let location = if source.is_some() {
            self.line_column_tracker.with_taken(|tracker| {
                Location::init_or_null_tracked(source, r, tracker.get_or_insert_default())
            })
        } else {
            Location::init_or_null(source, r)
        };
        Data {
            text: text.into_text(),
            location,
        }
    }

    #[inline]
    pub fn has_errors(&self) -> bool {
        self.errors.get() > 0
    }

    pub fn reset(&self) {
        self.msgs.clear();
        self.warnings.set(0);
        self.errors.set(0);
        // Drop the per-source scan cache with the messages it was built for;
        // its identity check is pointer-based, so don't let it outlive the
        // logical reuse boundary.
        self.line_column_tracker.set(None);
    }

    pub fn has_any(&self) -> bool {
        (self.warnings.get() + self.errors.get()) > 0
    }

    pub fn init() -> Log {
        Log {
            level: Cell::new(DEFAULT_LOG_LEVEL.load()),
            ..Default::default()
        }
    }

    /// Alias of [`Log::init`].
    #[inline]
    pub fn new() -> Log {
        Log::init()
    }

    #[inline]
    pub fn add_debug_fmt(&self, source: Option<&Source>, l: Loc, args: fmt::Arguments<'_>) {
        if !Kind::Debug.should_print(self.level.get()) {
            return;
        }
        let text = alloc_print(args);
        self.add_formatted_msg(
            Kind::Debug,
            source,
            Range {
                loc: l,
                ..Default::default()
            },
            text,
            Box::default(),
            false,
        )
    }

    // `to_js`/`to_js_aggregate_error`/`to_js_array` live in `bun_logger_jsc`.

    /// Moves the messages and the counts of `self` to the end of `other`.
    pub fn append_to(&self, other: &Log) {
        if !self.msgs.is_empty() {
            other.msgs.append(self.msgs.take());
        }
        let (warnings, errors) = (self.warnings.take(), self.errors.take());
        other.warnings.update(|n| n + warnings);
        other.errors.update(|n| n + errors);
        // See `reset` — the scan cache goes with the messages.
        self.line_column_tracker.set(None);
    }

    /// Borrows `self` for `'static`: it stays in this stack frame, which never returns.
    pub fn with_static(self, f: impl FnOnce(&'static Log) -> !) -> ! {
        struct AbortOnUnwind;
        impl Drop for AbortOnUnwind {
            fn drop(&mut self) {
                std::process::abort()
            }
        }
        let _guard = AbortOnUnwind;
        // SAFETY: `f` diverges, and unwinding aborts before `self` is dropped. `Log` is not `Sync`,
        // so the reference cannot be sent to a thread that outlives this stack.
        f(unsafe { bun_ptr::detach_lifetime_ref(&self) })
    }

    /// Replaces the contents of `self`, level included, until the guard is dropped.
    pub fn set_for_scope(&self, log: Log) -> LogScope<'_> {
        LogScope {
            log: self,
            saved: self.replace(log),
        }
    }

    /// Moves the contents of `other` into `self` while `f` runs, then moves them back.
    pub fn redirect_to<R>(&self, other: &Log, f: impl FnOnce() -> R) -> R {
        if core::ptr::eq(self, other) {
            return f();
        }
        let scope = self.set_for_scope(other.replace(Log {
            level: other.level.clone(),
            ..Default::default()
        }));
        let result = f();
        other.replace(scope.end()).append_to(other);
        result
    }

    /// Like [`Cell::replace`].
    pub fn replace(&self, log: Log) -> Log {
        let tracker = log.line_column_tracker.into_inner();
        Log {
            warnings: self.warnings.replace(log.warnings.get()).into(),
            errors: self.errors.replace(log.errors.get()).into(),
            msgs: Msgs(self.msgs.0.replace(log.msgs.0.into_inner()).into()),
            level: self.level.replace(log.level.get()).into(),
            line_column_tracker: self.line_column_tracker.replace(tracker).into(),
        }
    }

    // TODO: remove `deinit` because it does not de-initialize the log; it clears it
    pub fn clear_and_free(&self) {
        self.msgs.take();
        // self.warnings = 0;
        // self.errors = 0;
        // See `reset` — the scan cache goes with the messages.
        self.line_column_tracker.set(None);
    }
}

// No `impl Drop` is needed (Vec<Msg> drops automatically). The mid-life
// semantic operation is exposed as `clear_and_free` above.

impl Log {
    /// Shared, non-generic tail for the `add*Fmt` family. The public wrappers
    /// are `inline` and only do the per-call-site formatting; the
    /// rest (counter bump, rangeData, cloneLineText, addMsg) lives here so it
    /// isn't re-stamped for every distinct format string. ~165 callers of
    /// `addErrorFmt` alone used to duplicate this body.
    #[cold]
    #[inline(never)]
    fn add_formatted_msg(
        &self,
        kind: Kind,
        source: Option<&Source>,
        r: Range,
        text: Cow<'static, [u8]>,
        notes: Box<[Data]>,
        redact_sensitive_information: bool,
    ) {
        match kind {
            Kind::Err => self.errors.update(|n| n + 1),
            Kind::Warn => self.warnings.update(|n| n + 1),
            _ => {}
        }
        let data = self.tracked_range_data(source, r, text);
        self.add_msg(Msg {
            kind,
            data,
            notes,
            redact_sensitive_information,
            ..Default::default()
        })
    }

    #[cold]
    pub fn add_resolve_error(
        &self,
        source: Option<&Source>,
        r: Range,
        args: fmt::Arguments<'_>,
        specifier_arg: &[u8],
        import_kind: ImportKind,
        err: crate::Error,
    ) {
        self.add_resolve_error_with_notes(
            source,
            r,
            args,
            specifier_arg,
            import_kind,
            err,
            Box::default(),
        )
    }

    #[cold]
    pub fn add_resolve_error_with_notes(
        &self,
        source: Option<&Source>,
        r: Range,
        args: fmt::Arguments<'_>,
        specifier_arg: &[u8],
        import_kind: ImportKind,
        err: crate::Error,
        notes: Box<[Data]>,
    ) {
        let text = alloc_print(args);
        // TODO: fix this. this is stupid, the specifier should be returned by
        // `alloc_print`. `fmt::Arguments` is opaque, so callers must pass
        // `specifier_arg` explicitly.
        let specifier = BabyString::r#in(&text, specifier_arg);
        self.errors.update(|n| n + 1);

        let data = self.tracked_range_data(source, r, text);

        let msg = Msg {
            kind: Kind::Err,
            data,
            metadata: Metadata::Resolve(MetadataResolve {
                specifier,
                import_kind,
                err,
            }),
            notes,
            ..Default::default()
        };

        self.add_msg(msg)
    }

    #[cold]
    pub fn add_resolve_error_with_text_dupe(
        &self,
        source: Option<&Source>,
        r: Range,
        args: fmt::Arguments<'_>,
        specifier_arg: &[u8],
        import_kind: ImportKind,
    ) {
        self.add_resolve_error(
            source,
            r,
            args,
            specifier_arg,
            import_kind,
            crate::Error::ModuleNotFound,
        )
    }

    #[cold]
    pub fn add_range_error(&self, source: Option<&Source>, r: Range, text: &'static [u8]) {
        self.errors.update(|n| n + 1);
        let data = self.tracked_range_data(source, r, text);
        self.add_msg(Msg {
            kind: Kind::Err,
            data,
            ..Default::default()
        })
    }

    #[inline]
    pub fn add_range_error_fmt(&self, source: Option<&Source>, r: Range, args: fmt::Arguments<'_>) {
        let text = alloc_print(args);
        self.add_formatted_msg(Kind::Err, source, r, text, Box::default(), false)
    }

    #[inline]
    pub fn add_range_error_fmt_with_notes(
        &self,
        source: Option<&Source>,
        r: Range,
        notes: Box<[Data]>,
        args: fmt::Arguments<'_>,
    ) {
        let text = alloc_print(args);
        self.add_formatted_msg(Kind::Err, source, r, text, notes, false)
    }

    #[inline]
    pub fn add_error_fmt<'a>(
        &self,
        source: impl Into<Option<&'a Source<'a>>>,
        l: Loc,
        args: fmt::Arguments<'_>,
    ) {
        let text = alloc_print(args);
        self.add_formatted_msg(
            Kind::Err,
            source.into(),
            Range {
                loc: l,
                ..Default::default()
            },
            text,
            Box::default(),
            false,
        )
    }

    // TODO(dylan-conway): rename and replace `addErrorFmt`
    #[inline]
    pub fn add_error_fmt_opts(&self, args: fmt::Arguments<'_>, opts: AddErrorOptions<'_>) {
        let text = alloc_print(args);
        self.add_formatted_msg(
            Kind::Err,
            opts.source,
            Range {
                loc: opts.loc,
                len: opts.len,
            },
            text,
            Box::default(),
            opts.redact_sensitive_information,
        )
    }

    /// Use a bun.sys.Error's message in addition to some extra context.
    pub fn add_sys_error(&self, e: &bun_sys::Error, args: fmt::Arguments<'_>) {
        let Some((tag_name, sys_errno)) = e.get_error_code_tag_name() else {
            return self.add_error_fmt(None, Loc::EMPTY, args);
        };
        let prefix = bun_sys::coreutils_error_map::get(sys_errno).unwrap_or(tag_name);
        self.add_error_fmt(None, Loc::EMPTY, format_args!("{}: {}", prefix, args))
    }

    #[cold]
    pub fn add_zig_error_with_note(&self, err_name: &'static str, note_args: fmt::Arguments<'_>) {
        self.errors.update(|n| n + 1);

        let notes: Box<[Data]> = Box::new([range_data(None, Range::NONE, alloc_print(note_args))]);

        let data = self.tracked_range_data(None, Range::NONE, err_name.as_bytes());
        self.add_msg(Msg {
            kind: Kind::Err,
            data,
            notes,
            ..Default::default()
        })
    }

    #[cold]
    pub fn add_range_warning(&self, source: Option<&Source>, r: Range, text: &'static [u8]) {
        if !Kind::Warn.should_print(self.level.get()) {
            return;
        }
        self.warnings.update(|n| n + 1);
        let data = self.tracked_range_data(source, r, text);
        self.add_msg(Msg {
            kind: Kind::Warn,
            data,
            ..Default::default()
        })
    }

    #[inline]
    pub fn add_warning_fmt(&self, source: Option<&Source>, l: Loc, args: fmt::Arguments<'_>) {
        if !Kind::Warn.should_print(self.level.get()) {
            return;
        }
        let text = alloc_print(args);
        self.add_formatted_msg(
            Kind::Warn,
            source,
            Range {
                loc: l,
                ..Default::default()
            },
            text,
            Box::default(),
            false,
        )
    }

    /// A warning at `loc` that never prints the source line, which may hold a secret the redactor cannot recognise.
    #[cold]
    pub fn add_warning_fmt_no_excerpt(&self, source: &Source, loc: Loc, args: fmt::Arguments<'_>) {
        if !Kind::Warn.should_print(self.level.get()) {
            return;
        }
        let range = Range { loc, len: 1 };
        let text = alloc_print(args);
        self.add_formatted_msg(Kind::Warn, Some(source), range, text, Box::default(), false);
        self.msgs.with_taken(|msgs| {
            if let Some(location) = msgs.last_mut().and_then(|m| m.data.location.as_mut()) {
                location.line_text = None;
            }
        });
    }

    #[cold]
    pub fn add_fmt_at(
        &self,
        kind: Kind,
        location: Location,
        args: fmt::Arguments<'_>,
        notes: Box<[Data]>,
    ) {
        match kind {
            Kind::Err => self.errors.update(|n| n + 1),
            _ if !kind.should_print(self.level.get()) => return,
            Kind::Warn => self.warnings.update(|n| n + 1),
            _ => {}
        }

        let data = Data {
            text: alloc_print(args),
            location: Some(location),
        };

        self.add_msg(Msg {
            kind,
            data,
            notes,
            ..Default::default()
        })
    }

    #[inline]
    pub fn add_range_warning_fmt(
        &self,
        source: Option<&Source>,
        r: Range,
        args: fmt::Arguments<'_>,
    ) {
        if !Kind::Warn.should_print(self.level.get()) {
            return;
        }
        let text = alloc_print(args);
        self.add_formatted_msg(Kind::Warn, source, r, text, Box::default(), false)
    }

    #[cold]
    pub fn add_range_warning_fmt_with_note(
        &self,
        source: Option<&Source>,
        r: Range,
        args: fmt::Arguments<'_>,
        note_args: fmt::Arguments<'_>,
        note_range: Range,
    ) {
        if !Kind::Warn.should_print(self.level.get()) {
            return;
        }
        self.warnings.update(|n| n + 1);

        let notes: Box<[Data]> =
            Box::new([self.tracked_range_data(source, note_range, alloc_print(note_args))]);

        let data = self.tracked_range_data(source, r, alloc_print(args));
        self.add_msg(Msg {
            kind: Kind::Warn,
            data,
            notes,
            ..Default::default()
        })
    }

    #[inline]
    pub fn add_range_warning_fmt_with_notes(
        &self,
        source: Option<&Source>,
        r: Range,
        notes: Box<[Data]>,
        args: fmt::Arguments<'_>,
    ) {
        let text = alloc_print(args);
        self.add_formatted_msg(Kind::Warn, source, r, text, notes, false)
    }

    #[cold]
    pub fn add_range_error_fmt_with_note(
        &self,
        source: Option<&Source>,
        r: Range,
        args: fmt::Arguments<'_>,
        note_args: fmt::Arguments<'_>,
        note_range: Range,
    ) {
        if !Kind::Err.should_print(self.level.get()) {
            return;
        }
        self.errors.update(|n| n + 1);

        let notes: Box<[Data]> =
            Box::new([self.tracked_range_data(source, note_range, alloc_print(note_args))]);

        let data = self.tracked_range_data(source, r, alloc_print(args));
        self.add_msg(Msg {
            kind: Kind::Err,
            data,
            notes,
            ..Default::default()
        })
    }

    #[cold]
    pub fn add_warning(&self, source: Option<&Source>, l: Loc, text: &'static [u8]) {
        if !Kind::Warn.should_print(self.level.get()) {
            return;
        }
        self.warnings.update(|n| n + 1);
        let data = self.tracked_range_data(
            source,
            Range {
                loc: l,
                ..Default::default()
            },
            text,
        );
        self.add_msg(Msg {
            kind: Kind::Warn,
            data,
            ..Default::default()
        })
    }

    #[cold]
    pub fn add_warning_with_note(
        &self,
        source: Option<&Source>,
        l: Loc,
        warn: &'static [u8],
        note_args: fmt::Arguments<'_>,
    ) {
        if !Kind::Warn.should_print(self.level.get()) {
            return;
        }
        self.warnings.update(|n| n + 1);

        let notes: Box<[Data]> = Box::new([self.tracked_range_data(
            source,
            Range {
                loc: l,
                ..Default::default()
            },
            alloc_print(note_args),
        )]);

        let data = self.tracked_range_data(None, Range::NONE, warn);
        self.add_msg(Msg {
            kind: Kind::Warn,
            data,
            notes,
            ..Default::default()
        })
    }

    #[cold]
    pub fn add_range_debug(&self, source: Option<&Source>, r: Range, text: &'static [u8]) {
        if !Kind::Debug.should_print(self.level.get()) {
            return;
        }
        let data = self.tracked_range_data(source, r, text);
        self.add_msg(Msg {
            kind: Kind::Debug,
            data,
            ..Default::default()
        })
    }

    #[inline]
    pub fn add_range_error_with_notes(
        &self,
        source: Option<&Source>,
        r: Range,
        text: impl IntoText,
        notes: Box<[Data]>,
    ) {
        self.add_range_error_with_notes_text(source, r, text.into_text(), notes)
    }

    #[cold]
    fn add_range_error_with_notes_text(
        &self,
        source: Option<&Source>,
        r: Range,
        text: Cow<'static, [u8]>,
        notes: Box<[Data]>,
    ) {
        self.errors.update(|n| n + 1);
        let data = self.tracked_range_data(source, r, text);
        self.add_msg(Msg {
            kind: Kind::Err,
            data,
            notes,
            ..Default::default()
        })
    }

    pub fn add_msg(&self, msg: Msg) {
        self.msgs.push(msg);
    }

    pub fn add_and_count(&self, msg: Msg) {
        self.errors.update(|n| n + u32::from(msg.kind == Kind::Err));
        self.warnings
            .update(|n| n + u32::from(msg.kind == Kind::Warn));
        self.add_msg(msg);
    }

    /// Generic only over the text conversion; the body is shared so each
    /// `&[u8; N]` literal length does not get its own copy.
    #[inline]
    pub fn add_error(&self, source: Option<&Source>, loc: Loc, text: impl IntoText) {
        self.add_error_text(source, loc, text.into_text());
    }

    #[cold]
    fn add_error_text(&self, _source: Option<&Source>, loc: Loc, text: Cow<'static, [u8]>) {
        self.errors.update(|n| n + 1);
        let data = self.tracked_range_data(
            _source,
            Range {
                loc,
                ..Default::default()
            },
            text,
        );
        self.add_msg(Msg {
            kind: Kind::Err,
            data,
            ..Default::default()
        })
    }

    // TODO(dylan-conway): rename and replace `addError`
    #[cold]
    pub fn add_error_opts(&self, text: &'static [u8], opts: AddErrorOptions<'_>) {
        self.errors.update(|n| n + 1);
        let data = self.tracked_range_data(
            opts.source,
            Range {
                loc: opts.loc,
                len: opts.len,
            },
            text,
        );
        self.add_msg(Msg {
            kind: Kind::Err,
            data,
            redact_sensitive_information: opts.redact_sensitive_information,
            ..Default::default()
        })
    }

    pub fn add_symbol_already_declared_error(
        &self,
        source: &Source,
        name: &[u8],
        new_loc: Loc,
        old_loc: Loc,
    ) {
        let note_text = alloc_print(format_args!(
            "\"{}\" was originally declared here",
            bstr::BStr::new(name)
        ));
        let notes: Box<[Data]> = Box::new([self.tracked_range_data(
            Some(source),
            source.range_of_identifier(old_loc),
            note_text,
        )]);

        self.add_range_error_fmt_with_notes(
            Some(source),
            source.range_of_identifier(new_loc),
            notes,
            format_args!("\"{}\" has already been declared", bstr::BStr::new(name)),
        )
    }

    pub fn print(&self, mut to: impl fmt::Write) -> fmt::Result {
        self.msgs.with_taken(|msgs| {
            if Output::ENABLE_ANSI_COLORS_STDERR.load(core::sync::atomic::Ordering::Relaxed) {
                self.print_with_enable_ansi_colors::<true>(msgs, &mut to)
            } else {
                self.print_with_enable_ansi_colors::<false>(msgs, &mut to)
            }
        })
    }

    pub(crate) fn print_with_enable_ansi_colors<const ENABLE_ANSI_COLORS: bool>(
        &self,
        msgs: &[Msg],
        to: &mut impl fmt::Write,
    ) -> fmt::Result {
        let mut needs_newline = false;
        if self.warnings.get() > 0 && self.errors.get() > 0 {
            // Print warnings at the top
            // errors at the bottom
            // This is so if you're reading from a terminal
            // and there are a bunch of warnings
            // You can more easily see where the errors are
            for msg in msgs {
                if msg.kind != Kind::Err {
                    if msg.kind.should_print(self.level.get()) {
                        if needs_newline {
                            to.write_str("\n\n")?;
                        }
                        msg.write_format::<ENABLE_ANSI_COLORS>(to)?;
                        needs_newline = true;
                    }
                }
            }

            for msg in msgs {
                if msg.kind == Kind::Err {
                    if msg.kind.should_print(self.level.get()) {
                        if needs_newline {
                            to.write_str("\n\n")?;
                        }
                        msg.write_format::<ENABLE_ANSI_COLORS>(to)?;
                        needs_newline = true;
                    }
                }
            }
        } else {
            for msg in msgs {
                if msg.kind.should_print(self.level.get()) {
                    if needs_newline {
                        to.write_str("\n\n")?;
                    }
                    msg.write_format::<ENABLE_ANSI_COLORS>(to)?;
                    needs_newline = true;
                }
            }
        }

        if needs_newline {
            to.write_str("\n")?;
        }
        Ok(())
    }
}

#[derive(Clone, Copy, Default)]
pub struct AddErrorOptions<'a> {
    pub source: Option<&'a Source<'a>>,
    pub loc: Loc,
    pub len: i32,
    pub redact_sensitive_information: bool,
}

/// Downstream-compat alias: some callers (`bunfig.rs`, `PnpmMatcher.rs`) spell
/// the option-struct as `bun_ast::ErrorOpts { .. }`. Same layout as
/// `AddErrorOptions`.
pub type ErrorOpts<'a> = AddErrorOptions<'a>;

/// `alloc_print!(fmt, args..)` — markup-aware form of [`alloc_print`]: rewrites
/// `<red>..<r>` markup in the *literal* format string via `bun_core::pretty_fmt!`
/// (compile-time), then formats into an owned buffer. Message text with markup
/// must go through this; a raw `format_args!` passed to the function form
/// below keeps the tags verbatim.
///
/// Each branch holds the whole call: a `format_args!` in block-tail position
/// is dropped with the block (E0716), so it cannot be handed out of an
/// `if`/`else`. Only one branch executes, so each `$arg` evaluates once.
#[macro_export]
macro_rules! alloc_print {
    ($fmt:literal $(, $arg:expr)* $(,)?) => {
        if ::bun_core::Output::ENABLE_ANSI_COLORS_STDERR
            .load(::core::sync::atomic::Ordering::Relaxed)
        {
            $crate::alloc_print(::core::format_args!(::bun_core::pretty_fmt!($fmt, true) $(, $arg)*))
        } else {
            $crate::alloc_print(::core::format_args!(::bun_core::pretty_fmt!($fmt, false) $(, $arg)*))
        }
    };
}

/// `add_error_pretty!(log, source, loc, "<red>...<r>", args..)` — call-site
/// helper that rewrites `<tag>` markup in the *literal* format string
/// at compile time (via `bun_core::pretty_fmt!`) before interpolation, then
/// calls `Log::add_error_fmt`. Use this instead of
/// `add_error_fmt(.., format_args!("<red>..."))` so markup is converted/stripped
/// rather than stored literally in the message text. Only one branch executes,
/// so each `$arg` evaluates exactly once.
#[macro_export]
macro_rules! add_error_pretty {
    ($log:expr, $src:expr, $loc:expr, $fmt:literal $(, $arg:expr)* $(,)?) => {
        if ::bun_core::Output::ENABLE_ANSI_COLORS_STDERR
            .load(::core::sync::atomic::Ordering::Relaxed)
        {
            $log.add_error_fmt(
                $src,
                $loc,
                ::core::format_args!(::bun_core::pretty_fmt!($fmt, true) $(, $arg)*),
            )
        } else {
            $log.add_error_fmt(
                $src,
                $loc,
                ::core::format_args!(::bun_core::pretty_fmt!($fmt, false) $(, $arg)*),
            )
        }
    };
}

/// Warning counterpart of [`add_error_pretty!`].
#[macro_export]
macro_rules! add_warning_pretty {
    ($log:expr, $src:expr, $loc:expr, $fmt:literal $(, $arg:expr)* $(,)?) => {
        if ::bun_core::Output::ENABLE_ANSI_COLORS_STDERR
            .load(::core::sync::atomic::Ordering::Relaxed)
        {
            $log.add_warning_fmt(
                $src,
                $loc,
                ::core::format_args!(::bun_core::pretty_fmt!($fmt, true) $(, $arg)*),
            )
        } else {
            $log.add_warning_fmt(
                $src,
                $loc,
                ::core::format_args!(::bun_core::pretty_fmt!($fmt, false) $(, $arg)*),
            )
        }
    };
}

#[inline(never)]
pub fn alloc_print(args: fmt::Arguments<'_>) -> Cow<'static, [u8]> {
    // Markup conversion happens over the *format-string literal only*;
    // interpolated values are never inspected for `<..>` markup.
    // With `fmt::Arguments` the literal is opaque, so callers that need markup
    // conversion must go through `alloc_print!` above (which does the rewrite
    // at the macro call site). The function form here
    // renders `args` verbatim: do NOT run a runtime markup pass over the
    // rendered bytes, or user-supplied argument values containing `<`
    // (`<stdin>`, `Array<string>`, JSX/HTML snippets) get mangled.
    use std::io::Write;
    let mut v = Vec::new();
    let _ = write!(&mut v, "{}", args);
    // `Cow::Owned`: the `Log` takes ownership via `Data.text` and `Data`'s
    // `Drop` frees it.
    Cow::Owned(v)
}

/// In range for every position in a source that passed [`Source::check_parseable_len`].
#[inline]
pub fn usize2loc(loc: usize) -> Loc {
    Loc {
        start: i32::try_from(loc).expect("int cast"),
    }
}

// ───────────────────────────────────────────────────────────────────────────
// Source
// ───────────────────────────────────────────────────────────────────────────

#[derive(Clone)]
pub struct Source<'a> {
    pub path: bun_paths::fs::Path<'a>,

    /// `Owned` when the `Source` read the file itself ([`source_from_file`]).
    pub contents: Cow<'a, [u8]>,

    /// What generated symbols are named after, see [`Source::fmt_identifier`]. If empty, `path` is used.
    pub identifier_name: Cow<'a, [u8]>,

    pub index: Index,
}

impl Default for Source<'_> {
    fn default() -> Self {
        Source {
            path: bun_paths::fs::Path::default(),
            contents: Cow::Borrowed(b""),
            identifier_name: Cow::Borrowed(b""),
            index: Index::source(0),
        }
    }
}

#[derive(Copy, Clone, Debug)]
struct ErrorPosition {
    pub(crate) line_start: usize,
    pub(crate) line_end: usize,
    pub(crate) column_count: usize,
    pub(crate) line_count: usize,
}

/// Scanner state shared by [`Source::init_error_position`] and
/// [`LineColumnTracker`] — the loop locals of the error-position scan,
/// captured after consuming every codepoint before some byte offset.
#[derive(Clone, Copy)]
struct ErrorPositionState {
    line_start: usize,
    line_count: usize,
    column_number: usize,
    prev_code_point: i32,
}

impl Default for ErrorPositionState {
    fn default() -> Self {
        ErrorPositionState {
            line_start: 0,
            line_count: 1,
            column_number: 1,
            prev_code_point: 0,
        }
    }
}

impl ErrorPositionState {
    /// Consume the codepoints of `contents[from..to]`. Returns `true` if a line break was crossed.
    fn advance(&mut self, contents: &[u8], from: usize, to: usize) -> bool {
        use bun_core::strings::{CodepointIterator, Cursor};
        let iter_ = CodepointIterator::init(&contents[from..to]);
        let mut iter = Cursor::default();
        let mut crossed_line_break = false;

        while iter_.next(&mut iter) {
            match iter.c {
                0x0A => {
                    // '\n'
                    self.column_number = 1;
                    self.line_start = from + iter.width as usize + iter.i as usize;
                    if self.prev_code_point != ('\r' as i32) {
                        self.line_count += 1;
                    }
                    crossed_line_break = true;
                }
                0x0D => {
                    // '\r'
                    self.column_number = 1;
                    self.line_start = from + iter.width as usize + iter.i as usize;
                    self.line_count += 1;
                    crossed_line_break = true;
                }
                0x2028 | 0x2029 => {
                    // These take three bytes to encode in UTF-8
                    self.line_start = from + iter.width as usize + iter.i as usize;
                    self.line_count += 1;
                    self.column_number = 1;
                    crossed_line_break = true;
                }
                _ => {
                    // Columns count UTF-16 code units (JSC/V8 stack traces, the
                    // source-map spec, and the CSS logger all agree on this).
                    self.column_number += 1 + (iter.c > 0xFFFF) as usize;
                }
            }

            self.prev_code_point = iter.c;
        }

        crossed_line_break
    }

    fn to_error_position(self, line_end: usize) -> ErrorPosition {
        ErrorPosition {
            line_start: if self.line_start > 0 {
                self.line_start - 1
            } else {
                self.line_start
            },
            line_end,
            line_count: self.line_count,
            column_count: self.column_number,
        }
    }
}

/// Byte offset of the line break at or after `offset` (the end of the line
/// containing `offset`), or the end of the file if this is the last line.
fn scan_line_end(contents: &[u8], offset: usize) -> usize {
    use bun_core::strings::{CodepointIterator, Cursor};
    let iter_ = CodepointIterator::init(&contents[offset..]);
    let mut iter = Cursor::default();

    while iter_.next(&mut iter) {
        match iter.c {
            0x0D | 0x0A | 0x2028 | 0x2029 => return offset + iter.i as usize,
            _ => {}
        }
    }

    contents.len()
}

/// The `\n` of a `\r\n` pair and a UTF-8 continuation byte have no line and column: their unit's first byte has.
#[inline]
fn error_stop_offset(contents: &[u8], offset_loc: Loc) -> usize {
    use bun_core::strings;
    debug_assert!(!offset_loc.is_empty());
    let offset =
        (usize::try_from(offset_loc.start).expect("int cast")).min(contents.len().max(1) - 1);
    match contents.get(offset) {
        Some(b'\n') if strings::js_line_break_len_back(&contents[..=offset]) == 2 => offset - 1,
        Some(&byte) if !strings::is_utf8_char_boundary(byte) => {
            strings::wtf8_codepoint_start(contents, offset)
        }
        _ => offset,
    }
}

/// Incremental line/column scanner for diagnostics (the esbuild
/// `LineColumnTracker` approach). [`Source::init_error_position`] walks the
/// source from byte 0 on every call, so a parse that reports many diagnostics
/// against one file pays O(diagnostics × file size) just computing their
/// positions — a few hundred KB of malformed JSONC that errors on nearly
/// every token used to take minutes. The [`Log`] owns one of these:
/// diagnostics for the same source at non-decreasing offsets resume the
/// previous scan, so N diagnostics cost O(file size + N) in total. Results
/// are identical to `Source::init_error_position`.
#[derive(Default)]
pub struct LineColumnTracker {
    /// Identity of the tracked source (`contents` and `path.text` pointers +
    /// lengths, stored as `usize` so the tracker stays `Send`). A diagnostic
    /// for a different source resets the scan.
    contents_ptr: usize,
    contents_len: usize,
    path_ptr: usize,
    path_len: usize,
    cursors: [ScanCursor; 4],
}

#[derive(Clone, Copy, Default)]
struct ScanCursor {
    offset: usize,
    state: ErrorPositionState,
    line_end: Option<usize>,
}

impl LineColumnTracker {
    fn matches(&self, source: &Source) -> bool {
        self.contents_ptr == source.contents.as_ptr() as usize
            && self.contents_len == source.contents.len()
            && self.path_ptr == source.path.text.as_ptr() as usize
            && self.path_len == source.path.text.len()
    }

    fn reset_for(&mut self, source: &Source) {
        *self = LineColumnTracker {
            contents_ptr: source.contents.as_ptr() as usize,
            contents_len: source.contents.len(),
            path_ptr: source.path.text.as_ptr() as usize,
            path_len: source.path.text.len(),
            ..Default::default()
        };
    }

    /// [`Source::init_error_position`], resuming from the previous call's
    /// offset when possible instead of rescanning from the start.
    pub(crate) fn error_position(&mut self, source: &Source, offset: usize) -> ErrorPosition {
        let contents: &[u8] = &source.contents;
        // A cursor left inside a unit would decode the rest of it as a unit of its own.
        debug_assert_eq!(offset, error_stop_offset(contents, usize2loc(offset)));

        if !self.matches(source) {
            self.reset_for(source);
        }

        let Some(index) = self.cursors.iter().position(|c| c.offset <= offset) else {
            return source.init_error_position(offset);
        };
        let cursor = &mut self.cursors[index];

        if cursor.state.advance(contents, cursor.offset, offset) {
            cursor.line_end = None;
        }
        cursor.offset = offset;

        let line_end = match cursor.line_end {
            Some(line_end) => line_end,
            None => {
                let line_end = scan_line_end(contents, offset);
                cursor.line_end = Some(line_end);
                line_end
            }
        };

        cursor.state.to_error_position(line_end)
    }
}

/// Returned by [`Source::check_parseable_len`] once it has logged the error.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SourceTooLarge;

impl<'a> Source<'a> {
    /// # Safety: what `self` borrows must outlive every read through the result.
    #[inline]
    pub unsafe fn into_static(self) -> Source<'static> {
        // SAFETY: the types differ only in the lifetime, which is the caller's contract.
        unsafe { core::mem::transmute::<Source<'a>, Source<'static>>(self) }
    }

    /// Borrowed view of the source bytes. Provided as a method so callers that
    /// were written against a future owning-`contents` shape (`Vec<u8>`/`Cow`)
    /// don't need to change when the field type flips.
    #[inline]
    pub fn contents(&self) -> &[u8] {
        &self.contents
    }

    /// Positions are `i32` [`Loc`]s, so no parser can take a longer source.
    pub const MAX_PARSEABLE_LEN: usize = i32::MAX as usize;

    /// Parsers call this before reading a source, whichever way it reached them.
    pub fn check_parseable_len(&self, log: &Log, what: &str) -> Result<(), SourceTooLarge> {
        if self.contents.len() <= Self::MAX_PARSEABLE_LEN {
            return Ok(());
        }
        // Without a position: finding the line of one would scan the oversized source.
        log.add_error_fmt(
            Some(self),
            Loc::EMPTY,
            format_args!("{what} is too large to parse (2 GiB maximum)"),
        );
        Err(SourceTooLarge)
    }

    pub fn fmt_identifier(&self) -> bun_core::fmt::FormatValidIdentifier<'_> {
        if self.identifier_name.is_empty() {
            self.path.name().fmt_identifier()
        } else {
            bun_core::fmt::fmt_identifier(&self.identifier_name)
        }
    }

    pub fn range_of_identifier(&self, loc: Loc) -> Range {
        // Scan from `loc` while bytes are JS identifier-part.
        range_of_identifier(&self.contents, loc)
    }

    pub fn is_web_assembly(&self) -> bool {
        if self.contents.len() < 4 {
            return false;
        }

        let bytes = u32::from_ne_bytes(
            self.contents[0..4]
                .try_into()
                .expect("infallible: size matches"),
        );
        bytes == 0x6d73_6100 // "\0asm"
    }

    pub fn init_empty_file(filepath: &'a (impl AsRef<[u8]> + ?Sized)) -> Source<'a> {
        let path = bun_paths::fs::Path::init(filepath.as_ref());
        Source {
            path,
            contents: Cow::Borrowed(b""),
            ..Default::default()
        }
    }

    pub fn init_path_string(
        path_string: &'a (impl AsRef<[u8]> + ?Sized),
        contents: &'a (impl AsRef<[u8]> + ?Sized),
    ) -> Source<'a> {
        let path = bun_paths::fs::Path::init(path_string.as_ref());
        Source {
            path,
            contents: Cow::Borrowed(contents.as_ref()),
            ..Default::default()
        }
    }

    /// `init_path_string` with heap-owned contents — used by `source_from_file`
    /// so the read buffer is dropped with the `Source` instead of leaked.
    pub fn init_path_string_owned(
        path_string: &'a (impl AsRef<[u8]> + ?Sized),
        contents: Vec<u8>,
    ) -> Source<'a> {
        let path = bun_paths::fs::Path::init(path_string.as_ref());
        Source {
            path,
            contents: Cow::Owned(contents),
            ..Default::default()
        }
    }

    /// A copy that owns nothing, to be put in `arena`, which drops nothing.
    pub fn clone_in(&self, arena: &'a bun_alloc::Arena) -> Source<'a> {
        let clone_in = |bytes: &Cow<'a, [u8]>| match bytes {
            Cow::Borrowed(bytes) => Cow::Borrowed(*bytes),
            Cow::Owned(bytes) => Cow::Borrowed(&*arena.alloc_slice_copy(bytes)),
        };
        Source {
            contents: clone_in(&self.contents),
            identifier_name: clone_in(&self.identifier_name),
            ..*self
        }
    }

    pub fn text_for_range(&self, r: Range) -> &[u8] {
        &self.contents[r.loc.i()..r.end_i()]
    }

    pub fn range_of_operator_before(&self, loc: Loc, op: &[u8]) -> Range {
        let text = &self.contents[0..loc.i()];
        if let Some(index) = bun_core::strings::last_index_of(text, op) {
            return Range {
                loc: usize2loc(index),
                len: i32::try_from(op.len()).expect("int cast"),
            };
        }

        Range {
            loc,
            ..Default::default()
        }
    }

    pub fn range_of_string(&self, loc: Loc) -> Range {
        if loc.start < 0 {
            return Range::NONE;
        }

        let text = &self.contents[loc.i()..];

        if text.is_empty() {
            return Range::NONE;
        }

        let quote = text[0];

        if quote == b'"' || quote == b'\'' {
            let mut i: usize = 1;
            let mut c: u8;
            while i < text.len() {
                c = text[i];

                if c == quote {
                    return Range {
                        loc,
                        len: i32::try_from(i + 1).expect("int cast"),
                    };
                } else if c == b'\\' {
                    i += 1;
                }
                i += 1;
            }
        }

        Range { loc, len: 0 }
    }

    /// The line and column of `offset`, a stop from [`error_stop_offset`].
    pub(crate) fn init_error_position(&self, offset: usize) -> ErrorPosition {
        let contents: &[u8] = &self.contents;

        let mut state = ErrorPositionState::default();
        state.advance(contents, 0, offset);

        // Scan to the end of the line (or end of file if this is the last line)
        state.to_error_position(scan_line_end(contents, offset))
    }

    /// Byte offset of 1-based (`line`, `col`) in `source_contents`, resuming the
    /// scan from (`start_line`, `start_col`). Columns count UTF-16 code units,
    /// the convention of JSC stack traces and source-map mappings.
    pub fn line_col_to_byte_offset(
        source_contents: &[u8],
        start_line: u64,
        start_col: u64,
        line: u64,
        col: u64,
    ) -> Option<usize> {
        use bun_core::strings::{CodepointIterator, Cursor};
        let iter_ = CodepointIterator::init(source_contents);
        let mut iter = Cursor::default();

        let mut line_count: u64 = start_line;
        let mut column_number: u64 = start_col;

        let _ = iter_.next(&mut iter);
        loop {
            let c = iter.c;
            if !iter_.next(&mut iter) {
                break;
            }
            match c {
                0x0A => {
                    // '\n'
                    column_number = 1;
                    line_count += 1;
                }
                0x0D => {
                    // '\r'
                    column_number = 1;
                    line_count += 1;
                    if iter.c == ('\n' as i32) {
                        let _ = iter_.next(&mut iter);
                    }
                }
                0x2028 | 0x2029 => {
                    line_count += 1;
                    column_number = 1;
                }
                _ => {
                    column_number += if c > 0xFFFF { 2 } else { 1 };
                }
            }

            if line_count == line && column_number == col {
                return Some(iter.i as usize);
            }
            if line_count > line {
                return None;
            }
        }
        None
    }
}

#[inline]
pub fn range_data(source: Option<&Source>, r: Range, text: impl IntoText) -> Data {
    range_data_text(source, r, text.into_text())
}

fn range_data_text(source: Option<&Source>, r: Range, text: Cow<'static, [u8]>) -> Data {
    Data {
        text,
        location: Location::init_or_null(source, r),
    }
}

// ───────────────────────────────────────────────────────────────────────────
// File → Source helpers — `bun_sys` (T1) cannot name `Source` (this crate),
// so the file→Source conversions live here as free fns.
// ───────────────────────────────────────────────────────────────────────────

#[derive(Default, Clone, Copy)]
pub struct ToSourceOptions {
    pub convert_bom: bool,
}

/// Read `path` (rooted at cwd) into memory and wrap it in a `Source`.
///
/// MOVE_DOWN from `bun_sys::File::to_source` (T1 cannot name T2).
pub fn source_from_file(
    path: &bun_core::ZStr,
    opts: ToSourceOptions,
) -> bun_sys::Maybe<Source<'_>> {
    source_from_file_at(bun_sys::Fd::cwd(), path, opts)
}

/// Read `path` (relative to `dir_fd`) into memory and wrap it in a `Source`.
///
/// MOVE_DOWN from `bun_sys::File::to_source_at` (T1 cannot name T2).
fn source_from_file_at(
    dir_fd: bun_sys::Fd,
    path: &bun_core::ZStr,
    opts: ToSourceOptions,
) -> bun_sys::Maybe<Source<'_>> {
    let mut bytes = bun_sys::file::File::read_from(dir_fd, path)?;
    if opts.convert_bom {
        if let Some(bom) = bun_core::strings::BOM::detect(&bytes) {
            bytes = bom.remove_and_convert_to_utf8_and_free(bytes);
        }
    }
    Ok(Source::init_path_string_owned(path.as_bytes(), bytes))
}

/// `source_from_file_at` rooted at the process CWD.
pub fn to_source(path: &bun_core::ZStr, opts: ToSourceOptions) -> bun_sys::Result<Source<'_>> {
    source_from_file(path, opts)
}

// ───────────────────────────────────────────────────────────────────────────
// AST type modules — the full Expr/Stmt/Binding/Symbol/Scope/Op tree.
// One canonical definition; bun_parsers/bun_css/bun_js_parser/bun_js_printer
// all consume these.
// ───────────────────────────────────────────────────────────────────────────

pub mod ast_memory_allocator;
pub mod b;
pub mod base;
pub mod binding;
pub mod char_freq;
pub mod e;
pub mod error;
pub use error::{Error, Result};
pub mod expr;
pub mod fold_string_addition;
pub mod g;
pub mod known_global;
pub mod known_value;
pub mod new_store;
pub mod number_literal;
pub mod op;
pub mod s;
pub mod scope;
pub mod server_component_boundary;
pub mod simplify;
pub mod stmt;
pub mod symbol;
pub mod ts;
pub mod use_directive;

pub mod lexer_log;
pub use lexer_log::LexerLog;
pub mod lexer_tables;
pub mod nodes;
pub mod runtime;

pub mod ast_result;
pub mod import_record;
pub mod loader;
pub mod target;
pub mod trivia;

pub use ast_result::{
    Ast, CommonJSNamedExport, CommonJSNamedExports, ConstValuesMap, NamedExports, NamedImports,
    TopLevelSymbolToParts, TsEnumsMap,
};
pub use import_record::{
    Flags as ImportRecordFlags, ImportAttribute, ImportAttributes, ImportPhase, ImportRecord,
    Tag as ImportRecordTag,
};
pub use loader::{Loader, LoaderHashTable, SideEffects};
pub use target::Target;

pub use ast_memory_allocator::ASTMemoryAllocator;
pub use b as B;
pub use base::{Index, IndexInt};
pub use binding::Binding;
pub use char_freq::CharFreq;
pub use e as E;
pub use e::CallUnwrap as CanBeUnwrapped;
pub use expr::{Data as ExprData, Expr, PrimitiveType as KnownPrimitive, Tag as ExprTag};
pub use g as G;
pub use g::NamespaceAlias;
pub use nodes::*;
pub use op as Op;
pub use op::Code as OpCode;
pub use s as S;
pub use s::Kind as LocalKind;
pub use scope::Scope;
pub use stmt::{Data as StmtData, Stmt, Tag as StmtTag};
pub use symbol::{Kind as SymbolKind, List as SymbolList, Symbol};
pub use ts::{TSNamespaceMember, TSNamespaceMemberMap, TSNamespaceScope};
pub use use_directive::UseDirective;

/// `Part.{SymbolUseMap, SymbolPropertyUseMap, List}` — module-style alias so
/// `crate::part::{SymbolUseMap, List}` resolves.
pub mod part {
    pub use crate::nodes::{
        Part, PartList as List, PartSymbolPropertyUseMap as SymbolPropertyUseMap,
        PartSymbolUseMap as SymbolUseMap,
    };
}

/// `TypeScript` — namespace surface for AST type-def files (`G.rs` needs

/// `flags` — bitset enums on AST nodes (`G.rs`/`B.rs` import `crate::flags`).
pub mod flags {
    use enumset::{EnumSet, EnumSetType};

    #[derive(EnumSetType, Debug)]
    pub enum JSXElement {
        IsInDerivedClassCtor,
        IsTagMultiLine,
    }
    pub type JSXElementBitset = EnumSet<JSXElement>;

    #[derive(EnumSetType, Debug)]
    pub enum Property {
        IsComputed,
        IsMethod,
        IsStatic,
        WasShorthand,
        PreferQuotedKey,
        IsSpread,
        /// The value is a function that returns the value. See `defer_requires.rs` in the parser.
        IsDeferredRequire,
    }
    pub type PropertySet = EnumSet<Property>;
    pub const PROPERTY_NONE: PropertySet = EnumSet::empty();

    #[derive(EnumSetType, Debug)]
    pub enum Function {
        IsAsync,
        IsGenerator,
        HasRestArg,
        HasIfScope,
        /// V8 compiles a function expression in parentheses at once: https://v8.dev/blog/preparser
        IsParenthesized,

        IsForwardDeclaration,

        /// This is true if the function is a method
        IsUniqueFormalParameters,

        /// Only applicable to function statements.
        IsExport,

        /// A `// eslint-disable… react-hooks/…` comment was scanned at or before
        /// this function's body close. The React Compiler skips such functions.
        HasReactHooksSuppression,

        /// `@__NO_SIDE_EFFECTS__`
        HasNoSideEffectsComment,
    }
    pub type FunctionSet = EnumSet<Function>;
    pub const FUNCTION_NONE: FunctionSet = EnumSet::empty();

    /// Each means the same as in `Function`.
    #[derive(EnumSetType, Debug)]
    pub enum Arrow {
        IsParenthesized,
        HasReactHooksSuppression,
        HasNoSideEffectsComment,
    }
    pub type ArrowSet = EnumSet<Arrow>;
}

/// Detected indentation of a [`Source`] (tab vs N-space). The JSON/TOML lexers
/// record this so a `package.json` round-trip preserves the user's formatting;
/// `bun_js_printer::Options.indent` consumes it. Default: 2 spaces.
#[derive(Clone, Copy)]
pub struct Indentation {
    pub scalar: usize,
    pub count: usize,
    pub character: IndentationCharacter,
}

impl Default for Indentation {
    fn default() -> Self {
        Self {
            scalar: 2,
            count: 0,
            character: IndentationCharacter::Space,
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum IndentationCharacter {
    Tab,
    Space,
}

// ───────────────────────────────────────────────────────────────────────────
// Store helpers — debug guards + thread-local side-arena lifecycle for the
// AST `NewStore` slabs.
// ───────────────────────────────────────────────────────────────────────────

/// `DebugOnlyDisabler<T>` — debug-build re-entrancy guard around Store
/// access. No-op in release; in debug, `assert()` panics while the per-type
/// disable count is non-zero.
///
/// Rust cannot declare a generic `#[thread_local]` static, so the debug
/// build keeps one thread-local `TypeId` multiset (each `disable()`
/// pushes `TypeId::of::<T>()`, each `enable()` pops one occurrence; the
/// membership count is the per-type counter).
pub struct DebugOnlyDisabler<T>(core::marker::PhantomData<T>);

#[cfg(debug_assertions)]
mod debug_disabler_state {
    std::thread_local! {
        /// Multiset of currently-disabled store types (one entry per
        /// outstanding `disable()`); debug builds only.
        pub(super) static DISABLED: core::cell::RefCell<Vec<core::any::TypeId>> =
            const { core::cell::RefCell::new(Vec::new()) };
    }
}

impl<T: 'static> DebugOnlyDisabler<T> {
    #[inline]
    pub fn assert() {
        #[cfg(debug_assertions)]
        debug_disabler_state::DISABLED.with(|d| {
            assert!(
                !d.borrow().contains(&core::any::TypeId::of::<T>()),
                "[{}] called while disabled (did you forget to call enable?)",
                core::any::type_name::<T>(),
            );
        });
    }
    #[inline]
    pub(crate) fn disable() {
        #[cfg(debug_assertions)]
        debug_disabler_state::DISABLED.with(|d| d.borrow_mut().push(core::any::TypeId::of::<T>()));
    }
    #[inline]
    pub(crate) fn enable() {
        #[cfg(debug_assertions)]
        debug_disabler_state::DISABLED.with(|d| {
            let mut v = d.borrow_mut();
            let pos = v
                .iter()
                .rposition(|t| *t == core::any::TypeId::of::<T>())
                .expect("DebugOnlyDisabler::enable without matching disable");
            v.remove(pos);
        });
    }
    /// RAII scope: `disable()` now, `enable()` on drop.
    #[inline]
    pub fn scope() -> DebugOnlyDisablerScope<T> {
        Self::disable();
        DebugOnlyDisablerScope(core::marker::PhantomData)
    }
}

/// Guard returned by [`DebugOnlyDisabler::scope`]; re-enables on drop.
#[must_use = "disabler is re-enabled on drop; bind to a named local"]
pub struct DebugOnlyDisablerScope<T: 'static>(core::marker::PhantomData<T>);
impl<T: 'static> Drop for DebugOnlyDisablerScope<T> {
    #[inline]
    fn drop(&mut self) {
        DebugOnlyDisabler::<T>::enable();
    }
}

/// Per-thread side [`bun_alloc::ast_alloc::AstAllocState`] that backs
/// `AstAlloc` while the bundler's `Stmt.Data.Store` / `Expr.Data.Store`
/// block-store is active and **no** `ASTMemoryAllocator` scope is in effect.
/// See `NewStore::reset` for the leak this closes.
pub mod store_ast_alloc_heap {
    use core::cell::Cell;
    use core::ptr;

    use bun_alloc::ast_alloc::{self, AstAllocState};

    /// Address of this thread's installed side state (the "entered" flag and
    /// the identity check for `reset()`/`exit()`). Never dereferenced.
    #[thread_local]
    static STATE_ID: Cell<*const AstAllocState> = Cell::new(ptr::null());
    /// The `AST_ALLOC` occupant displaced by `enter()`, restored by `exit()`.
    #[thread_local]
    static PREVIOUS: Cell<Option<Box<AstAllocState>>> = Cell::new(None);

    /// `true` iff the state this module installed is the one currently active
    /// (i.e. no other scope is stacked on top of it).
    fn owns_active_state() -> bool {
        core::ptr::eq(ast_alloc::active_state_id(), STATE_ID.get())
    }

    pub(crate) fn enter() {
        if bun_core::getenv_z(bun_core::zstr!("BUN_DISABLE_STORE_AST_HEAP")).is_some() {
            return;
        }
        if !STATE_ID.get().is_null() {
            return;
        }
        let state = ast_alloc::acquire_state();
        STATE_ID.set(&raw const *state);
        PREVIOUS.set(ast_alloc::swap_state(Some(state)));
    }

    pub fn reset() {
        if STATE_ID.get().is_null() {
            enter();
            return;
        }
        // Skip if another scope's state is stacked on top — resetting it
        // would free that scope's live data.
        if !owns_active_state() {
            debug_assert!(
                false,
                "store_ast_alloc_heap::reset while another AstAllocState is installed"
            );
            return;
        }
        ast_alloc::reset_active_state();
    }

    pub(crate) fn exit() {
        if STATE_ID.get().is_null() {
            return;
        }
        // Skip if another scope's state is stacked on top.
        if !owns_active_state() {
            debug_assert!(
                false,
                "store_ast_alloc_heap::exit while another AstAllocState is installed"
            );
            return;
        }
        STATE_ID.set(ptr::null());
        if let Some(state) = ast_alloc::swap_state(PREVIOUS.take()) {
            ast_alloc::release_state(state);
        }
    }
}

// ── DATA_STORE_OVERRIDE ────────────────────────────────────────────────────
// Thread-local override arena for `Expr`/`Stmt` boxed payloads.
//
// When non-null, `Expr::init`
// allocates boxed payloads into this arena instead of the long-lived block
// store, so a scoped caller (YAML/TOML/JSONC parse) can bulk-free the whole
// tree by dropping the arena. Set/restored by `ASTMemoryAllocator::Scope`.
#[thread_local]
static DATA_STORE_OVERRIDE: core::cell::Cell<*const bun_alloc::Arena> =
    core::cell::Cell::new(core::ptr::null());

#[inline]
fn data_store_override() -> *const bun_alloc::Arena {
    DATA_STORE_OVERRIDE.get()
}
#[inline]
fn set_data_store_override(p: *const bun_alloc::Arena) {
    DATA_STORE_OVERRIDE.set(p);
}

/// Copy `bytes` into the active AST arena so the slice shares the same
/// lifetime as the `StoreRef`-backed `Expr` nodes that reference it
/// (bulk-freed on Store reset). Callers
/// building an `EString` from a scratch buffer must intern the bytes here, not
/// into a function-local bump, or `EString.data` dangles when that bump drops.
/// The lifetime is erased per the `StoreStr` convention — arena ownership, not
/// a leak.
pub fn data_store_dupe_str(bytes: &[u8]) -> &'static [u8] {
    let ov = DATA_STORE_OVERRIDE.get();
    if !ov.is_null() {
        // SAFETY: override is installed by an RAII `ASTMemoryAllocator::Scope`
        // that outlives this call, so `*ov` is a live `Arena`. The returned
        // slice is borrowed from that arena; its lifetime is widened to
        // `'static` per the `StoreStr` convention (arena ownership, bulk-freed
        // on scope drop — callers must not hold it past that boundary).
        return unsafe {
            let dup: *const [u8] = (*ov).alloc_slice_copy(bytes);
            &*dup
        };
    }
    // No override arena: allocate in the thread-local AST heap (`AstAlloc`),
    // which is reset alongside the Expr/Stmt stores. `AstAlloc` is a `'static`
    // ZST, so `Vec::leak` already yields `&'static mut [u8]` — no `transmute`
    // needed. Storage lives until `store_ast_alloc_heap::reset()`; callers must
    // not hold the slice across that boundary (same contract as every
    // `StoreRef`/`StoreStr`).
    let mut v: Vec<u8, bun_alloc::AstAlloc> = bun_alloc::AstAlloc::vec();
    v.extend_from_slice(bytes);
    v.leak()
}

/// RAII scope for [`store_ast_alloc_heap`]: `enter()` on construction,
/// `exit()` on drop.
#[must_use = "side-arena heap lives until this guard drops"]
pub struct StoreAstAllocHeap(());
impl StoreAstAllocHeap {
    #[inline]
    pub fn new() -> Self {
        store_ast_alloc_heap::enter();
        Self(())
    }
}
impl Drop for StoreAstAllocHeap {
    #[inline]
    fn drop(&mut self) {
        store_ast_alloc_heap::exit();
    }
}

/// RAII guard that resets the thread-local `Stmt.Data.Store` and
/// `Expr.Data.Store` slabs on scope exit.
#[must_use = "store reset runs on drop; bind to a named local"]
pub struct StoreResetGuard(());
impl StoreResetGuard {
    #[inline]
    pub fn new() -> Self {
        Self(())
    }
}
impl Drop for StoreResetGuard {
    #[inline]
    fn drop(&mut self) {
        stmt::data::Store::reset();
        expr::data::Store::reset();
    }
}

/// Idempotently create both thread-local AST node stores (`Expr.Data.Store`
/// + `Stmt.Data.Store`). Safe to call repeatedly — `Store::create()` is a
/// no-op once the slab (or an `ASTMemoryAllocator` override) is installed,
/// so no `Once` guard is needed (and a process-global `Once` would be wrong
/// anyway: the backing `INSTANCE` is `#[thread_local]`).
#[inline(never)]
pub fn initialize_store() {
    expr::data::Store::create();
    stmt::data::Store::create();
}

/// Create both AST node stores on first call, **reset** them on every
/// subsequent call. Maps to `Store::begin()` (create-or-reset) on each
/// slab, so callers that re-enter — e.g. the install pipeline parsing many
/// `package.json`s — get a fresh arena each time without re-allocating.
#[inline]
pub fn initialize_store_or_reset() {
    expr::data::Store::begin();
    stmt::data::Store::begin();
}

#[cfg(test)]
mod range_of_identifier_tests {
    use super::*;

    fn len_of(src: &[u8]) -> i32 {
        range_of_identifier(src, Loc { start: 0 }).len
    }

    #[test]
    fn terminated_identifier() {
        assert_eq!(len_of(b"foo = 1"), 3);
        assert_eq!(len_of(b"x;"), 1);
    }

    #[test]
    fn identifier_at_eof_includes_last_codepoint() {
        assert_eq!(len_of(b"foo"), 3);
        assert_eq!(len_of(b"x"), 1);
        // Multibyte final codepoint: 'é' is 2 bytes.
        assert_eq!(len_of("aé".as_bytes()), 3);
    }

    #[test]
    fn private_names() {
        assert_eq!(len_of(b"#"), 1);
        assert_eq!(len_of(b"#foo = 1"), 4);
        assert_eq!(len_of(b"#foo"), 4);
    }

    #[test]
    fn bracketed_escape_does_not_swallow_terminator() {
        // `a\u{41}` is 7 bytes; the `.` must terminate the range.
        assert_eq!(len_of(b"a\\u{41}.x"), 7);
        assert_eq!(len_of(b"a\\u{41} = 1"), 7);
    }

    #[test]
    fn leading_bracketed_escape() {
        assert_eq!(len_of(b"\\u{61}bc = 1"), 8);
        assert_eq!(len_of(b"\\u{61}"), 6);
    }

    #[test]
    fn non_identifier_start() {
        assert_eq!(len_of(b"1abc"), 0);
        assert_eq!(len_of(b" foo"), 0);
    }
}

#[cfg(test)]
mod location_tests {
    use super::*;

    #[test]
    fn a_location_outlives_the_path_of_its_source() {
        let text = b"dir/file.yaml".to_vec();
        let namespace = b"virtual".to_vec();
        let source = Source {
            path: bun_paths::fs::Path::init_with_namespace(text.as_slice(), namespace.as_slice()),
            contents: Cow::Borrowed(b"a: [1, 2\n"),
            ..Default::default()
        };

        let mut log = Log::init();
        log.add_error(Some(&source), Loc { start: 3 }, b"with a range");
        log.add_error(Some(&source), Loc::EMPTY, b"without a range");
        let note = range_data(Some(&source), Range::NONE, b"a note");
        drop(source);
        drop(text);
        drop(namespace);

        let lines: Vec<i32> = log
            .msgs
            .get_mut()
            .iter()
            .map(|msg| &msg.data)
            .chain([&note])
            .map(|data| {
                let location = data.location.as_ref().unwrap();
                assert_eq!(&*location.file, b"dir/file.yaml");
                assert_eq!(&*location.namespace, b"virtual");
                location.line
            })
            .collect();
        assert_eq!(lines, [1, -1, -1]);
    }
}

#[cfg(test)]
mod log_tests {
    use super::*;

    fn add(log: &Log, text: &'static [u8]) {
        log.add_error(None, Loc::EMPTY, text);
    }

    fn contents(log: &Log) -> (u32, Vec<u8>) {
        let text = |msgs: &mut Vec<Msg>| msgs.iter().map(|msg| msg.data.text[0]).collect();
        (log.errors.get(), log.msgs.with_taken(text))
    }

    #[test]
    fn scopes_nest() {
        let (log, other) = (Log::default(), Log::default());
        let level = log.level.get();
        other.level.set(Level::Verbose);
        add(&log, b"a");
        add(&other, b"b");

        let scope = log.set_for_scope(Log::default());
        add(&log, b"c");
        log.redirect_to(&other, || {
            assert_eq!(contents(&log), (1, b"b".to_vec()));
            assert_eq!(log.level.get(), Level::Verbose);
            add(&other, b"g");
            add(&log, b"d");
            let _discarded = log.set_for_scope(Log::default());
            add(&log, b"e");
        });
        log.redirect_to(&log, || add(&log, b"f"));

        assert_eq!(contents(&scope.end()), (2, b"cf".to_vec()));
        assert_eq!(contents(&other), (3, b"bdg".to_vec()));
        assert_eq!(other.level.get(), Level::Verbose);
        assert_eq!(contents(&log), (1, b"a".to_vec()));
        assert_eq!(log.level.get(), level);
    }

    #[test]
    fn reentrant_add_is_kept() {
        let log = Log::default();
        add(&log, b"a");
        log.msgs.with_taken(|_| add(&log, b"b"));
        log.append_to(&log);
        assert_eq!(contents(&log), (2, b"ab".to_vec()));
    }
}

#[cfg(test)]
mod line_column_tracker_tests {
    use super::*;

    /// The position of the `Loc` at `at`, from a scan from byte 0 and from `tracker`.
    fn locate(
        source: &Source,
        tracker: &mut LineColumnTracker,
        at: usize,
    ) -> (ErrorPosition, ErrorPosition) {
        let offset = error_stop_offset(source.contents(), usize2loc(at));
        (
            source.init_error_position(offset),
            tracker.error_position(source, offset),
        )
    }

    fn check_corpus_entry(contents: &[u8]) {
        let source = Source::init_path_string(b"tracker-test.js" as &[u8], contents);
        let len = contents.len();

        // Non-decreasing offsets (the parser/lexer pattern): every result must
        // match a from-scratch scan.
        let mut tracker = LineColumnTracker::default();
        for offset in 0..=len + 1 {
            let (expected, got) = locate(&source, &mut tracker, offset);
            assert!(
                got.column_count >= 1,
                "column 0 at offset {offset} of {contents:?}"
            );
            assert_eq!(
                (
                    expected.line_start,
                    expected.line_end,
                    expected.line_count,
                    expected.column_count
                ),
                (
                    got.line_start,
                    got.line_end,
                    got.line_count,
                    got.column_count
                ),
                "forward scan diverged at offset {offset} of {contents:?}"
            );
        }

        // Repeated, backwards, and strided offsets against a reused tracker.
        let mut tracker = LineColumnTracker::default();
        let mut offsets: Vec<usize> = (0..len.max(1)).step_by(3).collect();
        offsets.extend((0..len.max(1)).rev().step_by(7));
        offsets.extend([0, len.max(1) - 1, 0, len / 2, len / 2]);
        for offset in offsets {
            let (expected, got) = locate(&source, &mut tracker, offset);
            assert_eq!(
                (
                    expected.line_start,
                    expected.line_end,
                    expected.line_count,
                    expected.column_count
                ),
                (
                    got.line_start,
                    got.line_end,
                    got.line_count,
                    got.column_count
                ),
                "mixed-order scan diverged at offset {offset} of {contents:?}"
            );
        }
    }

    #[test]
    fn line_column_tracker_matches_full_scan() {
        let corpus: &[&[u8]] = &[
            b"",
            b"x",
            b"hello world, no newline at all but a reasonably long single line of text",
            b"line one\nline two\nline three\n",
            b"crlf one\r\ncrlf two\r\nno trailing",
            b"lone\rcarriage\rreturns\r",
            b"\n\n\n\n",
            b"\r\n\r\n\r\r\n\n",
            "unicode \u{2028} separator \u{2029} and emoji \u{1F600}\u{1F600} plus \u{00E9}\u{4E2D}\u{6587}\nsecond line \u{00E9}\n".as_bytes(),
            b"mixed\ninvalid \xff\xfe bytes \x80 here\r\nlast line",
            b"[{\"\":[{\"\":[{\"\":[{\"\":[{\"\":[{\"\":[{\"\":[{\"\":[{\"\":[{\"\":",
            b"crlf\r\nend\r\n",
            b"cr crlf\r\r\n",
            "ls end\u{2028}".as_bytes(),
            "2 bytes \u{00E9}".as_bytes(),
            "3 bytes \u{4E2D}".as_bytes(),
            "4 bytes \u{1F600}".as_bytes(),
            b"cut short \xE4\xB8A",
            b"\xF0\x9F\xE4\xB8\xAD",
            b"lone lead \xC3",
        ];
        for contents in corpus {
            check_corpus_entry(contents);
        }
    }

    #[test]
    fn line_column_tracker_interleaved_diagnostic_streams_match_full_scan() {
        let statement = b"try {} catch ([a,a,a,a,a,a,a,a,a,a,a,a, `]) {}\n";
        // Every lookup below re-scans from an earlier line, so cost grows with
        // the square of the statement count; under Miri 4 statements still
        // interleave forward and backward jumps across lines at ~1/9 the work.
        let statements: usize = if cfg!(miri) { 4 } else { 12 };
        let mut contents = Vec::new();
        for _ in 0..statements {
            contents.extend_from_slice(statement);
        }
        let source = Source::init_path_string(b"tracker-test.js" as &[u8], contents.as_slice());

        let mut offsets = Vec::new();
        for statement_index in 0..statements {
            let start = statement_index * statement.len();
            let first_binding = start + 15;
            offsets.push(start + statement.len() - 6);
            for duplicate in 1..12usize {
                offsets.push(first_binding);
                offsets.push(first_binding + duplicate * 2);
            }
        }

        let mut tracker = LineColumnTracker::default();
        for offset in offsets {
            let (expected, got) = locate(&source, &mut tracker, offset);
            assert_eq!(
                (
                    expected.line_start,
                    expected.line_end,
                    expected.line_count,
                    expected.column_count
                ),
                (
                    got.line_start,
                    got.line_end,
                    got.line_count,
                    got.column_count
                ),
                "interleaved scan diverged at offset {offset}"
            );
        }
    }

    #[test]
    fn line_column_tracker_resets_for_a_different_source() {
        let a = Source::init_path_string(b"a.js" as &[u8], b"first\nsource\nhere" as &[u8]);
        let b = Source::init_path_string(
            b"b.js" as &[u8],
            b"a totally different\r\nsecond source\r\nwith more lines\r\n" as &[u8],
        );

        let mut tracker = LineColumnTracker::default();
        for (source, offset) in [
            (&a, 8usize),
            (&b, 30),
            (&a, 10),
            (&b, 40),
            (&b, 45),
            (&a, 2),
        ] {
            let (expected, got) = locate(source, &mut tracker, offset);
            assert_eq!(
                (
                    expected.line_start,
                    expected.line_end,
                    expected.line_count,
                    expected.column_count
                ),
                (
                    got.line_start,
                    got.line_end,
                    got.line_count,
                    got.column_count
                ),
                "diverged at offset {offset} of {:?}",
                bstr::BStr::new(source.contents())
            );
        }
    }

    #[test]
    fn error_position_counts_utf16_columns() {
        // `]` sits at UTF-16 unit index 18 (1-based col 19); the two U+1F600
        // take two UTF-16 units each. Previously columns counted codepoints
        // and this returned 17.
        let src = "const a = \"\u{1F600}\u{1F600}\"; ]".as_bytes();
        let source = Source::init_path_string(b"t.js" as &[u8], src);
        let pos = source.init_error_position(src.len() - 1);
        assert_eq!(pos.column_count, 19);

        // BMP-only control: `é` is one UTF-16 unit, so astral vs BMP lines
        // with the same layout must agree.
        let bmp = "const a = \"\u{00E9}\u{00E9}\u{00E9}\u{00E9}\"; ]".as_bytes();
        let bmp_source = Source::init_path_string(b"t.js" as &[u8], bmp);
        let bmp_pos = bmp_source.init_error_position(bmp.len() - 1);
        assert_eq!(bmp_pos.column_count, 19);
    }

    /// The line, column and line text that a diagnostic at `at` reports.
    fn located(contents: &[u8], at: usize) -> (i32, i32, bstr::BString) {
        let source = Source::init_path_string(b"t.js" as &[u8], contents);
        let range = Range {
            loc: usize2loc(at),
            len: 0,
        };
        let location = Location::init_or_null(Some(&source), range).unwrap();
        (
            location.line,
            location.column,
            location.line_text.unwrap().into_vec().into(),
        )
    }

    #[test]
    fn crlf_and_lone_cr_are_located_like_lf() {
        let sources = [
            "a;\nf(",
            "a;\nf(\n",
            "a;\nf(\n\n",
            "\n\nf(a,\n",
            "s = '\u{00E9}\u{4E2D}\u{1F600}';\n];\n",
        ];
        for lf in sources.map(str::as_bytes) {
            let crlf = bun_core::strings::replace_owned(lf, b"\n", b"\r\n");
            let cr = bun_core::strings::replace_owned(lf, b"\n", b"\r");
            let source = bstr::BStr::new(lf);
            let mut line_breaks_before = 0;
            // Through `lf.len()`, the `Loc` of an error at the end of the file.
            for at in 0..=lf.len() {
                let expected = located(lf, at);
                let in_crlf = at + line_breaks_before;
                assert_eq!(
                    located(&cr, at),
                    expected,
                    "lone CR, Loc {at} of {source:?}"
                );
                assert_eq!(
                    located(&crlf, in_crlf),
                    expected,
                    "CR LF, Loc {at} of {source:?}"
                );
                if lf.get(at) == Some(&b'\n') {
                    assert_eq!(
                        located(&crlf, in_crlf + 1),
                        expected,
                        "the LF of a CR LF pair, Loc {at} of {source:?}"
                    );
                    line_breaks_before += 1;
                }
            }
        }
    }

    #[test]
    fn a_loc_inside_a_unit_is_located_at_its_first_byte() {
        // As after a final `\n`, the end of the file is the end of the last line.
        let separator = "const port = 3000;\nfunction start() {\u{2028}".as_bytes();
        assert_eq!(
            located(separator, separator.len()),
            (2, 19, "function start() {".into())
        );

        // With no final line break it is the last character.
        let cjk = "foo(\u{4E2D}".as_bytes();
        assert_eq!(located(cjk, cjk.len()), (1, 5, "foo(\u{4E2D}".into()));

        let text = "f(\u{00E9}\u{4E2D}\u{1F600})".as_bytes();
        for (first, len) in [(2, 2), (4, 3), (7, 4)] {
            for inside in first + 1..first + len {
                assert_eq!(located(text, inside), located(text, first), "Loc {inside}");
            }
        }

        // No sequence holds these continuation bytes, so each has a column of its own.
        let stray = b"a\x80\x80b";
        assert_eq!([1, 2, 3].map(|at| located(stray, at).1), [2, 3, 4]);
    }

    /// The bytes `tracker` scans for every `Loc` of `contents` in order, and its scans from byte 0.
    fn scan_cost(contents: &[u8]) -> (usize, usize) {
        let source = Source::init_path_string(b"tracker-test.js" as &[u8], contents);
        let mut tracker = LineColumnTracker::default();
        let (mut scanned, mut rescans) = (0, 0);
        for at in 0..=contents.len() {
            let offset = error_stop_offset(contents, usize2loc(at));
            let before: usize = tracker.cursors.iter().map(|cursor| cursor.offset).sum();
            tracker.error_position(&source, offset);
            if tracker.cursors.iter().any(|cursor| cursor.offset == offset) {
                let after: usize = tracker.cursors.iter().map(|cursor| cursor.offset).sum();
                scanned += after - before;
            } else {
                scanned += offset;
                rescans += 1;
            }
        }
        (scanned, rescans)
    }

    #[test]
    fn locs_in_order_are_located_in_one_pass() {
        let crlf = b"const a = 1;\r\n".repeat(32);
        assert_eq!(scan_cost(&crlf), (crlf.len() - b"\r\n".len(), 0));
        let cjk = "\u{4E2D}".repeat(32).into_bytes();
        assert_eq!(scan_cost(&cjk), (cjk.len() - "\u{4E2D}".len(), 0));
    }
}
