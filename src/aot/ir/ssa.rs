#[cfg(test)]
mod tests;

use bun_sort::SortByNumber;
use core::ops::ControlFlow;

use rustc_hash::{FxHashMap, FxHashSet};
use smallvec::SmallVec;

use super::builder::{
    ENTRY_BLOCK, Edge, FunctionBuilder, ListInArena, LocalVariable, PendingBlock, PendingTarget,
    Place, TargetsByBlock, recycle_vector,
};
use super::generated::{Opcode, TerminatorKind};
use super::ids::{ABSENT_WORD, BlockId, Id, TypeId, ValueId};

const MAX_SPARE_DEFINITIONS: usize = 1 << 10;
const MAX_SPARE_OBSERVED_VALUES: usize = 1 << 10;
const MAX_SPARE_BLOCK_STATES: usize = 1 << 12;
const MAX_SPARE_PENDING_READS: usize = 1 << 12;
const MAX_SPARE_VARIABLES: usize = 1 << 12;
pub(super) const MAX_SHORTCUT_DEFINITION_BLOCKS: usize = 8;
const PARAMETER_NOT_YET_MADE: ValueId = ValueId::from_word(ABSENT_WORD - 1);
const NO_NARROWING: u32 = 0;

type Predecessors = SmallVec<[BlockId; 2]>;

#[derive(Default)]
struct Definitions(FxHashMap<u64, ValueId>);

impl Definitions {
    #[inline]
    fn key(block: BlockId, variable: LocalVariable) -> u64 {
        ((block.index() as u64) << 32) | u64::from(variable.0)
    }

    #[inline]
    fn get(&self, block: BlockId, variable: LocalVariable) -> Option<ValueId> {
        self.0.get(&Definitions::key(block, variable)).copied()
    }

    #[inline]
    fn insert(&mut self, block: BlockId, variable: LocalVariable, value: ValueId) {
        self.0.insert(Definitions::key(block, variable), value);
    }
}

#[derive(Default)]
struct BlockState {
    predecessors: ListInArena,
    is_sealed: bool,
    is_loop_header: bool,
    incomplete_variables: ListInArena,
    modified_variables: ListInArena,
    parameter_variables: ListInArena,
    dominator: Option<DominatorLink>,
    ended_at: u32,
    defined_variables: ListInArena,
    narrowings: u32,
}

#[derive(Copy, Clone)]
struct DominatorLink {
    parent: BlockId,
    jump: BlockId,
    depth: u32,
    root: BlockId,
    ordered_from: u32,
}

impl DominatorLink {
    fn root(block: BlockId) -> DominatorLink {
        DominatorLink {
            parent: block,
            jump: block,
            depth: 0,
            root: block,
            ordered_from: 0,
        }
    }
}

enum Shortcut {
    No,
    To(BlockId),
    Value(ValueId),
}

#[derive(Copy, Clone)]
enum StoreCount {
    Never,
    Once {
        value: ValueId,
        block: BlockId,
        has_narrowings: bool,
    },
    Many,
}

struct VariableState {
    declared: Option<TypeId>,
    stores: StoreCount,
    definition_blocks: ListInArena,
    is_narrowed: bool,
    are_definitions_ordered: bool,
    place_among_modified: u32,
}

/// The variables that tests above a block have narrowed: a trie over the bits of the variables, shared with the blocks above.
#[derive(Copy, Clone)]
enum Narrowing {
    Of(LocalVariable, ValueId),
    Fork { bit: u32, sides: [u32; 2] },
}

struct NarrowedName {
    value: ValueId,
    origin: ValueId,
    depth: u32,
    block: BlockId,
    read_count: u32,
}

struct PendingJoin {
    block: BlockId,
    parameter: ValueId,
    predecessors: Predecessors,
    next: usize,
    single_value: Option<ValueId>,
}

enum PendingRead {
    SinglePredecessor(BlockId),
    Join(PendingJoin),
}

#[derive(Default)]
pub(super) struct SsaState {
    states: Vec<BlockState>,
    listed_blocks: Vec<BlockId>,
    listed_variables: Vec<LocalVariable>,
    definitions: Definitions,
    pending_reads: Vec<PendingRead>,
    headers_with_late_parameters: Vec<BlockId>,
    observed_values: FxHashSet<ValueId>,
    variables: Vec<VariableState>,
    narrowed_from: FxHashMap<ValueId, NarrowedName>,
    narrowings: Vec<Narrowing>,
    ended_block_count: u32,
    #[cfg(test)]
    steps_through_every_join: bool,
}

impl SsaState {
    pub(super) fn recycle(mut self) -> SsaState {
        if self.narrowed_from.capacity() > MAX_SPARE_DEFINITIONS {
            self.narrowed_from = FxHashMap::default();
        }
        self.narrowed_from.clear();
        if self.definitions.0.capacity() > MAX_SPARE_DEFINITIONS {
            self.definitions = Definitions::default();
        }
        if self.observed_values.capacity() > MAX_SPARE_OBSERVED_VALUES {
            self.observed_values = FxHashSet::default();
        }
        self.definitions.0.clear();
        self.observed_values.clear();
        SsaState {
            states: recycle_vector(self.states, MAX_SPARE_BLOCK_STATES),
            listed_blocks: recycle_vector(self.listed_blocks, 4 * MAX_SPARE_BLOCK_STATES),
            listed_variables: recycle_vector(self.listed_variables, MAX_SPARE_VARIABLES),
            pending_reads: recycle_vector(self.pending_reads, MAX_SPARE_PENDING_READS),
            variables: recycle_vector(self.variables, MAX_SPARE_VARIABLES),
            narrowings: recycle_vector(self.narrowings, MAX_SPARE_VARIABLES),
            ended_block_count: 0,
            ..self
        }
    }

