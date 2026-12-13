use core::ffi::c_void;
use core::fmt;
use std::borrow::Cow;

use crate::Ordinal;
use crate::internal_source_map::ObjectBrace;

use crate::mapping;
use crate::vlq::VLQ;
use crate::{
    BundledSource, InternalSourceMap, Mapping, ParseUrl, ParseUrlResultHint, SourceMapLoadHint,
    SourceProvider,
};

/// ParsedSourceMap can be acquired by different threads via the thread-safe
/// source map store (SavedSourceMap), so the reference count must be thread-safe.
pub struct ParsedSourceMap {
    pub mappings: mapping::List,
    /// Set when this map's mappings are backed by an InternalSourceMap blob
    /// instead of a materialized `Mapping.List`.
    internal: Option<Cow<'static, [u8]>>,

    /// If this is empty, this implies that the source code is a single file
    /// transpiled on-demand. If there are items, then it means this is a file
    /// loaded without transpilation but with external sources. This array
    /// maps `source_index` to the correct filename.
    pub external_source_names: Box<[Box<[u8]>]>,
    /// In order to load source contents from a source-map after the fact,
    /// a handle to the underlying source provider is stored, along with a
    /// load hint recording whether the map is known to be inline or external.
    ///
    /// Source contents are large, we don't preserve them in memory once they
    /// are decoded. This has
    /// the downside of repeatedly re-decoding sourcemaps if multiple errors
    /// are emitted (specifically with Bun.inspect / unhandled; the ones that
    /// rely on source contents)
    ///
    /// For a bundled file this shares the text of the module, with an inline map in it, which
    /// `memory_cost()` does not count.
    pub underlying_provider: SourceContentPtr,

    /// Set for a map of the standalone module graph: what its source code is read from.
    pub standalone_module_graph: Option<&'static crate::SerializedSourceMap::Loaded>,
}

impl Default for ParsedSourceMap {
    fn default() -> Self {
        Self {
            mappings: mapping::List::default(),
            internal: None,
            external_source_names: Box::default(),
            underlying_provider: SourceContentPtr::NONE,
            standalone_module_graph: None,
        }
    }
}

/// Type-erased `get_source_map` dispatch for a provider handle stored in a
/// [`SourceContentPtr`]: one monomorphization of [`erased_get_source_map`]
/// per [`SourceProvider`] impl. The handle round-trips as a plain pointer
/// without this module naming any concrete provider type.
type ErasedGetSourceMap = unsafe fn(
    provider: *mut c_void,
    source_filename: &[u8],
    load_hint: SourceMapLoadHint,
    result: ParseUrlResultHint,
) -> Option<ParseUrl>;

/// # Safety
/// `provider` must be the pointer packed by
/// [`AnySourceProvider::new`] for the same `P`, still live.
unsafe fn erased_get_source_map<P: SourceProvider>(
    provider: *mut c_void,
    source_filename: &[u8],
    load_hint: SourceMapLoadHint,
    result: ParseUrlResultHint,
) -> Option<ParseUrl> {
    // SAFETY: caller contract — `provider` originates from
    // `AnySourceProvider::new::<P>`, so it is a live
    // `*const P` for the duration of this call.
    let provider = unsafe { &*provider.cast::<P>() };
    crate::get_source_map_impl(provider, source_filename, load_hint, result)
}

/// A source provider, in a [`SourceContentPtr`] or in an entry of `bun_jsc::SavedSourceMap`.
#[derive(Clone)]
pub enum AnySourceProvider {
    Bundled(BundledSource),
    /// Of a higher tier: the raw FFI handle plus the `get_source_map`
    /// dispatch monomorphized for its concrete type.
    Erased {
        ptr: *mut c_void,
        get_source_map: ErasedGetSourceMap,
    },
}

