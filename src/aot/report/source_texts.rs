use bun_core::strings;
use bun_sema::atom::Atom;
use bun_sema::erasure::PackedTypeRanges;
use bun_sema::messages::Category;
use bun_sema::util::fx_hash;
use bun_sema_driver::{self as driver, TextLocator};
use rustc_hash::{FxHashMap, FxHashSet};

use super::outline::{Change, Outline, Site, Slot};
use crate::diagnostics::{SourcePosition, new_driver_diagnostic};
use crate::engine::Position;
use crate::ir::StringTable;
use crate::ir::ids::{FunctionId, Id, LayoutId, ModuleId};
use crate::ir::parallel::InParallel;
use crate::load::read_file_bytes;
use crate::lower::AppendedText;
use std::cell::UnsafeCell;
use std::ops::Range;
use std::sync::{Arc, OnceLock};

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub enum ModuleOrigin {
    Program,
    Dependency,
    Runtime,
}

enum Text {
    Kept(Box<[u8]>),
    OnDisk {
        path_on_disk: Box<[u8]>,
        len: usize,
        hash: u64,
        read_again: OnceLock<Option<Box<[u8]>>>,
    },
}

/// The function sources of many modules in one block, which goes back to the system as soon as the engine has them.
#[derive(Default)]
pub struct FunctionSources(UnsafeCell<Box<[u8]>>);

// SAFETY: it only changes in `release`.
unsafe impl Sync for FunctionSources {}
// SAFETY: as a box of bytes.
unsafe impl Send for FunctionSources {}

impl FunctionSources {
    pub fn new(sources: Box<[u8]>) -> FunctionSources {
        FunctionSources(UnsafeCell::new(sources))
    }

    fn get(&self) -> &[u8] {
        // SAFETY: nothing reads them during `release`.
        unsafe { &*self.0.get() }
    }

    /// # Safety
    ///
    /// No other thread uses them, and nothing borrows them.
    unsafe fn release(&self) {
        // SAFETY: the caller's promise.
        unsafe { *self.0.get() = Box::default() };
    }
}

pub struct ModuleSource {
    pub path: Box<[u8]>,
    text: Text,
    erased_type_ranges: Option<PackedTypeRanges>,
    function_source: Option<(Arc<FunctionSources>, Range<usize>)>,
    origin: ModuleOrigin,
    package_name: Option<Box<[u8]>>,
    appended_texts: Vec<AppendedText>,
}

impl ModuleSource {
    pub fn new(path: &[u8], text: &[u8]) -> ModuleSource {
        ModuleSource {
            path: path.into(),
            text: Text::Kept(text.into()),
            erased_type_ranges: None,
            function_source: None,
            origin: ModuleOrigin::Program,
            package_name: None,
            appended_texts: Vec::new(),
        }
    }

    pub fn new_on_disk(path: &[u8], path_on_disk: &[u8], text: &[u8]) -> ModuleSource {
        ModuleSource {
            text: Text::OnDisk {
                path_on_disk: path_on_disk.into(),
                len: text.len(),
                hash: StringTable::hash_of(text),
                read_again: OnceLock::new(),
            },
            ..ModuleSource::new(path, &[])
        }
    }

    pub fn with_function_source(self, erased_type_ranges: Option<PackedTypeRanges>) -> Self {
        ModuleSource {
            erased_type_ranges,
            ..self
        }
    }

    /// Its function source is `part` of `sources`.
    pub fn with_function_source_in(
        self,
        sources: &Arc<FunctionSources>,
        part: Range<usize>,
    ) -> Self {
        debug_assert_eq!(part.len(), self.function_source_len());
        ModuleSource {
            function_source: Some((Arc::clone(sources), part)),
            ..self
        }
    }

    pub fn with_origin(self, origin: ModuleOrigin) -> Self {
        ModuleSource { origin, ..self }
    }

    pub fn with_package_name(self, package_name: Option<Box<[u8]>>) -> Self {
        ModuleSource {
            package_name,
            ..self
        }
    }