    #[inline]
    pub(super) fn add_block(&mut self) {
        self.states.push(BlockState::default());
    }

    #[inline]
    pub(super) fn add_predecessor(&mut self, block: BlockId, predecessor: BlockId) {
        let predecessors = &mut self.states[block.index()].predecessors;
        predecessors.push(&mut self.listed_blocks, predecessor);
    }

    #[inline]
    fn predecessors_of(&self, block: BlockId) -> &[BlockId] {
        let predecessors = self.states[block.index()].predecessors;
        predecessors.items(&self.listed_blocks)
    }

    #[inline]
    pub(super) fn is_sealed(&self, block: BlockId) -> bool {
        self.states[block.index()].is_sealed
    }

    #[inline]
    pub(super) fn is_loop_header(&self, block: BlockId) -> bool {
        self.states[block.index()].is_loop_header
    }

    #[inline]
    pub(super) fn predecessor_count(&self, block: BlockId) -> usize {
        self.states[block.index()].predecessors.len()
    }

    #[inline]
    pub(super) fn variable_count(&self) -> u32 {
        self.variables.len() as u32
    }

    #[inline]
    pub(super) fn create_variable(&mut self, declared: Option<TypeId>) -> LocalVariable {
        let variable = LocalVariable(self.variable_count());
        self.variables.push(VariableState {
            declared,
            stores: StoreCount::Never,
            definition_blocks: ListInArena::default(),
            is_narrowed: false,
            are_definitions_ordered: false,
            place_among_modified: 0,
        });
        variable
    }

    #[inline]
    #[optimize(speed)]
    fn record_definition_block(&mut self, variable: LocalVariable, block: BlockId) {
        let state = &mut self.variables[variable.0 as usize];
        if state.are_definitions_ordered {
            return self.record_ordered_definition(variable, block);
        }
        let recorded = state.definition_blocks.items(&self.listed_blocks);
        if recorded.contains(&block) {
            return;
        }
        state.definition_blocks.push(&mut self.listed_blocks, block);
        if state.definition_blocks.len() > MAX_SHORTCUT_DEFINITION_BLOCKS {
            state.are_definitions_ordered = true;
            let recorded = state.definition_blocks.items(&self.listed_blocks);
            let mut blocks: SmallVec<[BlockId; 16]> = SmallVec::from_slice(recorded);
            state.definition_blocks.clear();
            blocks.sort_by_number(|block| self.states[block.index()].ended_at);
            for block in blocks {
                self.record_ordered_definition(variable, block);
            }
        }
    }

    fn record_ordered_definition(&mut self, variable: LocalVariable, block: BlockId) {
        let state = &mut self.states[block.index()];
        let ended_at = state.ended_at;
        if ended_at == 0 {
            let defined = state.defined_variables.items(&self.listed_variables);
            if defined.last() != Some(&variable) {
                let defined = &mut state.defined_variables;
                defined.push(&mut self.listed_variables, variable);
            }
            return;
        }
        let mut blocks = self.variables[variable.0 as usize].definition_blocks;
        let (items, states) = (blocks.items(&self.listed_blocks), &self.states);
        let place = match items.last() {
            Some(last) if states[last.index()].ended_at >= ended_at => {
                items.partition_point(|listed| states[listed.index()].ended_at < ended_at)
            }
            _ => items.len(),
        };
        if items.get(place) != Some(&block) {
            blocks.push(&mut self.listed_blocks, block);
            blocks.items_mut(&mut self.listed_blocks)[place..].rotate_right(1);
            self.variables[variable.0 as usize].definition_blocks = blocks;
        }
    }

    #[inline]
    pub(super) fn end_block(&mut self, block: BlockId) {
        self.ended_block_count += 1;
        let state = &mut self.states[block.index()];
        state.ended_at = self.ended_block_count;
        let defined = core::mem::take(&mut state.defined_variables);
        for index in 0..defined.len() {
            let variable = defined.items(&self.listed_variables)[index];
            self.record_ordered_definition(variable, block);
        }
    }

    fn find_shortcut_in_order_of_ends(
        &self,
        definition_blocks: &[BlockId],
        block: BlockId,
        current: DominatorLink,
    ) -> Shortcut {
        #[cfg(test)]
        if self.steps_through_every_join {
            return Shortcut::No;
        }
        let ended_at = |block: BlockId| self.states[block.index()].ended_at;
        let end = match ended_at(block) {
            0 => u32::MAX,
            end => end,
        };
        let is_earlier = |other: &BlockId| ended_at(*other) < end;
        let last = match definition_blocks.last() {
            Some(last) if !is_earlier(last) => {
                definition_blocks[..definition_blocks.partition_point(is_earlier)].last()
            }
            last => last,
        };
        let last_end = last.map_or(0, |last| ended_at(*last));
        let (mut found, mut link) = (block, current);
        while link.depth > current.ordered_from && ended_at(link.parent) >= last_end {
            found = match self.states[link.jump.index()].dominator {
                Some(jump)
                    if jump.depth >= current.ordered_from && ended_at(link.jump) >= last_end =>
                {
                    link.jump
                }
                _ => link.parent,
            };
            let Some(next) = self.states[found.index()].dominator else {
                return Shortcut::No;
            };
            link = next;
        }
        if found == block {
            Shortcut::No
        } else {
            Shortcut::To(found)
        }
    }

