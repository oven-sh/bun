use bun_ast::{ImportKind, ImportRecordFlags};
use bun_sema::components::strongly_connected_components;
use bun_sort::SortByNumber;

use crate::mal_prelude::*;
use crate::options::{Format, Loader};
use crate::{Index, LinkerContext, WrapKind};

/// Where a chunk runs a module, if that isn't simply where the module stands.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub(crate) enum Placement {
    /// It is a function, and "init_foo();" stands in its place.
    Called,
    /// Behind all modules that wait for nothing.
    Late,
}

/// What `start_async_modules_in_place` changes in the chunks. Each list is sorted, and begins with the entry point of the chunk.
#[derive(Default)]
pub(crate) struct Placements {
    of_files: Vec<(u32, u32, Placement)>,
    /// Those with `Placement::Called`, in the order of the chunks. The number of a file depends on when the file was parsed.
    files_started: Vec<u32>,
    /// A file, and an import of it that is done when it starts, as a module in front of it awaits that.
    repeated_awaits: Vec<(u32, u32, u32)>,
    /// A file, and a module that has to be done before it, though it doesn't import that: its import cycle has one of its imports.
    /// Those of one file are in the order of its imports.
    awaited_in_front: Vec<(u32, u32, u32)>,
}

/// The files of a program and their `import` statements.
struct StaticImports {
    of_files: Vec<Vec<u32>>,
    /// For each file, the number of its import cycle.
    cycle_of: Vec<u32>,
    cycles: Vec<Vec<usize>>,
}

/// What the `import` statements below an entry point load. A program can have many entry points, so only `place` has an item for
/// each file, and `load_statically` uses it again.
struct StaticLoad {
    entry: u32,
    /// A module stands behind what it imports. The entry point isn't listed.
    order: Vec<u32>,
    /// The index of each file in `order`. The entry point has the one behind the last.
    place: Vec<usize>,
    /// For each in `order`: what it loads, and nothing loaded before, stands from here up to it.
    subtree_start: Vec<usize>,
    /// By place, whether the body of the module starts after an `await` or has one. What is async only as one of an import cycle
    /// runs at once.
    waits: Vec<bool>,
    /// Of `order`: where something runs beside a module that waits, that one lies in front of this.
    functions_end: usize,
    /// By place, whether an import cycle needs the function of the module, though it doesn't wait.
    is_awaited_for_cycle: Vec<bool>,
    /// By place, the module that the import cycle is entered through. That one is done last.
    last_of_cycle: Vec<u32>,
}

impl StaticLoad {
    const NOT_LOADED: usize = usize::MAX;

    fn place_of(&self, file: u32) -> usize {
        self.place[file as usize]
    }

    /// With the entry point.
    fn files(&self) -> impl Iterator<Item = u32> {
        self.order.iter().copied().chain([self.entry])
    }
}

impl LinkerContext<'_, '_> {
    /// The modules of a static load stand one after the other in a chunk, so a top-level `await` holds up all that comes behind it.
    /// In Node.js, what doesn't import the waiting module goes on meanwhile. Where that makes a difference, the waiting module
    /// becomes a function that is called where the module stood. What waits for all of these stays as it is, but stands behind
    /// the modules that wait for nothing. Its `import` statements await the functions.
    pub(crate) fn start_async_modules_in_place(&mut self) {
        // Only a chunk that is the whole program has every importer of its async modules.
        if self.graph.code_splitting
            || self.options.output_format != Format::Esm
            || !self.bundle.has_any_top_level_await_modules
        {
            return;
        }
        let imports = self.find_static_imports();
        let mut load = self.nothing_loaded();
        for entry_point in 0..self.graph.entry_points.len() {
            let entry = self.graph.entry_points.items_source_index()[entry_point];
            for file in self.find_modules_to_start(entry, &imports, &mut load) {
                let flags = &mut self.graph.meta.items_flags_mut()[file as usize];
                if flags.wrap == WrapKind::None {
                    flags.wrap = WrapKind::Esm;
                }
                flags.starts_in_place = true;
            }
        }
    }