// SAFETY: of `Bundled`, see there. An erased provider is only read.
// FIXME: those are of a dev server or bake. A `Thread` can still read one while the VM's own thread destroys it.
unsafe impl Send for AnySourceProvider {}
// SAFETY: as above.
unsafe impl Sync for AnySourceProvider {}

impl AnySourceProvider {
    /// Erases a provider handle. Like [`SourceContentPtr::from_source_provider`],
    /// `p` must stay live for as long as the returned value (or any copy of
    /// it) is dispatched through.
    pub fn new<P: SourceProvider>(p: *const P) -> AnySourceProvider {
        AnySourceProvider::Erased {
            ptr: p.cast_mut().cast::<c_void>(),
            get_source_map: erased_get_source_map::<P>,
        }
    }

    /// Whether both are of one registration. Another provider can have the address of one that is gone, but not its text, which this owns.
    pub fn is_same(&self, other: &AnySourceProvider) -> bool {
        self.ptr() == other.ptr()
            && match (self, other) {
                (AnySourceProvider::Bundled(a), AnySourceProvider::Bundled(b)) => a.has_text_of(b),
                (AnySourceProvider::Erased { .. }, AnySourceProvider::Erased { .. }) => true,
                _ => false,
            }
    }

    /// Only to compare: the provider can be gone.
    pub fn ptr(&self) -> *mut c_void {
        match self {
            AnySourceProvider::Bundled(source) => source.provider().cast_mut().cast::<c_void>(),
            AnySourceProvider::Erased { ptr, .. } => *ptr,
        }
    }

    pub fn get_source_map(
        &self,
        source_filename: &[u8],
        load_hint: SourceMapLoadHint,
        result: ParseUrlResultHint,
    ) -> Option<ParseUrl> {
        match self {
            AnySourceProvider::Bundled(source) => {
                crate::get_source_map_impl(source, source_filename, load_hint, result)
            }
            AnySourceProvider::Erased {
                ptr,
                get_source_map,
            } => {
                // SAFETY: `ptr` and `get_source_map` were packed together by
                // `AnySourceProvider::new`, whose caller keeps the provider
                // alive. See the FIXME above.
                unsafe { get_source_map(*ptr, source_filename, load_hint, result) }
            }
        }
    }
}

/// A provider and a load hint.
pub struct SourceContentPtr {
    provider: Option<AnySourceProvider>,
    load_hint: SourceMapLoadHint,
}

impl SourceContentPtr {
    pub(crate) const NONE: SourceContentPtr = SourceContentPtr {
        provider: None,
        load_hint: SourceMapLoadHint::None,
    };

    #[inline]
    pub(crate) fn load_hint(&self) -> SourceMapLoadHint {
        self.load_hint
    }

    #[inline]
    pub(crate) fn set_load_hint(&mut self, hint: SourceMapLoadHint) {
        self.load_hint = hint;
    }

    pub(crate) fn new(provider: AnySourceProvider) -> SourceContentPtr {
        SourceContentPtr {
            provider: Some(provider),
            load_hint: SourceMapLoadHint::None,
        }
    }

    /// Pack a provider handle, as [`AnySourceProvider::new`] does.
    pub fn from_source_provider<P: SourceProvider>(p: *const P) -> SourceContentPtr {
        Self::new(AnySourceProvider::new(p))
    }

    pub fn provider(&self) -> Option<&AnySourceProvider> {
        self.provider.as_ref()
    }
}

impl ParsedSourceMap {
    /// Construct a `ParsedSourceMap` whose mappings are backed by an
    /// `InternalSourceMap` blob (e.g. one embedded in a `bun build --compile`
    /// executable's standalone module graph) instead of a materialized
    /// `mapping::List`.
    pub fn from_internal(blob: Cow<'static, [u8]>) -> Self {
        Self {
            internal: Some(blob),
            ..Default::default()
        }
    }