    #[inline]
    fn record_observed_value(&mut self, value: ValueId, first_value_of_read: usize) {
        if value.index() >= first_value_of_read && !self.pending_reads.is_empty() {
            self.observed_values.insert(value);
        }
    }

    #[inline]
    fn origin_of(&self, value: ValueId) -> ValueId {
        if self.narrowed_from.is_empty() {
            return value;
        }
        let name = self.narrowed_from.get(&value);
        name.map_or(value, |name| name.origin)
    }

    fn record_narrowed_name(&mut self, narrowed: ValueId, value: ValueId, block: BlockId) {
        let tested = self.narrowed_from.get(&value);
        let name = NarrowedName {
            value,
            origin: tested.map_or(value, |tested| tested.origin),
            depth: tested.map_or(0, |tested| tested.depth) + 1,
            block,
            read_count: 0,
        };
        self.narrowed_from.insert(narrowed, name);
    }

    fn find_value_behind_tests(&self, first: ValueId, second: ValueId) -> Option<ValueId> {
        let origin = self.origin_of(first);
        if origin != self.origin_of(second) {
            return None;
        }
        let (mut first, mut second) = (first, second);
        while first != second {
            if first == origin || second == origin {
                return Some(origin);
            }
            let (first_name, second_name) =
                (&self.narrowed_from[&first], &self.narrowed_from[&second]);
            if first_name.depth >= second_name.depth {
                first = first_name.value;
            }
            if second_name.depth >= first_name.depth {
                second = second_name.value;
            }
        }
        Some(first)
    }

    #[inline]
    fn count_read(&mut self, value: ValueId) {
        if !self.narrowed_from.is_empty() {
            self.count_read_of_narrowed_name(value);
        }
    }

    #[inline(never)]
    fn count_read_of_narrowed_name(&mut self, value: ValueId) {
        if let Some(name) = self.narrowed_from.get_mut(&value) {
            name.read_count += 1;
        }
    }

    fn take_back_read(&mut self, value: ValueId) {
        if let Some(name) = self.narrowed_from.get_mut(&value) {
            name.read_count -= 1;
        }
    }

    pub(super) fn unread_names(&self) -> impl Iterator<Item = (ValueId, BlockId)> {
        let names = self.narrowed_from.iter();
        let unread = names.filter(|(_, name)| name.read_count == 0);
        unread.map(|(&narrowed, name)| (narrowed, name.block))
    }

    fn join_arriving_values(
        &self,
        variable: LocalVariable,
        first: ValueId,
        second: ValueId,
    ) -> Option<ValueId> {
        if first == second {
            return Some(first);
        }
        let is_narrowed = self.variables[variable.0 as usize].is_narrowed;
        is_narrowed
            .then(|| self.find_value_behind_tests(first, second))
            .flatten()
    }

    fn find_dominating_store(&self, variable: LocalVariable, block: BlockId) -> Option<ValueId> {
        let state = &self.variables[variable.0 as usize];
        let StoreCount::Once {
            value,
            block: definition_block,
            has_narrowings,
        } = state.stores
        else {
            return None;
        };
        if !self.dominates(definition_block, block) {
            return None;
        }
        if !has_narrowings {
            return Some(value);
        }
        let narrowed = self.find_narrowing(variable, block);
        Some(narrowed.unwrap_or(value))
    }

    #[inline]
    fn find_narrowing(&self, variable: LocalVariable, block: BlockId) -> Option<ValueId> {
        let mut place = self.states[block.index()].narrowings;
        while place != NO_NARROWING {
            match self.narrowings[place as usize - 1] {
                Narrowing::Of(other, narrowed) => return (other == variable).then_some(narrowed),
                Narrowing::Fork { bit, sides } => place = sides[side_of(variable, bit)],
            }
        }
        None
    }

    fn push_narrowing(&mut self, narrowing: Narrowing) -> u32 {
        self.narrowings.push(narrowing);
        self.narrowings.len() as u32
    }

    fn add_narrowing(&mut self, variable: LocalVariable, narrowed: ValueId, block: BlockId) {
        let mut forks: SmallVec<[(u32, u32, [u32; 2]); 16]> = SmallVec::new();
        let mut place = self.states[block.index()].narrowings;
        let mut added = self.push_narrowing(Narrowing::Of(variable, narrowed));
        while place != NO_NARROWING {
            match self.narrowings[place as usize - 1] {
                Narrowing::Of(other, _) if other == variable => break,
                Narrowing::Of(other, _) => {
                    let bit = (other.0 ^ variable.0).trailing_zeros();
                    let kept = forks.partition_point(|fork| fork.1 < bit);
                    let beside = forks.get(kept).map_or(place, |fork| fork.0);
                    forks.truncate(kept);
                    let mut sides = [beside; 2];
                    sides[side_of(variable, bit)] = added;
                    added = self.push_narrowing(Narrowing::Fork { bit, sides });
                    break;
                }
                Narrowing::Fork { bit, sides } => {
                    forks.push((place, bit, sides));
                    place = sides[side_of(variable, bit)];
                }
            }
        }
        for &(_, bit, mut sides) in forks.iter().rev() {
            sides[side_of(variable, bit)] = added;
            added = self.push_narrowing(Narrowing::Fork { bit, sides });
        }
        self.states[block.index()].narrowings = added;
    }