    pub fn origin(&self) -> ModuleOrigin {
        self.origin
    }

    pub fn len(&self) -> usize {
        match &self.text {
            Text::Kept(text) => text.len(),
            Text::OnDisk { len, .. } => *len,
        }
    }

    fn kept_len(&self) -> usize {
        match &self.text {
            Text::Kept(text) => text.len(),
            Text::OnDisk { read_again, .. } => {
                let text = read_again.get().and_then(Option::as_ref);
                text.map_or(0, |text| text.len())
            }
        }
    }

    pub fn function_source_len(&self) -> usize {
        let types = self.erased_type_ranges.as_ref();
        types.map_or(0, |types| types.kept_len(self.len()))
    }

    /// Nothing if it lies in no `FunctionSources`, or in one that is released.
    pub fn held_function_source(&self) -> Option<&[u8]> {
        let (sources, part) = self.function_source.as_ref()?;
        sources.get().get(part.clone())
    }

    pub fn copy_function_source_to(&self, destination: &mut [u8]) {
        if let Some(held) = self.held_function_source() {
            destination.copy_from_slice(held);
            return;
        }
        if self.erased_type_ranges.is_some()
            && let Some(text) = self.text()
        {
            self.remove_types_from(text, destination);
        }
    }

    /// `text` is the module's.
    pub fn remove_types_from(&self, text: &[u8], destination: &mut [u8]) {
        if let Some(types) = &self.erased_type_ranges {
            types.remove_from(text, destination);
        }
    }

    pub fn function_source(&self) -> Vec<u8> {
        let mut text = vec![0; self.function_source_len()];
        self.copy_function_source_to(&mut text);
        text
    }

    pub fn text(&self) -> Option<&[u8]> {
        match &self.text {
            Text::Kept(text) => Some(text),
            Text::OnDisk {
                path_on_disk,
                len,
                hash,
                read_again,
            } => {
                let is_as_compiled =
                    |text: &Vec<u8>| text.len() == *len && StringTable::hash_of(text) == *hash;
                let read = || Some(read_file_bytes(path_on_disk).filter(is_as_compiled)?.into());
                read_again.get_or_init(read).as_deref()
            }
        }
    }
}

#[derive(Default)]
pub struct SourceTexts {
    modules: Vec<Option<ModuleSource>>,
    function_sources: Arc<FunctionSources>,
    written_names: Vec<u8>,
    module_bodies: Vec<FunctionId>,
    outlines: Vec<Option<Outline>>,
    layout_modules: Vec<Option<ModuleId>>,
    class_origins: FxHashMap<Box<[u8]>, Option<ModuleOrigin>>,
    field_names: FxHashSet<Box<[u8]>>,
    hashes_of_own_fields: FxHashSet<u64>,
    calls_by_name: OnceLock<FxHashMap<Atom, Vec<(ModuleId, Site)>>>,
    changes_by_slot: OnceLock<FxHashMap<Slot, Vec<(ModuleId, Change)>>>,
}

fn hash_of_field(class: &[u8], layout: Option<usize>, field: &[u8]) -> u64 {
    fx_hash(&(class, layout.filter(|_| class.is_empty()), field))
}

impl SourceTexts {
    pub fn new(modules: Vec<Option<ModuleSource>>) -> SourceTexts {
        SourceTexts {
            modules,
            function_sources: Arc::default(),
            written_names: Vec::new(),
            module_bodies: Vec::new(),
            outlines: Vec::new(),
            layout_modules: Vec::new(),
            class_origins: FxHashMap::default(),
            field_names: FxHashSet::default(),
            hashes_of_own_fields: FxHashSet::default(),
            calls_by_name: OnceLock::new(),
            changes_by_slot: OnceLock::new(),
        }
    }

    pub fn with_function_sources(self, function_sources: Arc<FunctionSources>) -> SourceTexts {
        SourceTexts {
            function_sources,
            ..self
        }
    }