    fn find_modules_to_start(
        &self,
        entry: u32,
        imports: &StaticImports,
        load: &mut StaticLoad,
    ) -> Vec<u32> {
        let flags = self.graph.meta.items_flags();
        if flags[entry as usize].wrap != WrapKind::None || self.is_page(entry) {
            return Vec::new();
        }
        self.load_statically(entry, imports, load);
        let functions = (load.order.iter().copied().enumerate())
            .filter(|&(index, _)| {
                load.is_awaited_for_cycle[index] || load.waits[index] && index < load.functions_end
            })
            .map(|it| it.1);
        let functions: Vec<u32> = functions.collect();
        let can_be_function = |&file: &u32| {
            self.graph.ast.items_wrapper_ref()[file as usize].is_valid()
                && flags[file as usize].wrap != WrapKind::Cjs
        };
        if !functions.iter().all(can_be_function) {
            return Vec::new();
        }
        functions
    }

    /// The scripts of a page are loaded one after the other.
    fn is_page(&self, entry: u32) -> bool {
        self.parse_graph().input_files.items_loader()[entry as usize] == Loader::Html
    }

    /// Needs to know which parts are live.
    pub(crate) fn find_placements(&mut self) {
        let flags = self.graph.meta.items_flags();
        if !flags.iter().any(|it| it.starts_in_place) {
            return;
        }
        let is_async = |file: u32| flags[file as usize].is_async_or_has_async_dependency;
        let is_wrapped = |file: u32| {
            flags[file as usize].wrap != WrapKind::None
                && self.graph.files_live.is_set(file as usize)
                && self.graph.ast.items_wrapper_ref()[file as usize].is_valid()
        };
        let (graph_of, graphs) = self.files_that_load_each_other();
        let static_imports = self.find_static_imports();
        let mut load = self.nothing_loaded();
        let mut placements = Placements::default();
        for &entry in self.graph.entry_points.items_source_index() {
            if self.is_page(entry) {
                continue;
            }
            self.load_statically(entry, &static_imports, &mut load);
            if !(load.order.iter()).any(|&file| flags[file as usize].starts_in_place) {
                continue;
            }
            // The lists below are by place. The entry point is the last.
            let entry_place = load.order.len();
            let mut imports: Vec<Vec<u32>> = vec![Vec::new(); entry_place + 1];
            let mut is_loaded = vec![false; entry_place + 1];
            is_loaded[entry_place] = true;
            let mut pending = vec![entry];
            while let Some(file) = pending.pop() {
                let of_file = &mut imports[load.place_of(file)];
                self.add_statement_imports(file, true, of_file);
                for &import in of_file.iter() {
                    if !core::mem::replace(&mut is_loaded[load.place_of(import)], true) {
                        pending.push(import);
                    }
                }
            }

            // What a function or a late module imports would otherwise run too late.
            let mut is_called = vec![false; entry_place + 1];
            for (index, file) in load.files().enumerate() {
                let is_function = is_async(file) && is_wrapped(file);
                if index == entry_place || load.waits[index] || is_function {
                    for &import in &imports[index] {
                        is_called[load.place_of(import)] = is_wrapped(import);
                    }
                }
            }
            // An import cycle starts with the module that the program enters it through.
            for (index, &last) in load.last_of_cycle[..entry_place].iter().enumerate() {
                if is_called[index] && is_wrapped(last) && !is_async(last) {
                    is_called[load.place_of(last)] = true;
                }
            }
            // Modules that load each other start as the first of them that is loaded does. That one starts the others.
            // An entry point with a function is called at the end of its chunk.
            let mut starts_functions = vec![false; entry_place + 1];
            is_called[entry_place] = is_wrapped(entry);
            for index in (0..=entry_place).rev() {
                if !is_called[index] {
                    continue;
                }
                let file = load.order.get(index).map_or(entry, |&it| it);
                let start = load.subtree_start.get(index).map_or(0, |&it| it);
                let graph = graph_of[file as usize];
                let files_of_graph = &graphs[graph as usize];
                // One that waits for nothing runs all that it loads, in the right order.
                let runs_all = index != entry_place && !load.waits[index];
                let first = if runs_all || index - start <= files_of_graph.len() {
                    (start..index).find(|&it| {
                        is_called[it] && (runs_all || graph_of[load.order[it] as usize] == graph)
                    })
                } else {
                    (files_of_graph.iter().map(|&it| load.place[it]))
                        .filter(|it| (start..index).contains(it) && is_called[*it])
                        .min()
                };
                if let Some(first) = first {
                    // In a cycle with a module that waits, a plain one can't start alone.
                    let is_at_once = first < load.functions_end
                        || (first..index)
                            .any(|it| is_called[it] && !load.waits[it] && is_async(load.order[it]));
                    let is_late = load.waits[index] && !is_at_once;
                    for it in first..index {
                        is_called[it] &= is_late && !load.waits[it];
                    }
                    starts_functions[index] = is_at_once || !load.waits[index];
                }
            }

            is_called[entry_place] = false;

            // The late modules run one after the other: only the first that imports a function awaits it.
            let mut is_done: Vec<bool> = (load.files().zip(&is_called))
                .map(|(file, &is_called)| is_called && !is_async(file))
                .collect();
            for (index, file) in load.files().enumerate() {
                if !is_wrapped(file) {
                    let is_late = index == entry_place || load.waits[index];
                    if is_late {
                        (placements.of_files).push((entry, file, Placement::Late));
                    }
                    for &import in imports[index].iter().filter(|&&it| is_wrapped(it)) {
                        // It is one of an import cycle, and waits for this one.
                        let is_behind = index != entry_place && load.place_of(import) > index;
                        if is_behind || is_late && is_done[load.place_of(import)] {
                            (placements.repeated_awaits).push((entry, file, import));
                        }
                    }
                    for &import in imports[index].iter().filter(|_| is_late) {
                        let place = load.place_of(import);
                        is_done[place] |= place < index;
                        let last = load.last_of_cycle[place];
                        let place = load.place_of(last);
                        if place < index
                            && is_async(last)
                            && is_wrapped(last)
                            && !core::mem::replace(&mut is_done[place], true)
                        {
                            (placements.awaited_in_front).push((entry, file, last));
                        }
                    }
                } else if is_called[index] {
                    let is_late = load.waits[index]
                        && index >= load.functions_end
                        && !starts_functions[index];
                    is_done[index] |= is_late;
                    let placement = match is_late {
                        true => Placement::Late,
                        false => Placement::Called,
                    };
                    placements.of_files.push((entry, file, placement));
                }
            }
        }
        placements.files_started = (placements.of_files.iter())
            .filter(|it| it.2 == Placement::Called)
            .map(|it| it.1)
            .collect();
        (placements.of_files).sort_by_number(|it| (it.0, it.1, it.2 as u8));
        placements.repeated_awaits.sort_numbers();
        (placements.awaited_in_front).sort_by_number(|it| (it.0, it.1));
        self.placements = placements;
    }