    #[inline]
    fn dominates(&self, above: BlockId, block: BlockId) -> bool {
        let dominator = self.states[above.index()].dominator;
        dominator.is_some_and(|link| self.ancestor_at(block, link.depth) == Some(above))
    }

    fn find_shortcut(&self, variable: LocalVariable, block: BlockId) -> Shortcut {
        let Some(current) = self.states[block.index()].dominator else {
            return Shortcut::No;
        };
        let state = &self.variables[variable.0 as usize];
        let definition_blocks = state.definition_blocks.items(&self.listed_blocks);
        if state.are_definitions_ordered {
            return self.find_shortcut_in_order_of_ends(definition_blocks, block, current);
        }
        let mut nearest: Option<(u32, bool)> = None;
        for &definition_block in definition_blocks {
            let dominator = self.states[definition_block.index()].dominator;
            if dominator.is_none_or(|dominator| dominator.root != current.root) {
                continue;
            }
            let Some(ancestor) = self.lowest_common_ancestor(definition_block, block) else {
                continue;
            };
            if ancestor == block && definition_block != block {
                continue;
            }
            let dominator = self.states[ancestor.index()].dominator;
            let depth = dominator.map_or(0, |dominator| dominator.depth);
            let level = if ancestor == definition_block {
                (depth, true)
            } else {
                (depth + 1, false)
            };
            nearest = nearest.max(Some(level));
        }
        match nearest {
            None if current.root != block => Shortcut::To(current.root),
            None => Shortcut::No,
            Some((depth, _)) if depth >= current.depth => Shortcut::No,
            Some((depth, is_definition)) => match (self.ancestor_at(block, depth), is_definition) {
                (Some(definition_block), true) => {
                    match self.definitions.get(definition_block, variable) {
                        Some(PARAMETER_NOT_YET_MADE) => Shortcut::To(definition_block),
                        Some(definition) => Shortcut::Value(definition),
                        None => Shortcut::No,
                    }
                }
                (Some(join), false) => Shortcut::To(join),
                (None, _) => Shortcut::No,
            },
        }
    }

    #[optimize(speed)]
    fn ancestor_at(&self, mut block: BlockId, depth: u32) -> Option<BlockId> {
        loop {
            let dominator = self.states[block.index()].dominator?;
            if dominator.depth <= depth {
                return Some(block);
            }
            let jump = self.states[dominator.jump.index()].dominator?;
            block = if jump.depth >= depth {
                dominator.jump
            } else {
                dominator.parent
            };
        }
    }

    #[optimize(speed)]
    fn lowest_common_ancestor(&self, a: BlockId, b: BlockId) -> Option<BlockId> {
        let depth_a = self.states[a.index()].dominator?.depth;
        let depth_b = self.states[b.index()].dominator?.depth;
        let depth = depth_a.min(depth_b);
        let (mut a, mut b) = (self.ancestor_at(a, depth)?, self.ancestor_at(b, depth)?);
        while a != b {
            let dominator_a = self.states[a.index()].dominator?;
            let dominator_b = self.states[b.index()].dominator?;
            if dominator_a.depth == 0 {
                return None;
            }
            (a, b) = if dominator_a.jump != dominator_b.jump {
                (dominator_a.jump, dominator_b.jump)
            } else {
                (dominator_a.parent, dominator_b.parent)
            };
        }
        Some(a)
    }

    fn link_dominator(&mut self, block: BlockId) {
        if self.states[block.index()].is_loop_header {
            self.link_loop_headers(block);
            return;
        }
        let mut headers = self.predecessors_of(block).iter();
        if headers.any(|&predecessor| self.is_unlinked_loop_header(predecessor)) {
            for index in 0..self.predecessor_count(block) {
                self.link_loop_headers(self.predecessors_of(block)[index]);
            }
        }
        let link = self.find_link_below(block, self.predecessors_of(block));
        self.set_dominator(block, link);
    }

    #[inline]
    fn set_dominator(&mut self, block: BlockId, link: DominatorLink) {
        let narrowings = self.states[link.parent.index()].narrowings;
        let state = &mut self.states[block.index()];
        state.dominator = Some(link);
        state.narrowings = narrowings;
    }

    #[inline]
    fn is_unlinked_loop_header(&self, block: BlockId) -> bool {
        let state = &self.states[block.index()];
        state.is_loop_header && state.dominator.is_none()
    }

    fn link_loop_headers(&mut self, mut block: BlockId) {
        let mut unlinked: SmallVec<[BlockId; 4]> = SmallVec::new();
        loop {
            let state = &mut self.states[block.index()];
            if !state.is_loop_header || state.dominator.is_some() {
                break;
            }
            state.dominator = Some(DominatorLink::root(block));
            unlinked.push(block);
            let Some(&entering) = self.predecessors_of(block).first() else {
                break;
            };
            block = entering;
        }
        for &header in unlinked.iter().rev() {
            if let Some(&entering) = self.predecessors_of(header).first() {
                self.link_below(header, &[entering]);
            }
        }
    }

    fn link_below(&mut self, block: BlockId, predecessors: &[BlockId]) {
        let link = self.find_link_below(block, predecessors);
        self.set_dominator(block, link);
    }

