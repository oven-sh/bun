use bstr::ByteSlice;
use bun_core::identifier::is_identifier_part;
use rustc_hash::FxHashSet;
use smallvec::{SmallVec, smallvec};

use super::ReportInput;
use super::outline::{
    CalledFrom, Exited, Outline, Reading, Repeater, Scope, Slot, Trail, Variations,
};
use super::source_texts::{ModuleOrigin, SourceTexts};
use crate::engine::{
    EngineResult, FunctionNameRecord, Position, SourceLocation, TextRange, position_of,
};
use crate::ir::ids::{FunctionId, LayoutId, ModuleId};

const MAX_PLACES_FOLLOWED: usize = 64;
const MAX_CHANGES_FOLLOWED: usize = 8;

type Slots = SmallVec<[Slot; 4]>;

/// What a value varies with, on one way from the code to its callers.
#[derive(Clone, Default)]
struct Way {
    loops: SmallVec<[(ModuleId, Scope); 2]>,
    slots: Slots,
}

/// The loops and the functions that may run some code more than once.
#[derive(Default)]
pub(super) struct Repeaters {
    pub scopes: FxHashSet<(ModuleId, Scope)>,
    pub have_loop: bool,
    /// They may come back to what the code reads, unless one of the slots gets another value.
    pub passes: Vec<((ModuleId, Scope), Slots)>,
    /// On one way or another.
    with_other_values: FxHashSet<(ModuleId, Scope)>,
    slots_on_way: Slots,
    /// While other code waits, or calls what it doesn't name.
    pub may_run_any_time: bool,
    pub are_incomplete: bool,
}

impl Repeaters {
    fn go_on(&mut self, mut way: Way, module: ModuleId, variations: Variations) -> Way {
        let loops = variations.loops.into_iter().map(|it| (module, it));
        self.with_other_values.extend(loops.clone());
        way.loops.extend(loops);
        for slots in [&mut way.slots, &mut self.slots_on_way] {
            for &slot in &variations.slots {
                if !slots.contains(&slot) {
                    slots.push(slot);
                }
            }
        }
        way
    }
}

#[derive(Default)]
pub(super) struct Renewers {
    pub scopes: FxHashSet<(ModuleId, Scope)>,
    pub may_run_any_time: bool,
    pub are_incomplete: bool,
}

#[derive(Copy, Clone)]
pub(super) enum Start<'a> {
    Place,
    Read(&'a Reading),
    Change,
}

#[derive(Copy, Clone)]
pub(super) struct Names<'a> {
    engine: &'a EngineResult,
    texts: &'a SourceTexts,
}

fn first_word(text: &[u8]) -> &[u8] {
    let parts = text.char_indices();
    let parts = parts.take_while(|&(_, _, it)| is_identifier_part(it as i32));
    &text[..parts.last().map_or(0, |(_, end, _)| end)]
}

impl<'a> Names<'a> {
    pub(super) fn new(input: &ReportInput<'a>) -> Names<'a> {
        let engine = input.engine;
        let (functions, layouts) = (engine.function_names(), engine.layout_names());
        debug_assert!(functions.is_sorted_by(|left, right| left.function < right.function));
        debug_assert!(layouts.is_sorted_by(|left, right| left.layout < right.layout));
        Names {
            engine,
            texts: input.texts,
        }
    }

    pub(super) fn function_name(&self, function: FunctionId) -> &'a [u8] {
        match self.function_record(function) {
            Some(record) => self.engine.text(record.name),
            None => &[],
        }
    }

    pub(super) fn function_module(&self, function: FunctionId) -> Option<ModuleId> {
        self.function_record(function)?.module_id()
    }

    pub(super) fn is_module_body(&self, function: FunctionId) -> bool {
        self.texts.is_module_body(function)
    }

    /// The layout that an operation expects tells classes of one name apart.
    pub(super) fn class_origin(
        &self,
        name: &[u8],
        expected: Option<LayoutId>,
    ) -> Option<ModuleOrigin> {
        match expected.filter(|&layout| self.layout_name(layout) == name) {
            Some(layout) => self.texts.layout_origin(layout),
            None => self.texts.class_origin(name),
        }
    }