    /// The modules whose functions the chunk of `entry` awaits right before `file`.
    pub(crate) fn awaited_in_front_of(&self, entry: u32, file: u32) -> impl Iterator<Item = u32> {
        let list = &self.placements.awaited_in_front;
        let first = list.partition_point(|it| (it.0, it.1) < (entry, file));
        list[first..]
            .iter()
            .take_while(move |it| (it.0, it.1) == (entry, file))
            .map(|it| it.2)
    }

    /// Whether `import` is done when `importer` starts, as a module in front of that in the chunk of `entry` awaits it.
    pub(crate) fn is_awaited_before(&self, entry: u32, importer: u32, import: u32) -> bool {
        (self.placements.repeated_awaits)
            .binary_search(&(entry, importer, import))
            .is_ok()
    }

    /// Of `file` in the chunk of `entry`.
    pub(crate) fn placement_of(&self, entry: u32, file: u32) -> Option<Placement> {
        let list = &self.placements.of_files;
        let place = list.binary_search_by_key(&(entry, file), |it| (it.0, it.1));
        place.ok().map(|index| list[index].2)
    }

    /// See `Placement::Called`.
    pub(crate) fn files_started_by_chunks(&self) -> Vec<u32> {
        self.placements.files_started.clone()
    }

    /// Whether `start_async_modules_in_place` changes the chunk of `entry`.
    pub(crate) fn has_placements(&self, entry: u32) -> bool {
        let list = &self.placements.of_files;
        let first = list.partition_point(|it| it.0 < entry);
        list.get(first).is_some_and(|it| it.0 == entry)
    }

    /// In the order of `for_each_edge`.
    fn add_statement_imports(&self, file: u32, live_only: bool, imports: &mut Vec<u32>) {
        let id = file as usize;
        let files = self.graph.ast.items_import_records();
        let records = files[id].as_slice();
        let parts = self.graph.ast.items_parts()[id].as_slice();
        for (part_index, part) in
            (parts.iter().enumerate().skip(1)).chain(parts.first().map(|it| (0, it)))
        {
            if live_only && !self.graph.parts_live[id].is_set(part_index) {
                continue;
            }
            for &record_index in part.import_record_indices.iter() {
                let record = &records[record_index as usize];
                let import = record.source_index;
                if record.kind == ImportKind::Stmt
                    && import.is_valid()
                    && import != Index::RUNTIME
                    && !(live_only && record.flags.contains(ImportRecordFlags::IS_UNUSED))
                    && (import.get() as usize) < files.len()
                {
                    imports.push(import.get());
                }
            }
        }
    }