    #[inline]
    #[optimize(speed)]
    fn find_link_below(&self, block: BlockId, predecessors: &[BlockId]) -> DominatorLink {
        let mut parent = None;
        let mut is_first = true;
        let (mut is_ordered, mut last_end, mut ordered_from) = (true, 0, 0);
        for &predecessor in predecessors {
            let state = &self.states[predecessor.index()];
            let dominator = state.dominator;
            if dominator.is_some_and(|dominator| self.is_never_entered(dominator.root)) {
                is_ordered &= dominator.is_some_and(|dominator| dominator.root == predecessor);
                continue;
            }
            is_ordered &= state.ended_at != 0;
            last_end = last_end.max(state.ended_at);
            ordered_from = ordered_from.max(dominator.map_or(u32::MAX, |link| link.ordered_from));
            parent = if is_first {
                dominator.map(|_| predecessor)
            } else {
                parent.and_then(|parent| self.lowest_common_ancestor(parent, predecessor))
            };
            is_first = false;
        }
        let link = parent.and_then(|parent| {
            let dominator = self.states[parent.index()].dominator?;
            if dominator.root == block {
                return None;
            }
            let jump = self.states[dominator.jump.index()].dominator?;
            let next_jump = self.states[jump.jump.index()].dominator?;
            let is_even = dominator.depth - jump.depth == jump.depth - next_jump.depth;
            let own_end = self.states[block.index()].ended_at;
            let is_in_order = is_ordered
                && ordered_from <= dominator.depth
                && (own_end == 0 || last_end < own_end);
            Some(DominatorLink {
                parent,
                jump: if is_even { jump.jump } else { parent },
                depth: dominator.depth + 1,
                root: dominator.root,
                ordered_from: if is_in_order {
                    dominator.ordered_from
                } else {
                    dominator.depth + 1
                },
            })
        });
        link.unwrap_or_else(|| DominatorLink::root(block))
    }

    #[inline]
    fn is_never_entered(&self, block: BlockId) -> bool {
        if block == ENTRY_BLOCK {
            return false;
        }
        let state = &self.states[block.index()];
        state.is_sealed && state.predecessors.is_empty()
    }

    #[optimize(speed)]
    fn unique_predecessors(&self, block: BlockId) -> Predecessors {
        let mut predecessors = Predecessors::new();
        let mut is_sorted = true;
        for &predecessor in self.predecessors_of(block) {
            if self.is_never_entered(predecessor) || predecessors.last() == Some(&predecessor) {
                continue;
            }
            is_sorted &= predecessors.last() < Some(&predecessor);
            predecessors.push(predecessor);
        }
        if !is_sorted {
            predecessors.sort_numbers();
            predecessors.dedup();
        }
        predecessors
    }
}

#[inline]
fn for_each_edge_target(
    predecessor: &mut PendingBlock,
    targets: &mut [PendingTarget],
    by_block: &TargetsByBlock,
    block: BlockId,
    mut visit: impl FnMut(&mut PendingTarget),
) {
    if let Some(terminator) = &predecessor.terminator {
        if let Some(places) = by_block.find(&terminator.targets, block) {
            for place in places {
                visit(&mut targets[place.1 as usize]);
            }
        } else {
            let own = terminator.targets.start as usize..terminator.targets.end as usize;
            for target in &mut targets[own] {
                if target.block == block {
                    visit(target);
                }
            }
        }
    }
    if let Some(covering) = &mut predecessor.covering
        && covering.edge.block == block
    {
        visit(&mut covering.edge);
    }
}

#[inline]
fn side_of(variable: LocalVariable, bit: u32) -> usize {
    (variable.0 >> bit & 1) as usize
}

fn lay_in_order(items: &mut [ValueId], order: &[(u32, u32)]) {
    debug_assert_eq!(items.len(), order.len());
    let former: SmallVec<[ValueId; 8]> = items.iter().copied().collect();
    for (item, &(_, place)) in items.iter_mut().zip(order) {
        *item = former[place as usize];
    }
}

impl FunctionBuilder {
    #[optimize(speed)]
    pub fn write_variable(&mut self, variable: LocalVariable, value: ValueId) {
        if self.must_split_before_store(variable) {
            self.split_current_block();
        }
        self.define_variable(variable, value);
    }

    pub fn write_variable_kept_in_field(&mut self, variable: LocalVariable, value: ValueId) {
        let covering = self.handler_of(self.current_block);
        if !covering.is_some_and(|covering| covering.reads_fields)
            && self.must_split_before_store(variable)
        {
            self.split_current_block();
        }
        self.define_variable(variable, value);
    }

    #[optimize(speed)]
    fn define_variable(&mut self, variable: LocalVariable, value: ValueId) {
        let (block, is_open) = (self.current_block, self.is_open());
        self.ssa.definitions.insert(block, variable, value);
        self.ssa.record_definition_block(variable, block);
        let stores = &mut self.ssa.variables[variable.0 as usize].stores;
        *stores = match *stores {
            StoreCount::Never => StoreCount::Once {
                value,
                block,
                has_narrowings: false,
            },
            StoreCount::Once {
                block: definition_block,
                has_narrowings,
                ..
            } if definition_block == block && is_open => StoreCount::Once {
                value,
                block,
                has_narrowings,
            },
            StoreCount::Once { .. } | StoreCount::Many => StoreCount::Many,
        };
    }

    pub fn write_variable_at(&mut self, place: Place, variable: LocalVariable, value: ValueId) {
        let covering = self.handler_of(place.block);
        assert!(
            covering.is_none_or(|covering| variable.0 >= covering.visible_variable_count),
            "a store that a handler sees begins a block"
        );
        let state = &mut self.ssa.variables[variable.0 as usize];
        debug_assert!(matches!(state.stores, StoreCount::Never));
        state.stores = StoreCount::Once {
            value,
            block: place.block,
            has_narrowings: false,
        };
        self.ssa.definitions.insert(place.block, variable, value);
        self.ssa.record_definition_block(variable, place.block);
    }