    pub(super) fn has_foreign_class_named(&self, name: &[u8]) -> bool {
        self.texts.has_foreign_class_named(name)
    }

    pub(super) fn layout_module(&self, layout: LayoutId) -> Option<ModuleId> {
        self.texts.layout_module(layout)
    }

    pub(super) fn layout_origin(&self, layout: LayoutId) -> Option<ModuleOrigin> {
        self.texts.layout_origin(layout)
    }

    pub(super) fn is_field_name(&self, name: &[u8]) -> bool {
        self.texts.is_field_name(name)
    }

    /// An object of the class, or of the layout if there's no name.
    pub(super) fn has_field(&self, class: &[u8], layout: Option<LayoutId>, field: &[u8]) -> bool {
        self.texts.has_field(class, layout, field)
    }

    pub(super) fn range_of_layout_name(&self, layout: LayoutId) -> Option<TextRange> {
        let records = self.engine.layout_names();
        let index = records.binary_search_by_key(&layout.to_word(), |record| record.layout);
        Some(records[index.ok()?].name)
    }

    pub(super) fn layout_name(&self, layout: LayoutId) -> &'a [u8] {
        let range = self.range_of_layout_name(layout);
        range.map_or(&[], |range| self.engine.text(range))
    }

    pub(super) fn outlines_of_program(&self) -> impl Iterator<Item = (ModuleId, &'a Outline)> {
        self.texts.outlines_of_program()
    }

    pub(super) fn text(&self, range: TextRange) -> &'a [u8] {
        self.engine.text(range)
    }

    pub(super) fn module_path(&self, module: ModuleId) -> &'a [u8] {
        self.texts.path(module)
    }

    pub(super) fn package_name(&self, module: ModuleId) -> Option<&'a [u8]> {
        self.texts.package_name(module)
    }

    pub(super) fn module_origin(&self, module: ModuleId) -> ModuleOrigin {
        self.texts.origin(module)
    }

    pub(super) fn outline_says(
        &self,
        question: impl Fn(&Outline, u32) -> bool,
        position: Option<Position>,
    ) -> bool {
        position.is_some_and(|position| {
            let outline = self.outline(position.module);
            outline.is_some_and(|outline| question(outline, position.offset))
        })
    }

    /// The nearest ones, if they're many.
    pub(super) fn repeaters_of(&self, place: Position, start: Start<'_>) -> Repeaters {
        let (mut found, mut variations) = (Repeaters::default(), Variations::default());
        let trails: SmallVec<[_; 2]> = match (self.outline(place.module), start) {
            (Some(outline), Start::Read(reading)) => {
                (outline.trails_from_read(reading, &mut variations)).collect()
            }
            (Some(outline), Start::Change) => {
                let trail = outline.trail_from(place.offset, &mut variations);
                smallvec![(place.offset, trail)]
            }
            _ => smallvec![(place.offset, Trail::default())],
        };
        let way = found.go_on(Way::default(), place.module, variations);
        let mut places: Vec<_> = (trails.into_iter())
            .map(|(offset, it)| (Position { offset, ..place }, it, way.clone()))
            .collect();
        let mut visited = FxHashSet::default();
        for next in 0..MAX_PLACES_FOLLOWED {
            let Some((place, trail, way)) = places.get(next).cloned() else {
                break;
            };
            let Some(outline) = self.outline(place.module) else {
                continue;
            };
            let add = |it: Repeater| {
                let scope = (place.module, it.scope);
                found.have_loop |= it.is_loop;
                if it.is_loop && trail.counts_loops() && !way.loops.contains(&scope) {
                    found.passes.push((scope, way.slots.clone()));
                }
                let is_new = found.scopes.insert(scope);
                found.may_run_any_time |= it.is_out_of_sight || it.waits && (it.is_loop || !is_new);
                visited.insert((scope, trail))
            };
            let only_call;
            let (function, calls, is_found_by_name) =
                match outline.add_scopes_that_repeat(place.offset, add) {
                    CalledFrom::Nowhere => continue,
                    CalledFrom::Place(function, site) => {
                        only_call = [(place.module, site)];
                        (function, &only_call[..], false)
                    }
                    CalledFrom::PlacesThatName(function, name) => {
                        (function, self.texts.calls_of(name), true)
                    }
                };
            let is_own = |it| self.module_origin(it) == ModuleOrigin::Program;
            let calls = (calls.iter()).filter(|it| is_own(it.0) || !is_own(place.module));
            for &(module, site) in calls.take(MAX_PLACES_FOLLOWED) {
                let exited = Exited {
                    function,
                    is_in_file: module == place.module,
                    is_found_by_name,
                };
                let Some(outline) = self.outline(module) else {
                    continue;
                };
                found.may_run_any_time |= site.hands_function_over();
                let mut variations = Variations::default();
                let behind = outline.trail_behind(site, (trail, exited), &mut variations);
                let reads_object = site.runs_accessor() && behind.depends_on_this();
                let object = outline.reading_at(site.at).filter(|_| reads_object);
                let trails: SmallVec<[_; 2]> = match object {
                    Some(it) => outline.trails_from_read(it, &mut variations).collect(),
                    None if reads_object => smallvec![(site.at, behind.without_passes())],
                    None => smallvec![(site.at, behind)],
                };
                let way = found.go_on(way.clone(), module, variations);
                let pass = object.and_then(|it| Some((module, it.pass?)));
                let pass = pass.filter(|it| !way.loops.contains(it));
                found.passes.extend(pass.map(|it| (it, way.slots.clone())));
                for (offset, trail) in trails {
                    places.push((Position { module, offset }, trail, way.clone()));
                }
            }
        }
        found.are_incomplete = places.len() > MAX_PLACES_FOLLOWED;
        found
    }

    /// As far as the function goes.
    pub(super) fn variations_of(&self, read: &Reading, module: ModuleId) -> Variations {
        let mut variations = Variations::default();
        if let Some(outline) = self.outline(module) {
            _ = outline.trails_from_read(read, &mut variations);
        }
        variations
    }

    /// The loops that may put a value there that it hasn't had yet.
    pub(super) fn renewers_of(&self, slot: Slot) -> Renewers {
        let (mut found, mut slots) = (Renewers::default(), vec![slot]);
        for next in 0..MAX_CHANGES_FOLLOWED {
            let Some(changes) = slots.get(next).map(|&it| self.texts.changes_of(it)) else {
                return found;
            };
            found.are_incomplete |= changes.len() > MAX_CHANGES_FOLLOWED;
            for &(module, change) in changes.iter().take(MAX_CHANGES_FOLLOWED) {
                let offset = change.at;
                let repeaters = self.repeaters_of(Position { module, offset }, Start::Change);
                let moves_on =
                    change.is_assignment && repeaters.slots_on_way.contains(&slots[next]);
                let scopes = repeaters.scopes.iter().filter(|it| {
                    moves_on
                        || repeaters.with_other_values.contains(it)
                        || !repeaters.passes.iter().any(|pass| pass.0 == **it)
                });
                found.scopes.extend(scopes);
                found.may_run_any_time |= repeaters.may_run_any_time;
                found.are_incomplete |= repeaters.are_incomplete;
                for slot in repeaters.slots_on_way {
                    if !slots.contains(&slot) {
                        slots.push(slot);
                    }
                }
            }
            if found.are_incomplete {
                return found;
            }
        }
        found.are_incomplete = slots.len() > MAX_CHANGES_FOLLOWED;
        found
    }

    pub(super) fn outline(&self, module: ModuleId) -> Option<&'a Outline> {
        self.texts.outline(module)
    }

    pub(super) fn have_evaluated_text(&self) -> bool {
        self.texts.have_evaluated_text()
    }

    pub(super) fn usual_location(&self, reported: SourceLocation) -> SourceLocation {
        let outline = position_of(reported).and_then(|it| self.outline(it.module));
        SourceLocation {
            position: outline.map_or(reported.position, |it| it.usual_place(reported.position)),
            ..reported
        }
    }

    pub(super) fn is_written_at(&self, name: &[u8], position: Position) -> bool {
        let text = self.texts.get(position.module).and_then(|it| it.text());
        let rest = text.and_then(|text| text.get(position.offset as usize..));
        let behind = rest.and_then(|rest| rest.strip_prefix(name));
        behind.is_some_and(|it| first_word(it).is_empty())
    }

    pub(super) fn word_at(&self, position: Position) -> &'a [u8] {
        let text = self.texts.get(position.module).and_then(|it| it.text());
        let rest = text.and_then(|text| text.get(position.offset as usize..));
        first_word(rest.unwrap_or_default())
    }

    /// The name of the member that an access reports at `position`, and whether it's called.
    pub(super) fn member_at(&self, position: Position) -> Option<(&'a [u8], bool)> {
        let member = self.outline(position.module)?.member_at(position.offset)?;
        let name = member.name.start as usize..member.name.end as usize;
        let text = self.texts.get(position.module)?.text()?;
        Some((text.get(name)?, member.is_called))
    }

    fn function_record(&self, function: FunctionId) -> Option<&'a FunctionNameRecord> {
        let records = self.engine.function_names();
        let index = records.binary_search_by_key(&function.to_word(), |record| record.function);
        Some(&records[index.ok()?])
    }
}