    /// # Safety
    ///
    /// No other thread uses the function sources, and nothing borrows one.
    pub unsafe fn release_function_sources(&self) {
        // SAFETY: the caller's promise.
        unsafe { self.function_sources.release() };
    }

    pub fn set_written_names(&mut self, names: Vec<u8>) {
        self.written_names = names;
    }

    pub fn written_names(&self) -> FxHashMap<&[u8], &[u8]> {
        let mut parts = strings::split(&self.written_names, b"\0");
        core::iter::from_fn(|| Some((parts.next()?, parts.next()?))).collect()
    }

    pub fn set_module_bodies(&mut self, bodies: Vec<FunctionId>) {
        debug_assert!(bodies.is_sorted());
        self.module_bodies = bodies;
    }

    pub fn is_module_body(&self, function: FunctionId) -> bool {
        self.module_bodies.binary_search(&function).is_ok()
    }

    pub fn set_appended_texts(&mut self, module: ModuleId, texts: Vec<AppendedText>) {
        if let Some(Some(source)) = self.modules.get_mut(module.index()) {
            source.appended_texts = texts;
        }
    }

    /// Where the file has what the compiler has read at `position`.
    pub(super) fn written_position(&self, position: Position) -> Position {
        let source = self.get(position.module);
        let (mut texts, mut offset) = (
            source.map_or(&[][..], |it| &it.appended_texts),
            position.offset,
        );
        while let [before @ .., text] = &texts[..texts.partition_point(|it| it.start <= offset)] {
            let inside = if text.is_copy { offset - text.start } else { 0 };
            (texts, offset) = (before, text.written_at + inside);
        }
        Position { offset, ..position }
    }

    /// One for each module.
    pub fn set_outlines(
        &mut self,
        mut outlines: Vec<Option<Outline>>,
        in_parallel: InParallel<'_>,
    ) {
        Outline::link(&mut outlines, in_parallel);
        self.outlines = outlines;
    }

    pub(super) fn outline(&self, module: ModuleId) -> Option<&Outline> {
        self.outlines.get(module.index())?.as_ref()
    }

    pub(super) fn calls_of(&self, name: Atom) -> &[(ModuleId, Site)] {
        let calls = self.calls_by_name.get_or_init(|| {
            let mut calls: FxHashMap<_, Vec<_>> = FxHashMap::default();
            for (index, outline) in self.outlines.iter().enumerate() {
                let module = ModuleId::new(index);
                for &(site, name) in outline.iter().flat_map(Outline::names_called) {
                    calls.entry(name).or_default().push((module, site));
                }
            }
            calls
        });
        calls.get(&name).map_or(&[], |it| it)
    }

    pub(super) fn changes_of(&self, slot: Slot) -> &[(ModuleId, Change)] {
        let changes = self.changes_by_slot.get_or_init(|| {
            let mut changes: FxHashMap<_, Vec<_>> = FxHashMap::default();
            for (module, outline) in self.outlines_of_program() {
                for &(slot, change) in outline.changes() {
                    changes.entry(slot).or_default().push((module, change));
                }
            }
            changes
        });
        changes.get(&slot).map_or(&[], |it| it)
    }

    pub(super) fn have_evaluated_text(&self) -> bool {
        (self.outlines.iter().flatten()).any(Outline::has_evaluated_text)
    }

    pub(super) fn outlines_of_program(&self) -> impl Iterator<Item = (ModuleId, &Outline)> {
        let outlines = self.outlines.iter().enumerate();
        let outlines = outlines.filter_map(|it| Some((ModuleId::new(it.0), it.1.as_ref()?)));
        outlines.filter(|it| self.origin(it.0) == ModuleOrigin::Program)
    }

