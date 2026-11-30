//! Groups the style sheets behind split `import()`s into the CSS chunks that `__preloadCss` links, so that a page links each sheet once.

use crate::mal_prelude::*;
use bun_alloc::Arena;
use bun_ast::ImportKind;
use bun_collections::{ArrayHashMap, AutoBitSet, DynamicBitSet, MapEntry};

use super::compute_chunks::{css_order_or_log, put_css_chunk_of_js};
use super::find_imported_files_in_css_order::find_imported_files_in_css_order;
use crate::{Chunk, EntryPoint, Index, LinkerContext, chunk};

/// What `find_imported_css_files_in_js_order` found for a JS entry point with `stop_at_split`.
pub(crate) struct CssWalk {
    pub(crate) entry_id: usize,
    /// The entry point has a sheet of its own with all of `sheets`. Otherwise only an `import()` loads it.
    pub(crate) page: bool,
    pub(crate) html: bool,
    pub(crate) sheets: Vec<Index>,
}

/// A CSS module in a walk that takes classes from another one with `composes`.
struct Composes {
    sheet: u32,
    from: u32,
}

/// The sheets with the same load class (`merge_small_chunks`) of the entry points that import them.
struct Group {
    class: AutoBitSet,
    /// The first lazy entry point of `class`: its walk gives the order of `sheets`.
    owner: Option<usize>,
    sheets: Vec<Index>,
    /// Index in `css_chunks`, once `owner` made the chunk.
    css_chunk: u32,
}

struct Groups<'t, 'c> {
    temp: &'t Arena,
    entry_points_len: usize,
    /// Per entry point, the entry points with a live `import()` of it.
    importers: &'c [AutoBitSet],
    load_class: &'c mut dyn FnMut(&AutoBitSet) -> crate::Result<AutoBitSet>,
    /// The entry points whose sheets `__preloadCss` links when an `import()` loads them.
    lazy_entries: AutoBitSet,
    groups: ArrayHashMap<&'t [u8], Group>,
    /// From the bytes of a set of entry points that reach a sheet to the group of the sheet.
    group_of_reach: ArrayHashMap<&'t [u8], Option<usize>>,
    /// Per entry point, the entry points it can lead to through `import()`s.
    loads: Vec<Option<AutoBitSet>>,
}

impl Groups<'_, '_> {
    fn loaded_from(&self, entry_id: usize) -> crate::Result<AutoBitSet> {
        let mut reached = AutoBitSet::init_empty(self.entry_points_len)?;
        reached.set(entry_id);
        loop {
            let mut changed = false;
            for (target, importers) in self.importers.iter().enumerate() {
                if !reached.is_set(target) && importers.has_intersection(&reached) {
                    reached.set(target);
                    changed = true;
                }
            }
            if !changed {
                return Ok(reached);
            }
        }
    }

    /// The group of a sheet that the entry points in `reaching` import. `None`: the sheet of each page that can load it has it.
    fn group_of(&mut self, reaching: &AutoBitSet) -> crate::Result<Option<usize>> {
        let entry_points_len = self.entry_points_len;
        if let Some(&group) = self.group_of_reach.get(&reaching.bytes(entry_points_len)) {
            return Ok(group);
        }
        let mut class = (self.load_class)(reaching)?;
        let group = if class.has_intersection(&self.lazy_entries) {
            // A page that cannot load a lazy entry point of the class never links the group, so it must not split it.
            let members = class.clone()?;
            let mut entries = members.iterator::<true, true>();
            while let Some(entry_id) = entries.next() {
                if self.lazy_entries.is_set(entry_id) {
                    continue;
                }
                if self.loads[entry_id].is_none() {
                    self.loads[entry_id] = Some(self.loaded_from(entry_id)?);
                }
                let loads = self.loads[entry_id].as_ref().expect("set above");
                let mut others = members.iterator::<true, true>();
                let mut loads_one = false;
                while let Some(other) = others.next() {
                    if self.lazy_entries.is_set(other) && loads.is_set(other) {
                        loads_one = true;
                        break;
                    }
                }
                if !loads_one {
                    class.unset(entry_id);
                }
            }
            let key = self.temp.alloc_slice_copy(class.bytes(entry_points_len));
            Some(match self.groups.entry(key) {
                MapEntry::Occupied(group) => group.index(),
                MapEntry::Vacant(group) => {
                    let index = group.index();
                    group.insert(Group {
                        class,
                        owner: None,
                        sheets: Vec::new(),
                        css_chunk: u32::MAX,
                    });
                    index
                }
            })
        } else {
            None
        };
        self.group_of_reach.put(
            self.temp.alloc_slice_copy(reaching.bytes(entry_points_len)),
            group,
        )?;
        Ok(group)
    }
}