#[cfg(test)]
mod tests {
    use bstr::BString;

    use super::*;
    use crate::engine::LayoutNameRecord;
    use crate::engine::testing::ResultRecords;
    use crate::ir::ids::ABSENT_WORD;
    use crate::report::ModuleSource;
    use crate::report::testing::{PROGRAM, RUNTIME, ReportFixture};

    const OWN_MODULE: u32 = 0;
    const PACKAGE_MODULE: u32 = 1;
    const MODULE_WITHOUT_SOURCE: u32 = 2;
    const MODULE_PAST_THE_END: u32 = 9;

    const TEXT: &[u8] = b"double readFile Item Order";
    const DOUBLE: TextRange = range(0, 6);
    const READ_FILE: TextRange = range(7, 8);
    const ITEM: TextRange = range(16, 4);
    const ORDER: TextRange = range(21, 5);
    const NO_NAME: TextRange = range(0, 0);

    const FUNCTIONS: &[FunctionNameRecord] = &[
        listed_function(2, OWN_MODULE, DOUBLE),
        listed_function(5, MODULE_WITHOUT_SOURCE, READ_FILE),
        listed_function(6, PACKAGE_MODULE, NO_NAME),
        listed_function(40, ABSENT_WORD, DOUBLE),
    ];
    const LAYOUTS: &[LayoutNameRecord] = &[
        listed_layout(1, ITEM),
        listed_layout(7, NO_NAME),
        listed_layout(8, ORDER),
    ];

