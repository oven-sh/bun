use core::fmt;
use std::borrow::Cow;
use std::sync::Arc;

use crate::Ordinal;
use crate::internal_source_map::ObjectBrace;

use crate::mapping;
use crate::vlq::VLQ;
use crate::{InternalSourceMap, Mapping, RegisteredSource, SourceMapLoadHint};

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

/// A source and a load hint.
pub struct SourceContentPtr {
    provider: Option<Arc<RegisteredSource>>,
    load_hint: SourceMapLoadHint,
}

impl SourceContentPtr {
    pub(crate) const NONE: SourceContentPtr = SourceContentPtr {
        provider: None,
        load_hint: SourceMapLoadHint::None,
    };

    pub(crate) fn new(
        provider: Arc<RegisteredSource>,
        load_hint: SourceMapLoadHint,
    ) -> SourceContentPtr {
        SourceContentPtr {
            provider: Some(provider),
            load_hint,
        }
    }

    #[inline]
    pub(crate) fn load_hint(&self) -> SourceMapLoadHint {
        self.load_hint
    }

    pub fn provider(&self) -> Option<&Arc<RegisteredSource>> {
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