    /// The layouts come in the order of their ids.
    pub fn add_layout<'a>(
        &mut self,
        name: &[u8],
        module: Option<ModuleId>,
        fields: impl Iterator<Item = &'a [u8]> + Clone,
    ) {
        let origin = module.map(|module| self.origin(module));
        if origin == Some(ModuleOrigin::Program) {
            let layout = Some(self.layout_modules.len());
            let hashes = fields.clone().map(|it| hash_of_field(name, layout, it));
            self.hashes_of_own_fields.extend(hashes);
        }
        self.layout_modules.push(module);
        if !name.is_empty() {
            let shared = self.class_origins.entry(name.into()).or_insert(origin);
            *shared = shared.filter(|_| *shared == origin);
        }
        if origin.is_some_and(|origin| origin != ModuleOrigin::Runtime) {
            self.field_names.extend(fields.map(Box::from));
        }
    }

    pub fn layout_module(&self, layout: LayoutId) -> Option<ModuleId> {
        *self.layout_modules.get(layout.index())?
    }

    pub fn layout_origin(&self, layout: LayoutId) -> Option<ModuleOrigin> {
        Some(self.origin(self.layout_module(layout)?))
    }

    /// Where all the classes of that name come from.
    pub fn class_origin(&self, name: &[u8]) -> Option<ModuleOrigin> {
        *self.class_origins.get(name)?
    }

    pub fn has_foreign_class_named(&self, name: &[u8]) -> bool {
        (self.class_origins.get(name)).is_some_and(|&it| it != Some(ModuleOrigin::Program))
    }

    /// An object of the program or of a package has a field of that name.
    pub fn is_field_name(&self, name: &[u8]) -> bool {
        self.field_names.contains(name)
    }

    pub fn has_field(&self, class: &[u8], layout: Option<LayoutId>, field: &[u8]) -> bool {
        let hash = hash_of_field(class, layout.map(Id::index), field);
        self.hashes_of_own_fields.contains(&hash)
    }

    pub fn get(&self, module: ModuleId) -> Option<&ModuleSource> {
        self.modules.get(module.index())?.as_ref()
    }

    pub fn size_of_texts(&self) -> usize {
        let sources = self.modules.iter().flatten();
        let texts: usize = sources.map(ModuleSource::kept_len).sum();
        texts + self.function_sources.get().len()
    }

    pub fn origin(&self, module: ModuleId) -> ModuleOrigin {
        let source = self.get(module);
        source.map_or(ModuleOrigin::Runtime, ModuleSource::origin)
    }

    pub fn path(&self, module: ModuleId) -> &[u8] {
        match self.get(module) {
            Some(source) => &source.path,
            None => &[],
        }
    }

    pub fn package_name(&self, module: ModuleId) -> Option<&[u8]> {
        self.get(module)?.package_name.as_deref()
    }
}

pub struct ModuleLocator<'t> {
    texts: &'t SourceTexts,
    locators: Vec<Option<TextLocator<'t>>>,
    keeps_to_written_text: bool,
}

