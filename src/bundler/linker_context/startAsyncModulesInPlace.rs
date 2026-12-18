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

/// What the `import` statements below an entry point load.
struct StaticLoad {
    imports: Vec<Vec<u32>>,
    /// A module stands behind what it imports. The entry point isn't listed.
    order: Vec<u32>,
    /// For each in `order`: what it loads, and nothing loaded before, stands from here up to it.
    subtree_start: Vec<usize>,
    /// For each file, whether its body starts after an `await` or has one. What is async only as one of an import cycle runs at once.
    waits: Vec<bool>,
    /// Of `order`: where something runs beside a module that waits, that one lies in front of this.
    functions_end: usize,
    /// For each file, whether an import cycle needs its function, though it doesn't wait.
    is_awaited_for_cycle: Vec<bool>,
    /// For each file, the one that its import cycle is entered through. That one is done last.
    last_of_cycle: Vec<u32>,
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
        for entry_point in 0..self.graph.entry_points.len() {
            let entry = self.graph.entry_points.items_source_index()[entry_point];
            for file in self.find_modules_to_start(entry) {
                let flags = &mut self.graph.meta.items_flags_mut()[file as usize];
                if flags.wrap == WrapKind::None {
                    flags.wrap = WrapKind::Esm;
                }
                flags.starts_in_place = true;
            }
        }
    }

    fn find_modules_to_start(&self, entry: u32) -> Vec<u32> {
        let flags = self.graph.meta.items_flags();
        if flags[entry as usize].wrap != WrapKind::None || self.is_page(entry) {
            return Vec::new();
        }
        let load = self.find_static_load(entry);
        let functions = (load.order.iter().copied().enumerate())
            .filter(|&(index, file)| {
                load.is_awaited_for_cycle[file as usize]
                    || load.waits[file as usize] && index < load.functions_end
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
        let graph_of = self.files_that_load_each_other();
        let mut placements = Placements::default();
        for &entry in self.graph.entry_points.items_source_index() {
            if self.is_page(entry) {
                continue;
            }
            let load = self.find_static_load(entry);
            if !(load.order.iter()).any(|&file| flags[file as usize].starts_in_place) {
                continue;
            }
            let mut imports: Vec<Vec<u32>> = vec![Vec::new(); load.imports.len()];
            let mut is_loaded = vec![false; imports.len()];
            is_loaded[entry as usize] = true;
            let mut pending = vec![entry];
            while let Some(file) = pending.pop() {
                let of_file = &mut imports[file as usize];
                self.add_statement_imports(file, true, of_file);
                for &import in of_file.iter() {
                    if !core::mem::replace(&mut is_loaded[import as usize], true) {
                        pending.push(import);
                    }
                }
            }

            // What a function or a late module imports would otherwise run too late.
            let mut is_called = vec![false; imports.len()];
            for (file, imports) in imports.iter().enumerate() {
                let is_function = is_async(file as u32) && is_wrapped(file as u32);
                if file == entry as usize || load.waits[file] || is_function {
                    for &import in imports {
                        is_called[import as usize] = is_wrapped(import);
                    }
                }
            }
            // An import cycle starts with the module that the program enters it through.
            for &file in &load.order {
                let last = load.last_of_cycle[file as usize];
                if is_called[file as usize] && is_wrapped(last) && !is_async(last) {
                    is_called[last as usize] = true;
                }
            }
            // Modules that load each other start as the first of them that is loaded does. That one starts the others.
            // An entry point with a function is called at the end of its chunk.
            let mut starts_functions = vec![false; imports.len()];
            is_called[entry as usize] = is_wrapped(entry);
            for index in (0..=load.order.len()).rev() {
                let file = load.order.get(index).map_or(entry, |&it| it);
                if !is_called[file as usize] {
                    continue;
                }
                let start = load.subtree_start.get(index).map_or(0, |&it| it);
                // One that waits for nothing runs all that it loads, in the right order.
                let runs_all = file != entry && !load.waits[file as usize];
                let first = load.order[start..index].iter().position(|&it| {
                    is_called[it as usize]
                        && (runs_all || graph_of[it as usize] == graph_of[file as usize])
                });
                if let Some(first) = first {
                    let group = &load.order[start + first..index];
                    let is_plain = |it: u32| !load.waits[it as usize];
                    // In a cycle with a module that waits, a plain one can't start alone.
                    let is_at_once = start + first < load.functions_end
                        || (group.iter())
                            .any(|&it| is_called[it as usize] && is_plain(it) && is_async(it));
                    let is_late = load.waits[file as usize] && !is_at_once;
                    for &it in group {
                        is_called[it as usize] &= is_late && is_plain(it);
                    }
                    starts_functions[file as usize] = is_at_once || is_plain(file);
                }
            }

            is_called[entry as usize] = false;

            let mut place = vec![usize::MAX; imports.len()];
            for (index, &file) in load.order.iter().enumerate() {
                place[file as usize] = index;
            }
            // The late modules run one after the other: only the first that imports a function awaits it.
            let mut is_done: Vec<bool> = (is_called.iter().enumerate())
                .map(|(file, &is_called)| is_called && !is_async(file as u32))
                .collect();
            for &file in load.order.iter().chain([&entry]) {
                let id = file as usize;
                if !is_wrapped(file) {
                    let is_late = file == entry || load.waits[id];
                    if is_late {
                        (placements.of_files).push((entry, file, Placement::Late));
                    }
                    for &import in imports[id].iter().filter(|&&it| is_wrapped(it)) {
                        // It is one of an import cycle, and waits for this one.
                        let is_behind = file != entry && place[import as usize] > place[id];
                        if is_behind || is_late && is_done[import as usize] {
                            (placements.repeated_awaits).push((entry, file, import));
                        }
                    }
                    for &import in imports[id].iter().filter(|_| is_late) {
                        is_done[import as usize] |= place[import as usize] < place[id];
                        let last = load.last_of_cycle[import as usize];
                        if place[last as usize] < place[id]
                            && is_async(last)
                            && is_wrapped(last)
                            && !core::mem::replace(&mut is_done[last as usize], true)
                        {
                            (placements.awaited_in_front).push((entry, file, last));
                        }
                    }
                } else if is_called[id] {
                    let is_late =
                        load.waits[id] && place[id] >= load.functions_end && !starts_functions[id];
                    is_done[id] |= is_late;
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

    fn find_static_load(&self, entry: u32) -> StaticLoad {
        let files = self.graph.ast.len();
        let mut imports: Vec<Vec<u32>> = vec![Vec::new(); files];
        let mut is_visited = vec![false; files];
        let (mut order, mut subtree_start) = (Vec::new(), Vec::new());
        let mut pending = vec![(entry, None)];
        while let Some((file, start)) = pending.pop() {
            let id = file as usize;
            if let Some(start) = start {
                order.push(file);
                subtree_start.push(start);
                continue;
            }
            if core::mem::replace(&mut is_visited[id], true) {
                continue;
            }
            self.add_statement_imports(file, false, &mut imports[id]);
            pending.push((file, Some(order.len())));
            pending.extend(imports[id].iter().rev().map(|&it| (it, None)));
        }
        order.pop();
        subtree_start.pop();
        let mut load = StaticLoad {
            waits: vec![false; files],
            is_awaited_for_cycle: vec![false; files],
            last_of_cycle: Vec::new(),
            functions_end: 0,
            imports,
            order,
            subtree_start,
        };
        self.find_what_waits(&mut load);
        load
    }

    /// Behind `functions_end`, each module that waits does so for every `await` in front of it, so one after the other is their
    /// order in Node.js too.
    fn find_what_waits(&self, load: &mut StaticLoad) {
        let awaits = self.graph.ast.items_top_level_await_keyword();
        let mut place = vec![usize::MAX; load.imports.len()];
        for (index, &file) in load.order.iter().enumerate() {
            place[file as usize] = index;
        }
        // An import cycle is done when the module is that it was entered through. That one is the last of them.
        let (cycle_of, cycles) = strongly_connected_components(&load.imports);
        let last_of_each: Vec<Option<u32>> = (cycles.iter())
            .map(|cycle| {
                let last = cycle.iter().copied().max_by_key(|&it| place[it]);
                last.map(|it| it as u32)
            })
            .collect();
        load.last_of_cycle = (cycle_of.iter().zip(0..))
            .map(|(&cycle, file)| last_of_each[cycle as usize].unwrap_or(file))
            .collect();

        // For each module the ones with an `await` that it waits for, with itself.
        let mut waits_for: Vec<Vec<u32>> = vec![Vec::new(); load.imports.len()];
        let mut plain_end = 0;
        for (index, &file) in load.order.iter().enumerate() {
            let id = file as usize;
            let mut files = Vec::new();
            for &import in &load.imports[id] {
                let is_same_cycle = cycle_of[import as usize] == cycle_of[id];
                let awaited = match is_same_cycle {
                    true => import,
                    false => load.last_of_cycle[import as usize],
                };
                if place[awaited as usize] < index {
                    files.extend_from_slice(&waits_for[awaited as usize]);
                }
            }
            files.sort_numbers();
            files.dedup();
            if !awaits[id].is_empty() {
                files.push(file);
            }
            load.waits[id] = !files.is_empty();
            if files.is_empty() && self.does_anything(file) {
                plain_end = index + 1;
            }
            waits_for[id] = files;
        }

        let mut files_with_await = 0;
        for (index, &file) in load.order.iter().enumerate() {
            let id = file as usize;
            if !load.waits[id] {
                continue;
            }
            let has_await = !awaits[id].is_empty();
            let others = waits_for[id].len() - usize::from(has_await);
            let runs_beside_another = others < files_with_await;
            let runs_beside_plain = others == 0 && index < plain_end;
            if (runs_beside_another || runs_beside_plain) && (has_await || self.does_anything(file))
            {
                load.functions_end = index + 1;
            }
            files_with_await += usize::from(has_await);
        }

        // A cycle that is wrapped for an `import()` or a `require()` starts as a whole. If one of its modules waits for nothing, the cycle
        // starts where it stands, and so does what waits in front of it.
        let flags = self.graph.meta.items_flags();
        let place_of_last = |cycle: &[usize]| cycle.iter().map(|&it| place[it]).max();
        for cycle in cycles.iter().filter(|it| it.len() > 1) {
            let starts_early = |it: usize| {
                !load.waits[it] && flags[it].wrap != WrapKind::None && self.does_anything(it as u32)
            };
            let last = place_of_last(cycle).filter(|&it| it != usize::MAX);
            if let Some(last) = last
                && cycle.iter().any(|&it| load.waits[it])
                && cycle.iter().any(|&it| starts_early(it))
            {
                load.functions_end = load.functions_end.max(last + 1);
            }
        }

        // The modules of a cycle fail together: none of them runs once one has failed. `__esmAsync()` sees to that too, so either all
        // of them are functions or none is.
        let has_function = |cycle: &[usize]| {
            (cycle.iter()).any(|&it| load.waits[it] && place[it] < load.functions_end)
        };
        let mut functions_of_cycles: Vec<usize> = (0..cycles.len())
            .filter(|&it| cycles[it].len() > 1 && has_function(&cycles[it]))
            .collect();

        // A function that imports a module of a cycle waits for the whole cycle. `__esmAsync()` sees to that, which needs the functions of
        // the cycle if the file doesn't import the last one itself.
        for &file in &load.order[..load.functions_end] {
            let id = file as usize;
            for &import in load.imports[id].iter().filter(|_| load.waits[id]) {
                let last = load.last_of_cycle[import as usize];
                let cycle = cycle_of[import as usize];
                if !load.imports[id].contains(&last)
                    && load.waits[last as usize]
                    && cycle != cycle_of[id]
                {
                    functions_of_cycles.push(cycle as usize);
                }
            }
        }
        functions_of_cycles.sort_numbers();
        functions_of_cycles.dedup();
        // The functions of a cycle start together, where the last of them stands. What the cycle loads in between has to be a function
        // too, or it would run before all of them.
        let mut loaded_by_cycles: Vec<(usize, usize)> = Vec::new();
        for cycle in functions_of_cycles {
            let cycle = &cycles[cycle];
            let first = cycle.iter().map(|&it| place[it]).min();
            // The entry point has no function.
            let last = place_of_last(cycle).filter(|&it| it != usize::MAX);
            if let (Some(first), Some(last)) = (first, last) {
                (cycle.iter()).for_each(|&it| load.is_awaited_for_cycle[it] = true);
                loaded_by_cycles.push((first, last));
            }
        }
        loaded_by_cycles.sort_numbers();
        let wrapper_refs = self.graph.ast.items_wrapper_ref();
        let mut marked_end = 0;
        for (first, last) in loaded_by_cycles {
            for &file in &load.order[first.max(marked_end).min(last)..last] {
                let id = file as usize;
                let can_be_function =
                    wrapper_refs[id].is_valid() && flags[id].wrap != WrapKind::Cjs;
                if can_be_function && (load.waits[id] || self.does_anything(file)) {
                    load.is_awaited_for_cycle[id] = true;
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