    fn internal(&self) -> Option<InternalSourceMap<'_>> {
        InternalSourceMap::new(self.internal.as_deref()?)
    }

    pub fn is_external(&self) -> bool {
        !self.external_source_names.is_empty()
    }

    pub fn find_mapping(&self, line: Ordinal, column: Ordinal) -> Option<Mapping> {
        if let Some(ism) = self.internal() {
            return ism.find(line, column);
        }
        self.mappings.find(line, column)
    }

    /// Every mapping, in generated order.
    pub fn for_each_mapping(&self, mut each: impl FnMut(Mapping)) {
        if let Some(ism) = self.internal() {
            return ism.for_each(each);
        }
        let (generated, original, source_index) = (
            self.mappings.generated(),
            self.mappings.original(),
            self.mappings.source_index(),
        );
        for i in 0..generated.len() {
            each(Mapping {
                generated: generated[i],
                original: original[i],
                source_index: source_index[i],
                name_index: -1,
            });
        }
    }

    /// The mappings of the braces of object literals, if the printer marked them.
    pub fn for_each_object_brace(&self, each: impl FnMut(ObjectBrace)) {
        if let Some(ism) = self.internal() {
            ism.for_each_object_brace(each);
        }
    }

    pub fn memory_cost(&self) -> usize {
        let mappings_cost = if let Some(blob) = &self.internal {
            blob.len()
        } else {
            self.mappings.memory_cost()
        };
        core::mem::size_of::<ParsedSourceMap>()
            + mappings_cost
            + self.external_source_names.len() * core::mem::size_of::<Box<[u8]>>()
    }

    pub(crate) fn write_vlqs<W: bun_io::Write + ?Sized>(
        &self,
        writer: &mut W,
    ) -> bun_io::Result<()> {
        if let Some(ism) = self.internal() {
            let mut buf = bun_core::MutableString::init_empty();
            ism.append_vlq_to(&mut buf);
            writer.write_all(buf.list.as_slice())?;
            return Ok(());
        }
        let mut last_col: i32 = 0;
        let mut last_src: i32 = 0;
        let mut last_ol: i32 = 0;
        let mut last_oc: i32 = 0;
        let mut current_line: i32 = 0;
        debug_assert_eq!(
            self.mappings.generated().len(),
            self.mappings.original().len()
        );
        debug_assert_eq!(
            self.mappings.generated().len(),
            self.mappings.source_index().len()
        );
        for (i, ((gn, orig), source_index)) in self
            .mappings
            .generated()
            .iter()
            .zip(self.mappings.original())
            .zip(self.mappings.source_index())
            .enumerate()
        {
            if current_line != gn.lines.zero_based() {
                debug_assert!(gn.lines.zero_based() > current_line);
                let inc = gn.lines.zero_based() - current_line;
                writer.splat_byte_all(b';', usize::try_from(inc).expect("int cast"))?;
                current_line = gn.lines.zero_based();
                last_col = 0;
            } else if i != 0 {
                writer.write_byte(b',')?;
            }
            writer.write_all(VLQ::encode(gn.columns.zero_based() - last_col).slice())?;
            last_col = gn.columns.zero_based();
            writer.write_all(VLQ::encode(*source_index - last_src).slice())?;
            last_src = *source_index;
            writer.write_all(VLQ::encode(orig.lines.zero_based() - last_ol).slice())?;
            last_ol = orig.lines.zero_based();
            writer.write_all(VLQ::encode(orig.columns.zero_based() - last_oc).slice())?;
            last_oc = orig.columns.zero_based();
        }
        Ok(())
    }

    pub fn format_vlqs(&self) -> VlqsFmt<'_> {
        VlqsFmt(self)
    }
}

pub struct VlqsFmt<'a>(&'a ParsedSourceMap);

impl<'a> fmt::Display for VlqsFmt<'a> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let mut adapter = bun_io::FmtAdapter::new(f);
        self.0.write_vlqs(&mut adapter).map_err(|_| fmt::Error)
    }
}