/// `sheets` with, before each one, the CSS modules it `composes` from: grouped as sheets, a page gets one copy of each.
fn with_composes(
    this: &LinkerContext,
    sheets: &[Index],
    in_walk: &mut DynamicBitSet,
    composes: &mut Vec<Composes>,
) -> Vec<Index> {
    let import_records = this.graph.ast.items_import_records();
    let css_asts = &this.parse_graph().css_asts;
    let mut expanded: Vec<Index> = Vec::with_capacity(sheets.len());
    let mut stack: Vec<(u32, usize)> = Vec::new();
    for sheet in sheets {
        if in_walk.is_set(sheet.get() as usize) {
            continue;
        }
        in_walk.set(sheet.get() as usize);
        stack.push((sheet.get(), 0));
        while let Some(&(file, next)) = stack.last() {
            let records = import_records[file as usize].as_slice();
            let target = records[next..].iter().position(|record| {
                record.kind == ImportKind::Composes
                    && record.source_index.is_valid()
                    && css_asts[record.source_index.get() as usize].is_some()
            });
            let Some(offset) = target else {
                expanded.push(Index::init(file));
                stack.pop();
                continue;
            };
            let target = records[next + offset].source_index.get();
            stack.last_mut().expect("checked above").1 = next + offset + 1;
            if target != file {
                composes.push(Composes {
                    sheet: file,
                    from: target,
                });
            }
            if !in_walk.is_set(target as usize) {
                in_walk.set(target as usize);
                stack.push((target, 0));
            }
        }
    }
    expanded
}

enum Link {
    Group(usize),
    /// Index in `css_chunks` of the chunk of a sheet that is an `import()` target itself.
    Chunk(u32),
}