    fn find_static_imports(&self) -> StaticImports {
        let mut of_files: Vec<Vec<u32>> = vec![Vec::new(); self.graph.ast.len()];
        for file in &self.graph.reachable_files {
            self.add_statement_imports(file.get(), false, &mut of_files[file.get() as usize]);
        }
        let (cycle_of, cycles) = strongly_connected_components(&of_files);
        StaticImports {
            of_files,
            cycle_of,
            cycles,
        }
    }

    fn nothing_loaded(&self) -> StaticLoad {
        StaticLoad {
            entry: 0,
            order: Vec::new(),
            place: vec![StaticLoad::NOT_LOADED; self.graph.ast.len()],
            subtree_start: Vec::new(),
            waits: Vec::new(),
            functions_end: 0,
            is_awaited_for_cycle: Vec::new(),
            last_of_cycle: Vec::new(),
        }
    }

    /// `load`: what another entry point has loaded.
    fn load_statically(&self, entry: u32, imports: &StaticImports, load: &mut StaticLoad) {
        const LOADING: usize = StaticLoad::NOT_LOADED - 1;
        for &file in load.order.iter().chain([&load.entry]) {
            load.place[file as usize] = StaticLoad::NOT_LOADED;
        }
        load.entry = entry;
        load.order.clear();
        load.subtree_start.clear();
        let mut pending = vec![(entry, None)];
        while let Some((file, start)) = pending.pop() {
            let place = &mut load.place[file as usize];
            if let Some(start) = start {
                *place = load.order.len();
                load.order.push(file);
                load.subtree_start.push(start);
            } else if *place == StaticLoad::NOT_LOADED {
                *place = LOADING;
                pending.push((file, Some(load.order.len())));
                let of_file = &imports.of_files[file as usize];
                pending.extend(of_file.iter().rev().map(|&it| (it, None)));
            }
        }
        load.order.pop();
        load.subtree_start.pop();
        self.find_what_waits(imports, load);
    }