    pub fn value_behind_tests(&self, value: ValueId) -> ValueId {
        self.ssa.origin_of(value)
    }

    pub fn write_narrowed_variable(
        &mut self,
        variable: LocalVariable,
        narrowed: ValueId,
        value: ValueId,
    ) {
        let block = self.current_block;
        self.ssa.record_narrowed_name(narrowed, value, block);
        self.ssa.variables[variable.0 as usize].is_narrowed = true;
        self.write_variable(variable, narrowed);
    }

    pub fn narrow_stable_variable(
        &mut self,
        variable: LocalVariable,
        narrowed: ValueId,
        value: ValueId,
    ) {
        let block = self.current_block;
        let stores = &mut self.ssa.variables[variable.0 as usize].stores;
        let StoreCount::Once { has_narrowings, .. } = stores else {
            return self.write_narrowed_variable(variable, narrowed, value);
        };
        *has_narrowings = true;
        self.ssa.record_narrowed_name(narrowed, value, block);
        debug_assert!(
            self.is_open() && self.ssa.states[block.index()].dominator.is_some(),
            "the blocks below begin with what is narrowed here"
        );
        self.ssa.add_narrowing(variable, narrowed, block);
    }

    pub fn is_undefined(&self, value: ValueId) -> bool {
        self.opcode_of(value) == Some(Opcode::Undefined)
    }

    pub fn is_absent(&self, value: ValueId) -> bool {
        self.opcode_of(value) == Some(Opcode::Absent)
    }

    pub fn is_undefined_or_null(&self, value: ValueId) -> bool {
        matches!(
            self.opcode_of(value),
            Some(Opcode::Undefined | Opcode::Null)
        )
    }

    pub fn is_constant(&self, value: ValueId) -> bool {
        matches!(
            self.opcode_of(value),
            Some(
                Opcode::Undefined
                    | Opcode::Null
                    | Opcode::Boolean
                    | Opcode::Integer
                    | Opcode::Double
                    | Opcode::String
                    | Opcode::BigInt
            )
        )
    }

    pub fn is_new_closure(&self, value: ValueId) -> bool {
        matches!(self.opcode_of(value), Some(Opcode::NewClosure))
    }

    fn must_split_before_store(&self, variable: LocalVariable) -> bool {
        let block = &self.blocks[self.current_block.index()];
        let Some(covering) = block.handler() else {
            return false;
        };
        let is_visible = variable.0 < covering.visible_variable_count;
        self.is_open() && is_visible && block.value_count != 0
    }

    fn split_current_block(&mut self) {
        let covering = self.handler_of(self.current_block);
        let next = self.create_block(covering);
        self.terminate(TerminatorKind::Jump, &[], &[Edge::to(next)]);
        self.seal(next);
        self.switch_to(next);
    }

    pub fn declare_loop_header(&mut self, block: BlockId, modified: &[LocalVariable]) {
        let pending = &self.blocks[block.index()];
        debug_assert!(
            !self.ssa.is_sealed(block),
            "a loop header is declared before its back edges"
        );
        debug_assert!(
            pending.variable_parameters.is_empty(),
            "a loop header has no variable parameter yet"
        );
        self.ssa.states[block.index()].is_loop_header = true;
        for &variable in modified {
            if self.ssa.definitions.get(block, variable).is_none() {
                self.record_computed_definition(variable, block, PARAMETER_NOT_YET_MADE);
                let modified_variables = &mut self.ssa.states[block.index()].modified_variables;
                modified_variables.push(&mut self.ssa.listed_variables, variable);
            }
        }
    }

    #[optimize(speed)]
    pub fn seal(&mut self, block: BlockId) {
        let state = &mut self.ssa.states[block.index()];
        if state.is_sealed {
            return;
        }
        state.is_sealed = true;
        let has_incomplete_variables = !state.incomplete_variables.is_empty();
        self.ssa.link_dominator(block);
        if has_incomplete_variables {
            self.complete_variables(block);
        }
    }

    fn complete_variables(&mut self, block: BlockId) {
        let state = &mut self.ssa.states[block.index()];
        let incomplete_variables = core::mem::take(&mut state.incomplete_variables);
        let modified_variables = state.modified_variables;
        if incomplete_variables.len() > 1 && !modified_variables.is_empty() {
            self.order_parameters_as_declared(block, incomplete_variables, modified_variables);
        }
        if !modified_variables.is_empty() {
            self.ssa.states[block.index()].parameter_variables = incomplete_variables;
        }
        for index in 0..incomplete_variables.len() {
            let variable = incomplete_variables.items(&self.ssa.listed_variables)[index];
            for predecessor in self.ssa.unique_predecessors(block) {
                let value = self.read_variable_in(variable, predecessor);
                self.append_argument(predecessor, block, value);
            }
        }
    }