/// Fills `lazy_css_chunks` and `covered_css_chunks`. `imported_sheets`: from a sheet that is an `import()` target to its chunk.
pub(crate) fn compute_lazy_css_chunks<'a>(
    this: &LinkerContext<'_, 'a>,
    temp: &Arena,
    log: &mut bun_ast::Log,
    css_chunks: &mut ArrayHashMap<u64, Chunk<'a>>,
    js_chunks: &mut [Chunk<'a>],
    entry_point_to_js_chunk_idx: &[u32],
    mut walks: Vec<CssWalk>,
    imported_sheets: &ArrayHashMap<u32, u32>,
    importers: &[AutoBitSet],
    load_class: &mut dyn FnMut(&AutoBitSet) -> crate::Result<AutoBitSet>,
) -> crate::Result<()> {
    let entry_points_len = this.graph.entry_points.len();
    let entry_source_indices = this.graph.entry_points.items_source_index();
    let kinds = this.graph.files.items_entry_point_kind();
    let sources = this.parse_graph().input_files.items_source();
    let files_len = this.graph.files.len();

    let mut lazy_entries = AutoBitSet::init_empty(entry_points_len)?;
    let mut pages = AutoBitSet::init_empty(entry_points_len)?;
    for walk in &walks {
        // An `import()` of an HTML file does not make the page part of this one.
        let imported = importers[walk.entry_id].find_first_set().is_some();
        if !walk.html && (!walk.page || imported) {
            lazy_entries.set(walk.entry_id);
        }
        if walk.page {
            pages.set(walk.entry_id);
        }
    }
    if lazy_entries.find_first_set().is_none() && imported_sheets.count() == 0 {
        return Ok(());
    }

    // The entry points whose own walk reaches each sheet.
    let mut reached_by: ArrayHashMap<u32, AutoBitSet> = ArrayHashMap::new();
    let mut in_walk = DynamicBitSet::init_empty(files_len)?;
    let mut composes: Vec<Vec<Composes>> = Vec::with_capacity(walks.len());
    for walk in &mut walks {
        in_walk.set_all(false);
        let mut edges = Vec::new();
        walk.sheets = with_composes(this, &walk.sheets, &mut in_walk, &mut edges);
        composes.push(edges);
        for sheet in &walk.sheets {
            match reached_by.entry(sheet.get()) {
                MapEntry::Occupied(bits) => bits.into_mut().set(walk.entry_id),
                MapEntry::Vacant(bits) => {
                    let mut reaching = AutoBitSet::init_empty(entry_points_len)?;
                    reaching.set(walk.entry_id);
                    bits.insert(reaching);
                }
            }
        }
    }

    let mut groups = Groups {
        temp,
        entry_points_len,
        importers,
        load_class,
        lazy_entries,
        groups: ArrayHashMap::new(),
        group_of_reach: ArrayHashMap::new(),
        loads: (0..entry_points_len).map(|_| None).collect(),
    };
    let mut links: Vec<Link> = Vec::new();
    // The groups whose chunk the walk makes.
    let mut owned: Vec<usize> = Vec::new();
    // Per sheet of the walk, its index in `links`.
    let mut link_of_sheet: ArrayHashMap<u32, usize> = ArrayHashMap::new();
    for (walk, composes) in walks.iter().zip(&composes) {
        if !groups.lazy_entries.is_set(walk.entry_id) {
            continue;
        }
        links.clear();
        owned.clear();
        link_of_sheet.clear_retaining_capacity();
        for &sheet in &walk.sheets {
            let reaching = reached_by.get(&sheet.get()).expect("walked above");
            let Some(group_index) = groups.group_of(reaching)? else {
                continue;
            };
            let group = &mut groups.groups.values_mut()[group_index];
            // Otherwise an entry point of the class loads first, and links it.
            if !group.class.is_set(walk.entry_id) {
                continue;
            }
            if let Some(&css_chunk) = imported_sheets.get(&sheet.get()) {
                link_of_sheet.put(sheet.get(), links.len())?;
                links.push(Link::Chunk(css_chunk));
                continue;
            }
            // Every entry point of the class reaches every sheet of the group.
            if group.owner.is_none() {
                group.owner = Some(walk.entry_id);
                owned.push(group_index);
            }
            if group.owner == Some(walk.entry_id) {
                group.sheets.push(sheet);
            }
            let link = (links.iter())
                .position(|link| matches!(link, Link::Group(linked) if *linked == group_index));
            link_of_sheet.put(sheet.get(), link.unwrap_or(links.len()))?;
            if link.is_none() {
                links.push(Link::Group(group_index));
            }
        }

        if !owned.is_empty() {
            // A CSS module that a sheet `composes` from is a sheet of the walk: its own group or a page has it.
            in_walk.set_all(false);
            for sheet in &walk.sheets {
                in_walk.set(sheet.get() as usize);
            }
            let source_index = entry_source_indices[walk.entry_id];
            for &group_index in &owned {
                let group = &mut groups.groups.values_mut()[group_index];
                let css_order =
                    find_imported_files_in_css_order(this, group.sheets.as_slice(), Some(&in_walk));
                let css_order = css_order_or_log(log, sources, css_order);
                // Named after the `import()` target if only it brings the group, else after the group's first sheet.
                let own = group.class.count() == 1
                    && kinds[source_index as usize] == EntryPoint::Kind::DynamicImport;
                let entry_point_id = walk.entry_id as chunk::EntryPointId;
                group.css_chunk = put_css_chunk_of_js(
                    css_chunks,
                    css_order,
                    if own {
                        chunk::EntryPoint::entry_point(source_index, entry_point_id)
                    } else {
                        chunk::EntryPoint::non_entry_point(source_index, entry_point_id)
                    },
                    &group.class,
                    chunk::Flags::empty(),
                    if own {
                        None
                    } else {
                        group.sheets.first().copied()
                    },
                )?;
            }
        }

        let css_chunk_of = |link: &Link| match *link {
            Link::Group(group_index) => groups.groups.values()[group_index].css_chunk,
            Link::Chunk(css_chunk) => css_chunk,
        };
        let is_own = |link: &Link| matches!(link, Link::Group(group_index) if groups.groups.values()[*group_index].class.count() == 1);
        // A group that other entry points bring too can already be on the page, so what only this one brings comes last.
        let mut order: Vec<usize> = Vec::with_capacity(links.len());
        for own in [false, true] {
            order.extend((0..links.len()).filter(|&link| is_own(&links[link]) == own));
        }
        // `(before, after)` in `links`: a CSS module follows the modules it `composes` from.
        let mut must_follow: Vec<(usize, usize)> = Vec::new();
        for edge in composes {
            if let (Some(&after), Some(&before)) = (
                link_of_sheet.get(&edge.sheet),
                link_of_sheet.get(&edge.from),
            ) && after != before
            {
                must_follow.push((before, after));
            }
        }
        let mut linked: Vec<u32> = Vec::with_capacity(links.len());
        let mut own_chunk: Option<u32> = None;
        let mut placed = vec![false; links.len()];
        for _ in 0..links.len() {
            // The first in `order` that follows nothing unplaced; a `composes` cycle keeps `order`.
            let ready = |link: &usize| {
                !placed[*link]
                    && !(must_follow.iter())
                        .any(|&(before, after)| after == *link && !placed[before])
            };
            let next = (order.iter().copied().find(|link| ready(link)))
                .or_else(|| order.iter().copied().find(|&link| !placed[link]))
                .expect("one is not placed");
            placed[next] = true;
            let css_chunk = css_chunk_of(&links[next]);
            if is_own(&links[next]) {
                own_chunk = Some(css_chunk);
            }
            if !linked.contains(&css_chunk) {
                linked.push(css_chunk);
            }
        }
        let js_chunk = &mut js_chunks[entry_point_to_js_chunk_idx[walk.entry_id] as usize];
        if let chunk::Content::Javascript(js) = &mut js_chunk.content {
            if !walk.page {
                // `cssBundle` in the metafile: what only this chunk brings, or else the first file it links.
                js.css_chunks =
                    (own_chunk.or_else(|| linked.first().copied()).into_iter()).collect();
            }
            js.lazy_css_chunks = linked.into_boxed_slice();
        }
    }

    // What the sheet of each page already holds.
    let mut covered: Vec<Vec<u32>> = vec![Vec::new(); entry_points_len];
    for group in groups.groups.values() {
        if group.css_chunk == u32::MAX {
            continue;
        }
        let mut entries = group.class.iterator::<true, true>();
        while let Some(entry_id) = entries.next() {
            if pages.is_set(entry_id) {
                covered[entry_id].push(group.css_chunk);
            }
        }
    }
    for (&sheet, &css_chunk) in imported_sheets.keys().iter().zip(imported_sheets.values()) {
        if let Some(reaching) = reached_by.get(&sheet) {
            let mut entries = reaching.iterator::<true, true>();
            while let Some(entry_id) = entries.next() {
                if pages.is_set(entry_id) {
                    covered[entry_id].push(css_chunk);
                }
            }
        }
    }
    for (entry_id, mut covered) in covered.into_iter().enumerate() {
        if covered.is_empty() {
            continue;
        }
        let js_chunk = &mut js_chunks[entry_point_to_js_chunk_idx[entry_id] as usize];
        if let chunk::Content::Javascript(js) = &mut js_chunk.content {
            covered.sort_unstable();
            covered.dedup();
            covered.retain(|css_chunk| !js.css_chunks.contains(css_chunk));
            js.covered_css_chunks = covered.into_boxed_slice();
        }
    }
    Ok(())
}