    /// Behind `functions_end`, each module that waits does so for every `await` in front of it, so one after the other is their
    /// order in Node.js too.
    fn find_what_waits(&self, imports: &StaticImports, load: &mut StaticLoad) {
        let StaticImports {
            of_files,
            cycle_of,
            cycles,
        } = imports;
        let entry_place = load.order.len();
        // An import cycle is done when the module is that it was entered through. That one is the last of them.
        load.last_of_cycle.clear();
        load.last_of_cycle.resize(entry_place + 1, u32::MAX);
        let mut entered_cycles: Vec<u32> = Vec::new();
        for index in (0..=entry_place).rev() {
            if load.last_of_cycle[index] != u32::MAX {
                continue;
            }
            let file = load.order.get(index).map_or(load.entry, |&it| it);
            let cycle = cycle_of[file as usize];
            for &it in &cycles[cycle as usize] {
                load.last_of_cycle[load.place[it]] = file;
            }
            // The entry point has no function.
            if cycles[cycle as usize].len() > 1 && index != entry_place {
                entered_cycles.push(cycle);
            }
        }

        let awaits = self.graph.ast.items_top_level_await_keyword();
        let has_await = |file: u32| !awaits[file as usize].is_empty();
        // A row for each module, with a bit for each `await` that it waits for.
        let files_with_await = load.order.iter().filter(|&&file| has_await(file)).count();
        let row = files_with_await.div_ceil(u64::BITS as usize);
        let mut waits_for = vec![0u64; row * entry_place];
        load.waits.clear();
        load.waits.resize(entry_place + 1, false);
        load.functions_end = 0;
        let (mut plain_end, mut awaits_in_front) = (0, 0);
        let mut waits_for_itself: Vec<usize> = Vec::new();
        for (index, &file) in load.order.iter().enumerate() {
            let (in_front, of_file) = waits_for.split_at_mut(row * index);
            let of_file = &mut of_file[..row];
            for &import in &of_files[file as usize] {
                let is_same_cycle = cycle_of[import as usize] == cycle_of[file as usize];
                let place = match is_same_cycle {
                    true => load.place_of(import),
                    false => load.place_of(load.last_of_cycle[load.place_of(import)]),
                };
                if place < index && load.waits[place] {
                    let of_import = &in_front[row * place..][..row];
                    of_file
                        .iter_mut()
                        .zip(of_import)
                        .for_each(|(to, from)| *to |= from);
                }
            }
            let others: usize = of_file.iter().map(|it| it.count_ones() as usize).sum();
            load.waits[index] = others > 0 || has_await(file);
            let does_anything = has_await(file) || self.does_anything(file);
            if !load.waits[index] {
                if does_anything {
                    plain_end = index + 1;
                }
                continue;
            }
            if does_anything && others < awaits_in_front {
                load.functions_end = index + 1;
            }
            if others == 0 {
                waits_for_itself.push(index);
            }
            if has_await(file) {
                of_file[awaits_in_front / u64::BITS as usize] |=
                    1 << (awaits_in_front % u64::BITS as usize);
                awaits_in_front += 1;
            }
        }
        // These run beside all modules that wait for nothing, also those behind them.
        let beside_plain = waits_for_itself.iter().rfind(|&&index| index < plain_end);
        if let Some(index) = beside_plain {
            load.functions_end = load.functions_end.max(index + 1);
        }

        // A cycle that is wrapped for an `import()` or a `require()` starts as a whole. If one of its modules waits for nothing, the cycle
        // starts where it stands, and so does what waits in front of it.
        let flags = self.graph.meta.items_flags();
        for &cycle in &entered_cycles {
            let cycle = &cycles[cycle as usize];
            let starts_early = |it: usize| {
                !load.waits[load.place[it]]
                    && flags[it].wrap != WrapKind::None
                    && self.does_anything(it as u32)
            };
            if cycle.iter().any(|&it| load.waits[load.place[it]])
                && cycle.iter().any(|&it| starts_early(it))
            {
                let last = load.last_of_cycle[load.place[cycle[0]]];
                load.functions_end = load.functions_end.max(load.place_of(last) + 1);
            }
        }

        // The modules of a cycle fail together: none of them runs once one has failed. `__esmAsync()` sees to that too, so either all
        // of them are functions or none is.
        let has_function = |cycle: u32| {
            (cycles[cycle as usize].iter().map(|&it| load.place[it]))
                .any(|it| load.waits[it] && it < load.functions_end)
        };
        let mut functions_of_cycles: Vec<u32> = entered_cycles;
        functions_of_cycles.retain(|&cycle| has_function(cycle));

        // A function that imports a module of a cycle waits for the whole cycle. `__esmAsync()` sees to that, which needs the functions of
        // the cycle if the file doesn't import the last one itself.
        for (index, &file) in load.order[..load.functions_end].iter().enumerate() {
            let of_file = &of_files[file as usize];
            for &import in of_file.iter().filter(|_| load.waits[index]) {
                let last = load.last_of_cycle[load.place_of(import)];
                let cycle = cycle_of[import as usize];
                if last != import
                    && load.waits[load.place_of(last)]
                    && cycle != cycle_of[file as usize]
                    && !of_file.contains(&last)
                {
                    functions_of_cycles.push(cycle);
                }
            }
        }
        functions_of_cycles.sort_numbers();
        functions_of_cycles.dedup();
        // The functions of a cycle start together, where the last of them stands. What the cycle loads in between has to be a function
        // too, or it would run before all of them.
        load.is_awaited_for_cycle.clear();
        load.is_awaited_for_cycle.resize(entry_place + 1, false);
        let mut loaded_by_cycles: Vec<(usize, usize)> = Vec::new();
        for cycle in functions_of_cycles {
            let (mut first, mut last) = (entry_place, 0);
            for &it in &cycles[cycle as usize] {
                let place = load.place[it];
                load.is_awaited_for_cycle[place] = true;
                (first, last) = (first.min(place), last.max(place));
            }
            loaded_by_cycles.push((first, last));
        }
        loaded_by_cycles.sort_numbers();
        let wrapper_refs = self.graph.ast.items_wrapper_ref();
        let mut marked_end = 0;
        for (first, last) in loaded_by_cycles {
            for index in first.max(marked_end).min(last)..last {
                let file = load.order[index];
                let can_be_function = wrapper_refs[file as usize].is_valid()
                    && flags[file as usize].wrap != WrapKind::Cjs;
                if can_be_function && (load.waits[index] || self.does_anything(file)) {
                    load.is_awaited_for_cycle[index] = true;
                }
            }
            marked_end = marked_end.max(last);
        }
    }

    fn does_anything(&self, file: u32) -> bool {
        let parts = self.graph.ast.items_parts()[file as usize].as_slice();
        (parts.iter()).any(|part| !part.can_be_removed_if_unused && !part.stmts.is_empty())
    }
}