    fn order_parameters_as_declared(
        &mut self,
        block: BlockId,
        incomplete_variables: ListInArena,
        modified_variables: ListInArena,
    ) {
        let parameters = self.blocks[block.index()].variable_parameters;
        if parameters.len() != incomplete_variables.len() {
            return;
        }
        for place in 0..modified_variables.len() {
            let variable = modified_variables.items(&self.ssa.listed_variables)[place];
            self.ssa.variables[variable.0 as usize].place_among_modified = place as u32;
        }
        let variables = incomplete_variables.items(&self.ssa.listed_variables);
        let made = variables.iter().zip(parameters.items(&self.listed_values));
        let mut made: SmallVec<[(u32, LocalVariable, ValueId); 8]> = made
            .map(|(&variable, &parameter)| {
                let place = self.ssa.variables[variable.0 as usize].place_among_modified;
                (place, variable, parameter)
            })
            .collect();
        made.sort_by_number(|entry| entry.0);
        for (index, &(_, variable, parameter)) in made.iter().enumerate() {
            incomplete_variables.items_mut(&mut self.ssa.listed_variables)[index] = variable;
            parameters.items_mut(&mut self.listed_values)[index] = parameter;
        }
    }

    pub(super) fn order_late_parameters_as_declared(&mut self) {
        let mut headers = core::mem::take(&mut self.ssa.headers_with_late_parameters);
        headers.sort_numbers();
        headers.dedup();
        for block in headers {
            let state = &self.ssa.states[block.index()];
            let (variables, modified_variables) =
                (state.parameter_variables, state.modified_variables);
            let parameters = self.blocks[block.index()].variable_parameters;
            if parameters.len() != variables.len() || parameters.len() < 2 {
                continue;
            }
            for place in 0..modified_variables.len() {
                let variable = modified_variables.items(&self.ssa.listed_variables)[place];
                self.ssa.variables[variable.0 as usize].place_among_modified = place as u32;
            }
            let variables = variables.items(&self.ssa.listed_variables).iter();
            let places = variables
                .map(|variable| self.ssa.variables[variable.0 as usize].place_among_modified);
            let mut order: SmallVec<[(u32, u32); 8]> = places.zip(0..).collect();
            if order.is_sorted() {
                continue;
            }
            order.sort_numbers();
            lay_in_order(parameters.items_mut(&mut self.listed_values), &order);
            for predecessor in self.ssa.unique_predecessors(block) {
                let listed_values = &mut self.listed_values;
                let predecessor = &mut self.blocks[predecessor.index()];
                let by_block = &self.targets_by_block;
                for_each_edge_target(predecessor, &mut self.targets, by_block, block, |target| {
                    lay_in_order(target.variable_arguments.items_mut(listed_values), &order);
                });
            }
        }
    }

    pub fn read_variable(&mut self, variable: LocalVariable) -> ValueId {
        let value = self.read_variable_in(variable, self.current_block);
        self.ssa.count_read(value);
        value
    }

    #[inline]
    #[optimize(speed)]
    fn read_variable_in(&mut self, variable: LocalVariable, block: BlockId) -> ValueId {
        if let Some(value) = self.ssa.find_dominating_store(variable, block) {
            return value;
        }
        self.read_variable_without_dominating_store(variable, block)
    }

    fn read_variable_without_dominating_store(
        &mut self,
        variable: LocalVariable,
        mut block: BlockId,
    ) -> ValueId {
        debug_assert!(
            self.ssa.pending_reads.is_empty() && self.ssa.observed_values.is_empty(),
            "a read ends before the next one begins"
        );
        let first_value_of_read = self.values.len();
        loop {
            let value = self.find_definition(variable, block, first_value_of_read);
            match self.resolve_pending_reads(variable, value) {
                ControlFlow::Continue(predecessor) => block = predecessor,
                ControlFlow::Break(value) => {
                    if !self.ssa.observed_values.is_empty() {
                        self.ssa.observed_values.clear();
                    }
                    return value;
                }
            }
        }
    }

    fn find_definition(
        &mut self,
        variable: LocalVariable,
        mut block: BlockId,
        first_value_of_read: usize,
    ) -> ValueId {
        let mut single_predecessor_run = 0;
        loop {
            let definition = self.ssa.definitions.get(block, variable);
            let makes_parameter = definition == Some(PARAMETER_NOT_YET_MADE);
            if let Some(definition) = definition
                && !makes_parameter
            {
                (self.ssa).record_observed_value(definition, first_value_of_read);
                return definition;
            }
            let should_try_shortcut = !makes_parameter
                && (self.ssa.predecessor_count(block) != 1 || single_predecessor_run % 4 == 3);
            if should_try_shortcut {
                match self.ssa.find_shortcut(variable, block) {
                    Shortcut::Value(definition) => {
                        (self.ssa).record_observed_value(definition, first_value_of_read);
                        return definition;
                    }
                    Shortcut::To(ancestor) => {
                        block = ancestor;
                        continue;
                    }
                    Shortcut::No => {}
                }
            }
            let state = &self.ssa.states[block.index()];
            let (is_sealed, predecessor_count) = (state.is_sealed, state.predecessors.len());
            let is_pass_through =
                !makes_parameter && (state.is_loop_header || (is_sealed && predecessor_count == 1));
            let is_run_exhausted = single_predecessor_run > self.ssa.states.len();
            if is_pass_through && predecessor_count > 0 && !is_run_exhausted {
                let pending_read = PendingRead::SinglePredecessor(block);
                block = self.ssa.predecessors_of(block)[0];
                self.ssa.pending_reads.push(pending_read);
                single_predecessor_run += 1;
                continue;
            }
            if !is_sealed {
                return self.create_incomplete_parameter(variable, block);
            }
            if predecessor_count == 0 || is_run_exhausted {
                return self.create_undefined_value(variable, block);
            }
            let predecessors = self.ssa.unique_predecessors(block);
            let Some(&first) = predecessors.first() else {
                return self.create_undefined_value(variable, block);
            };
            let parameter = self.add_variable_parameter(variable, block);
            self.ssa.definitions.insert(block, variable, parameter);
            if makes_parameter {
                let variables = &mut self.ssa.states[block.index()].parameter_variables;
                variables.push(&mut self.ssa.listed_variables, variable);
                self.ssa.headers_with_late_parameters.push(block);
            }
            let pending_read = PendingRead::Join(PendingJoin {
                block,
                parameter,
                predecessors,
                next: 0,
                single_value: None,
            });
            self.ssa.pending_reads.push(pending_read);
            block = first;
            single_predecessor_run = 0;
        }
    }