impl<'t> ModuleLocator<'t> {
    pub fn new(texts: &'t SourceTexts) -> ModuleLocator<'t> {
        ModuleLocator {
            texts,
            locators: Vec::new(),
            keeps_to_written_text: false,
        }
    }

    /// It finds lines that the files have.
    pub(super) fn of_written_text(texts: &'t SourceTexts) -> ModuleLocator<'t> {
        ModuleLocator {
            keeps_to_written_text: true,
            ..ModuleLocator::new(texts)
        }
    }

    pub(super) fn shown(&self, position: Position) -> Position {
        match self.keeps_to_written_text {
            true => self.texts.written_position(position),
            false => position,
        }
    }

    pub fn locate(
        &mut self,
        position: Position,
        reported: driver::Diagnostic,
    ) -> driver::Diagnostic {
        let Position { module, offset } = self.shown(position);
        match self.locator_of(module) {
            Some(locator) => locator.locate(offset, offset, reported),
            None => reported,
        }
    }

    pub fn position_of(&mut self, position: Position) -> Option<SourcePosition> {
        let (line, column) = self.line_and_column(position)?;
        let source = self.texts.get(position.module)?;
        Some(SourcePosition {
            path: source.path.to_vec(),
            line,
            column,
        })
    }

    pub fn has_text(&self, module: ModuleId) -> bool {
        let source = self.texts.get(module);
        source.and_then(ModuleSource::text).is_some()
    }

    pub fn line(&mut self, position: Position) -> Option<u32> {
        let Position { module, offset } = self.shown(position);
        Some(self.locator_of(module)?.line(offset))
    }

    pub fn line_and_column(&mut self, position: Position) -> Option<(u32, u32)> {
        let Position { module, offset } = self.shown(position);
        Some(self.locator_of(module)?.line_and_column(offset))
    }

    fn locator_of(&mut self, module: ModuleId) -> Option<&TextLocator<'t>> {
        let source = self.texts.get(module)?;
        let text = source.text()?;
        let index = module.index();
        if self.locators.len() <= index {
            self.locators.resize_with(index + 1, || None);
        }
        Some(self.locators[index].get_or_insert_with(|| TextLocator::new(&source.path, text)))
    }

    pub fn source_line(&mut self, position: Position) -> Vec<u8> {
        if !self.has_text(position.module) {
            return Vec::new();
        }
        let unlocated = new_driver_diagnostic(0, Category::Message, Vec::new(), &[]);
        let mut located = self.locate(position, unlocated);
        let index = located.line.saturating_sub(located.source_line) as usize;
        if index < located.source.len() {
            located.source.swap_remove(index)
        } else {
            Vec::new()
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use bstr::BString;
    use bun_sema_driver::host::from_native;

    fn texts() -> SourceTexts {
        let source =
            |path: &str, text: &str| Some(ModuleSource::new(path.as_bytes(), text.as_bytes()));
        SourceTexts::new(vec![
            source("/p/a.ts", "let a;\nconst \u{e9} = call();\n"),
            None,
            source("/p/b.ts", "b();"),
        ])
    }

    fn at(module: usize, offset: u32) -> Position {
        Position {
            module: ModuleId::new(module),
            offset,
        }
    }

    fn line_and_column(locator: &mut ModuleLocator<'_>, position: Position) -> Option<(u32, u32)> {
        let found = locator.position_of(position)?;
        Some((found.line, found.column))
    }

    #[test]
    fn appended_text_is_shown_where_the_file_has_it() {
        let text = b"a;\nb;\n\nevaluated\nnested\ncopy";
        let mut texts = SourceTexts::new(vec![Some(ModuleSource::new(b"/p/a.ts", text))]);
        let appended = [(7, 3, false), (17, 9, false), (24, 0, true)];
        let appended = appended.map(|(start, written_at, is_copy)| AppendedText {
            start,
            written_at,
            is_copy,
        });
        texts.set_appended_texts(ModuleId::new(0), appended.to_vec());
        let mut written = ModuleLocator::of_written_text(&texts);
        let found = [1, 7, 12, 20, 24, 25].map(|it| line_and_column(&mut written, at(0, it)));
        let expected = [(1, 2), (2, 1), (2, 1), (2, 1), (1, 1), (1, 2)];
        assert_eq!(found, expected.map(Some));
        assert_eq!(written.line(at(0, 12)), Some(2));
        assert_eq!(BString::from(written.source_line(at(0, 12))), "b;");
        let mut compiled = ModuleLocator::new(&texts);
        assert_eq!(line_and_column(&mut compiled, at(0, 12)), Some((4, 6)));
    }

    #[test]
    fn new_source_has_program_origin() {
        let source = ModuleSource::new(b"/p/a.ts", b"a;");
        assert_eq!(source.origin(), ModuleOrigin::Program);
    }

    #[test]
    fn builders_keep_what_the_other_set() {
        let types = || Some(PackedTypeRanges::default());
        let origin_last = ModuleSource::new(b"node:fs", b"a;")
            .with_function_source(types())
            .with_origin(ModuleOrigin::Runtime);
        let origin_first = ModuleSource::new(b"node:fs", b"a;")
            .with_origin(ModuleOrigin::Runtime)
            .with_function_source(types());
        for source in [origin_last, origin_first] {
            assert_eq!(source.origin(), ModuleOrigin::Runtime);
            assert_eq!(BString::from(source.function_source()), "a;");
        }
    }

    #[test]
    fn long_text_that_repeats_itself_is_read_back_byte_for_byte() {
        let text = b"const value = call(1, 2, 3);\n".repeat(4096);
        let source = ModuleSource::new(b"/p/long.js", &text)
            .with_function_source(Some(PackedTypeRanges::default()));
        assert_eq!(source.len(), text.len());
        assert_eq!(source.function_source_len(), text.len());
        assert!(source.text() == Some(&text[..]));
        assert!(source.function_source() == text);
    }

    #[test]
    fn module_without_function_source_is_not_read_again() {
        let file = std::env::temp_dir().join(format!("aot-read-again-{}.ts", std::process::id()));
        std::fs::write(&file, b"a();").unwrap();
        let path = from_native(file.as_os_str().as_encoded_bytes());
        let source = ModuleSource::new_on_disk(b"/p/a.ts", &path, b"a();");
        assert!(source.function_source().is_empty());
        std::fs::write(&file, b"b();").unwrap();
        let text = source.text().map(<[u8]>::to_vec);
        std::fs::remove_file(&file).unwrap();
        assert_eq!(text, None);
    }

    #[test]
    fn released_function_source_is_unavailable() {
        let sources = Arc::new(FunctionSources::new(Box::from(*b"a();b();")));
        let source = |path: &str, text: &str, part: Range<usize>| {
            let source = ModuleSource::new(path.as_bytes(), text.as_bytes());
            let source = source.with_function_source(Some(PackedTypeRanges::default()));
            Some(source.with_function_source_in(&sources, part))
        };
        let modules = vec![
            source("/p/a.ts", "a();", 0..4),
            source("/p/b.ts", "b();", 4..8),
        ];
        let texts = SourceTexts::new(modules).with_function_sources(Arc::clone(&sources));
        let second = texts.get(ModuleId::new(1)).unwrap();
        assert_eq!(texts.size_of_texts(), 16);
        assert_eq!(second.held_function_source(), Some(&b"b();"[..]));
        assert_eq!(BString::from(second.function_source()), "b();");

        // SAFETY: this is the only thread, and nothing is borrowed.
        unsafe { texts.release_function_sources() };
        assert_eq!(texts.size_of_texts(), 8);
        assert_eq!(second.held_function_source(), None);
        assert_eq!(BString::from(second.function_source()), "b();");
    }

    #[test]
    fn function_source_defaults_to_empty() {
        let source = ModuleSource::new(b"/p/a.ts", b"a();");
        assert_eq!(source.function_source_len(), 0);
        assert!(source.function_source().is_empty());
        let mut destination = *b"kept";
        source.copy_function_source_to(&mut destination);
        assert_eq!(&destination, b"kept");
    }

    #[test]
    fn texts_are_as_large_as_the_texts_of_their_modules() {
        assert_eq!(SourceTexts::default().size_of_texts(), 0);
        assert_eq!(SourceTexts::new(vec![None]).size_of_texts(), 0);
        let first = "let a;\nconst \u{e9} = call();\n".len();
        assert_eq!(texts().size_of_texts(), first + "b();".len());
    }

    #[test]
    fn origin_and_path_are_those_of_the_source() {
        let program = ModuleSource::new(b"/p/a.ts", b"a();");
        let dependency = ModuleSource::new(b"/p/node_modules/b/b.js", b"b();")
            .with_origin(ModuleOrigin::Dependency);
        let texts = SourceTexts::new(vec![Some(program), Some(dependency)]);
        let (first, second) = (ModuleId::new(0), ModuleId::new(1));
        assert_eq!(texts.origin(first), ModuleOrigin::Program);
        assert_eq!(texts.origin(second), ModuleOrigin::Dependency);
        assert_eq!(BString::from(texts.path(first)), "/p/a.ts");
        assert_eq!(BString::from(texts.path(second)), "/p/node_modules/b/b.js");
    }

    #[test]
    fn module_without_source_has_runtime_origin_and_no_path() {
        let texts = texts();
        for module in [1, 9].map(ModuleId::new) {
            assert_eq!(texts.origin(module), ModuleOrigin::Runtime);
            assert!(texts.path(module).is_empty());
        }
    }

    #[test]
    fn columns_count_utf16_units() {
        let texts = texts();
        let mut locator = ModuleLocator::new(&texts);
        assert_eq!(line_and_column(&mut locator, at(0, 0)), Some((1, 1)));
        assert_eq!(line_and_column(&mut locator, at(0, 7)), Some((2, 1)));
        assert_eq!(line_and_column(&mut locator, at(0, 18)), Some((2, 11)));
    }

    #[test]
    fn locator_changes_modules() {
        let texts = texts();
        let mut locator = ModuleLocator::new(&texts);
        let path_at = |locator: &mut ModuleLocator<'_>, position| {
            locator
                .position_of(position)
                .map(|found| BString::from(found.path))
        };
        let first = path_at(&mut locator, at(0, 0));
        let second = path_at(&mut locator, at(2, 0));
        assert_ne!(first, second);
        assert_eq!(path_at(&mut locator, at(0, 3)), first);
    }

    #[test]
    fn module_without_text_has_no_position() {
        let texts = texts();
        let mut locator = ModuleLocator::new(&texts);
        assert_eq!(locator.position_of(at(1, 0)), None);
        assert_eq!(locator.position_of(at(9, 0)), None);
        assert!(locator.source_line(at(1, 0)).is_empty());
        let reported = new_driver_diagnostic(0, Category::Warning, b"x".to_vec(), &[]);
        assert!(locator.locate(at(1, 0), reported).path.is_empty());
    }

    #[test]
    fn source_line_contains_position() {
        let texts = texts();
        let mut locator = ModuleLocator::new(&texts);
        assert_eq!(BString::from(locator.source_line(at(0, 2))), "let a;");
        assert_eq!(BString::from(locator.source_line(at(2, 0))), "b();");
    }

    #[test]
    fn text_on_disk_is_read_by_the_first_who_asks() {
        let name = format!("bun-aot-source-text-{}.ts", std::process::id());
        let path = std::env::temp_dir().join(name);
        std::fs::write(&path, "let a;\nb();\n")
            .expect("the folder for temporary files takes a file");
        let path_on_disk = from_native(path.to_str().expect("the path is text").as_bytes());
        let on_disk = || ModuleSource::new_on_disk(b"/p/a.ts", &path_on_disk, b"let a;\nb();\n");

        let texts = SourceTexts::new(vec![Some(on_disk())]);
        assert_eq!(
            (
                texts.size_of_texts(),
                texts.get(ModuleId::new(0)).map(ModuleSource::len)
            ),
            (0, Some(12))
        );
        let mut locator = ModuleLocator::new(&texts);
        assert_eq!(locator.line_and_column(at(0, 7)), Some((2, 1)));
        assert_eq!(BString::from(locator.source_line(at(0, 8))), "b();");
        assert_eq!(texts.size_of_texts(), 12);

        for edited in ["let a;\n", "let b;\na();\n"] {
            std::fs::write(&path, edited).expect("the file is written again");
            assert_eq!(on_disk().text(), None, "{edited:?}");
        }
        let texts = SourceTexts::new(vec![Some(on_disk())]);
        let mut locator = ModuleLocator::new(&texts);
        assert_eq!(locator.line_and_column(at(0, 7)), None);
        assert_eq!(BString::from(locator.source_line(at(0, 8))), "");
        std::fs::remove_file(&path).expect("the file is there");
        assert_eq!(on_disk().text(), None);
    }
}