    const fn range(offset: u32, length: u32) -> TextRange {
        TextRange { offset, length }
    }

    const fn listed_function(function: u32, module: u32, name: TextRange) -> FunctionNameRecord {
        FunctionNameRecord {
            function,
            module,
            name,
        }
    }

    const fn listed_layout(layout: u32, name: TextRange) -> LayoutNameRecord {
        LayoutNameRecord { layout, name }
    }

    fn listed() -> ResultRecords<'static> {
        ResultRecords {
            text: TEXT,
            function_names: FUNCTIONS,
            layout_names: LAYOUTS,
            ..ResultRecords::default()
        }
    }

    fn texts() -> SourceTexts {
        let package = ModuleSource::new(b"node_modules/b/b.js", b"b();");
        SourceTexts::new(vec![
            Some(ModuleSource::new(b"src/a.ts", b"a();")),
            Some(package.with_origin(ModuleOrigin::Dependency)),
            None,
        ])
    }

    fn with_names<R>(records: &ResultRecords<'_>, then: impl FnOnce(Names<'_>) -> R) -> R {
        let texts = texts();
        records.with_result(|engine| {
            then(Names {
                engine,
                texts: &texts,
            })
        })
    }

    fn name_and_module(records: &ResultRecords<'_>, function: u32) -> (BString, Option<u32>) {
        let function = FunctionId::from_word(function);
        with_names(records, |names| {
            let module = names.function_module(function);
            let name = BString::from(names.function_name(function));
            (name, module.map(ModuleId::to_word))
        })
    }

    fn name_of_layout(records: &ResultRecords<'_>, layout: u32) -> BString {
        let layout = LayoutId::from_word(layout);
        with_names(records, |names| BString::from(names.layout_name(layout)))
    }

    #[test]
    fn listed_function_has_its_name_and_module() {
        let functions = [
            (2, "double", Some(OWN_MODULE)),
            (5, "readFile", Some(MODULE_WITHOUT_SOURCE)),
            (40, "double", None),
        ];
        for (function, name, module) in functions {
            let expected = (BString::from(name), module);
            assert_eq!(name_and_module(&listed(), function), expected);
        }
    }

    #[test]
    fn unnamed_function_has_its_module_and_an_empty_name() {
        let expected = (BString::from(""), Some(PACKAGE_MODULE));
        assert_eq!(name_and_module(&listed(), 6), expected);
    }

    #[test]
    fn function_that_is_not_listed_has_no_name_and_no_module() {
        let unknown = (BString::from(""), None);
        for function in [0, 1, 3, 7, 8, 39, 41, ABSENT_WORD - 1] {
            assert_eq!(name_and_module(&listed(), function), unknown);
        }
    }

    #[test]
    fn listed_layout_has_its_name() {
        assert_eq!(name_of_layout(&listed(), 1), "Item");
        assert_eq!(name_of_layout(&listed(), 7), "");
        assert_eq!(name_of_layout(&listed(), 8), "Order");
    }

    #[test]
    fn layout_that_is_not_listed_has_no_name() {
        for layout in [0, 2, 5, 6, 9, 40, ABSENT_WORD - 1] {
            assert_eq!(name_of_layout(&listed(), layout), "");
        }
    }

    #[test]
    fn empty_sections_name_nothing() {
        let records = ResultRecords {
            text: TEXT,
            ..ResultRecords::default()
        };
        let unknown = (BString::from(""), None);
        for id in [0, 2, ABSENT_WORD - 1] {
            assert_eq!(name_and_module(&records, id), unknown);
            assert_eq!(name_of_layout(&records, id), "");
        }
    }

    #[test]
    fn module_has_the_path_and_origin_of_its_source() {
        let answers = with_names(&listed(), |names| {
            [OWN_MODULE, PACKAGE_MODULE].map(|module| {
                let module = ModuleId::from_word(module);
                let path = BString::from(names.module_path(module));
                (path, names.module_origin(module))
            })
        });
        let expected = [
            (BString::from("src/a.ts"), ModuleOrigin::Program),
            (
                BString::from("node_modules/b/b.js"),
                ModuleOrigin::Dependency,
            ),
        ];
        assert_eq!(answers, expected);
    }

    #[test]
    fn module_without_source_has_runtime_origin_and_no_path() {
        with_names(&listed(), |names| {
            for module in [MODULE_WITHOUT_SOURCE, MODULE_PAST_THE_END] {
                let module = ModuleId::from_word(module);
                assert!(names.module_path(module).is_empty());
                assert_eq!(names.module_origin(module), ModuleOrigin::Runtime);
            }
        });
    }

    #[test]
    fn names_and_their_answers_outlive_the_borrow_of_the_input() {
        ReportFixture::new(ResultRecords::default()).with_input(|input| {
            let names = {
                let input = *input;
                Names::new(&input)
            };
            let double = FunctionId::from_word(0);
            let name = {
                let copy = names;
                copy.function_name(double)
            };
            assert_eq!(BString::from(name), "double");
            let program = ModuleId::from_word(PROGRAM);
            assert_eq!(names.function_module(double), Some(program));
            let order = LayoutId::from_word(1);
            assert_eq!(BString::from(names.layout_name(order)), "Order");
            let runtime = ModuleId::from_word(RUNTIME);
            assert_eq!(BString::from(names.module_path(runtime)), "node:fs");
            assert_eq!(names.module_origin(runtime), ModuleOrigin::Runtime);
        });
    }
}