    fn resolve_pending_reads(
        &mut self,
        variable: LocalVariable,
        mut value: ValueId,
    ) -> ControlFlow<ValueId, BlockId> {
        while let Some(pending_read) = self.ssa.pending_reads.pop() {
            match pending_read {
                PendingRead::SinglePredecessor(successor) => {
                    self.ssa.definitions.insert(successor, variable, value);
                }
                PendingRead::Join(mut join) => {
                    self.append_argument(join.predecessors[join.next], join.block, value);
                    join.single_value = match (join.next, join.single_value) {
                        (0, _) => Some(value),
                        (_, Some(single)) => self.ssa.join_arriving_values(variable, single, value),
                        (_, None) => None,
                    };
                    join.next += 1;
                    if let Some(&predecessor) = join.predecessors.get(join.next) {
                        self.ssa.pending_reads.push(PendingRead::Join(join));
                        return ControlFlow::Continue(predecessor);
                    }
                    value = self.resolve_join(variable, &join);
                }
            }
        }
        ControlFlow::Break(value)
    }

    fn resolve_join(&mut self, variable: LocalVariable, join: &PendingJoin) -> ValueId {
        let (block, parameter) = (join.block, join.parameter);
        let is_observed = self.ssa.observed_values.contains(&parameter);
        if let Some(value) = join.single_value
            && value != parameter
            && !is_observed
            && self.try_remove_parameter(block, parameter, &join.predecessors)
        {
            self.ssa.definitions.insert(block, variable, value);
            return value;
        }
        let state = &mut self.ssa.variables[variable.0 as usize];
        state.stores = StoreCount::Many;
        if !state.are_definitions_ordered {
            self.ssa.record_definition_block(variable, block);
        }
        parameter
    }

    #[optimize(speed)]
    fn add_variable_parameter(&mut self, variable: LocalVariable, block: BlockId) -> ValueId {
        let pending = &self.blocks[block.index()];
        debug_assert!(
            (pending.landing).is_none_or(|it| variable.0 < it.visible_variable_count),
            "a handler reads only variables created before it"
        );
        let declared = self.ssa.variables[variable.0 as usize].declared;
        let parameter = self.add_parameter_value(declared);
        let parameters = &mut self.blocks[block.index()].variable_parameters;
        parameters.push(&mut self.listed_values, parameter);
        parameter
    }

    fn create_incomplete_parameter(&mut self, variable: LocalVariable, block: BlockId) -> ValueId {
        let parameter = self.add_variable_parameter(variable, block);
        let incomplete_variables = &mut self.ssa.states[block.index()].incomplete_variables;
        incomplete_variables.push(&mut self.ssa.listed_variables, variable);
        self.record_computed_definition(variable, block, parameter);
        parameter
    }

    fn create_undefined_value(&mut self, variable: LocalVariable, block: BlockId) -> ValueId {
        let value = self.append_operation(block, Opcode::Undefined, None, &[], true);
        self.record_computed_definition(variable, block, value);
        value
    }

    fn record_computed_definition(
        &mut self,
        variable: LocalVariable,
        block: BlockId,
        value: ValueId,
    ) {
        self.ssa.definitions.insert(block, variable, value);
        self.ssa.variables[variable.0 as usize].stores = StoreCount::Many;
        self.ssa.record_definition_block(variable, block);
    }

    fn try_remove_parameter(
        &mut self,
        block: BlockId,
        parameter: ValueId,
        predecessors: &[BlockId],
    ) -> bool {
        let variable_parameters = &mut self.blocks[block.index()].variable_parameters;
        if variable_parameters.items(&self.listed_values).last() != Some(&parameter) {
            return false;
        }
        variable_parameters.pop(&self.listed_values);
        let parameter_count = variable_parameters.len();
        let variables = &mut self.ssa.states[block.index()].parameter_variables;
        if variables.len() > parameter_count {
            variables.pop(&self.ssa.listed_variables);
        }
        let (ssa, listed_values) = (&mut self.ssa, &self.listed_values);
        for &predecessor in predecessors {
            let predecessor = &mut self.blocks[predecessor.index()];
            let by_block = &self.targets_by_block;
            for_each_edge_target(predecessor, &mut self.targets, by_block, block, |target| {
                if let Some(argument) = target.variable_arguments.pop(listed_values) {
                    ssa.take_back_read(argument);
                }
            });
        }
        if parameter.index() + 1 == self.values.len() {
            self.values.pop();
        }
        true
    }

    #[optimize(speed)]
    fn append_argument(&mut self, predecessor: BlockId, block: BlockId, value: ValueId) {
        let (ssa, listed_values) = (&mut self.ssa, &mut self.listed_values);
        let predecessor = &mut self.blocks[predecessor.index()];
        let by_block = &self.targets_by_block;
        for_each_edge_target(predecessor, &mut self.targets, by_block, block, |target| {
            target.variable_arguments.push(listed_values, value);
            ssa.count_read(value);
        });
    }
}
