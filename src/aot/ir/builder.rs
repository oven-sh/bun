use bun_sort::SortByNumber;
use core::ops::Range;

use super::entry_parameters::EntryPosition;
use super::finish::FinishScratch;
use super::generated::{
    BlockFrequency, EntryParameter, Function, Opcode, STANDS_IN_TAIL_POSITION, TerminatorKind,
    ValueHead, WRITTEN_POSITION_FOLLOWS, visit_terminator_fields, visit_value_fields,
};
use super::ids::{BlockId, Id, StringId, TypeId, ValueId, optional_id_to_word};
use super::ssa::SsaState;

pub(super) const MAX_SPARE_VALUES: usize = 1 << 16;
pub(super) const MAX_SPARE_FIELD_WORDS: usize = 1 << 18;
pub(super) const MAX_SPARE_BLOCKS: usize = 1 << 12;
pub(super) const ENTRY_BLOCK: BlockId = BlockId::from_word(0);
pub(super) const NO_VALUE: u32 = u32::MAX;
pub(super) const IS_PARAMETER: u32 = u32::MAX - 1;

#[derive(Copy, Clone, PartialEq, Eq, Hash, Debug)]
pub struct LocalVariable(pub(super) u32);

#[derive(Copy, Clone, Debug)]
pub struct Place {
    pub(super) block: BlockId,
    pub(super) behind: u32,
    position: Option<u32>,
}

#[derive(Copy, Clone, Debug)]
pub enum HandlerRole {
    Catch,
    Cleanup,
    IterationCleanup(ValueId),
    DisposalCleanup(ValueId),
}

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub struct Handler {
    pub(super) block: BlockId,
    pub(super) visible_variable_count: u32,
    pub(super) reads_fields: bool,
}

impl Handler {
    #[inline]
    pub fn block(self) -> BlockId {
        self.block
    }

    #[inline]
    pub fn reading_fields(self) -> Handler {
        Handler {
            reads_fields: true,
            ..self
        }
    }
}

#[derive(Copy, Clone, Debug)]
pub struct Edge<'a> {
    pub block: BlockId,
    pub arguments: &'a [ValueId],
    pub proofs: &'a [u32],
}

impl<'a> Edge<'a> {
    #[inline]
    pub fn to(block: BlockId) -> Edge<'a> {
        Edge::with_arguments(block, &[])
    }

    #[inline]
    pub fn with_arguments(block: BlockId, arguments: &'a [ValueId]) -> Edge<'a> {
        Edge {
            block,
            arguments,
            proofs: &[],
        }
    }

    #[inline]
    pub fn with_proofs(block: BlockId, proofs: &'a [u32]) -> Edge<'a> {
        Edge {
            block,
            arguments: &[],
            proofs,
        }
    }
}

#[derive(Default)]
pub struct BuilderScratch {
    pub(super) words: Vec<u32>,
    pub(super) values: Vec<PendingValue>,
    pub(super) blocks: Vec<PendingBlock>,
    pub(super) targets: Vec<PendingTarget>,
    pub(super) listed_values: Vec<ValueId>,
    pub(super) ssa: SsaState,
    pub(super) finish: FinishScratch,
    pub(super) targets_by_block: TargetsByBlock,
}

const MAX_TARGETS_GONE_THROUGH: usize = 8;

#[derive(Default)]
pub(super) struct TargetsByBlock {
    terminators: Vec<(u32, u32)>,
    places: Vec<(BlockId, u32)>,
}

impl TargetsByBlock {
    fn add(&mut self, first_target: u32, targets: &[PendingTarget]) {
        if targets.len() > MAX_TARGETS_GONE_THROUGH {
            let first = self.places.len();
            self.terminators.push((first_target, first as u32));
            let blocks = targets.iter().map(|target| target.block);
            self.places.extend(blocks.zip(first_target..));
            self.places[first..].sort_numbers();
        }
    }

    pub(super) fn find(&self, own: &Range<u32>, block: BlockId) -> Option<&[(BlockId, u32)]> {
        if own.len() <= MAX_TARGETS_GONE_THROUGH {
            return None;
        }
        let listed = self
            .terminators
            .binary_search_by_key(&own.start, |listed| listed.0);
        let listed = listed.expect("a terminator with many targets is listed");
        let places = &self.places[self.terminators[listed].1 as usize..][..own.len()];
        let places = &places[places.partition_point(|place| place.0 < block)..];
        Some(&places[..places.partition_point(|place| place.0 == block)])
    }

    pub(super) fn recycle(self) -> TargetsByBlock {
        TargetsByBlock {
            terminators: recycle_vector(self.terminators, MAX_SPARE_BLOCKS),
            places: recycle_vector(self.places, MAX_SPARE_BLOCKS),
        }
    }
}

#[inline]
pub(super) fn recycle_vector<T>(mut vector: Vec<T>, max_spare_capacity: usize) -> Vec<T> {
    if vector.capacity() > max_spare_capacity {
        return Vec::new();
    }
    vector.clear();
    vector
}

pub(super) struct PushedWords<'a>(pub(super) &'a mut Vec<u32>);

impl Extend<u32> for PushedWords<'_> {
    #[inline]
    #[optimize(speed)]
    fn extend<I: IntoIterator<Item = u32>>(&mut self, words: I) {
        for word in words {
            self.0.push(word);
        }
    }
}

#[inline]
pub(super) fn push_words(words: &mut Vec<u32>, pushed: &[u32]) {
    for &word in pushed {
        words.push(word);
    }
}

#[derive(Copy, Clone)]
pub(super) struct PendingValue {
    pub(super) at: u32,
    pub(super) word_count: u32,
    pub(super) next: u32,
}

const _: () = assert!(size_of::<PendingValue>() == 12);

#[derive(Copy, Clone, Default)]
pub(super) struct ListInArena {
    start: u32,
    length: u32,
    capacity: u32,
}

impl ListInArena {
    #[inline]
    pub(super) fn len(self) -> usize {
        self.length as usize
    }

    #[inline]
    pub(super) fn is_empty(self) -> bool {
        self.length == 0
    }

    #[inline]
    pub(super) fn items<T>(self, arena: &[T]) -> &[T] {
        &arena[self.start as usize..][..self.length as usize]
    }

    #[inline]
    pub(super) fn items_mut<T>(self, arena: &mut [T]) -> &mut [T] {
        &mut arena[self.start as usize..][..self.length as usize]
    }

    #[inline]
    pub(super) fn clear(&mut self) {
        self.length = 0;
    }

    #[inline]
    #[optimize(speed)]
    pub(super) fn push<T: Copy>(&mut self, arena: &mut Vec<T>, item: T) {
        if self.capacity == 0 {
            self.start = arena.len() as u32;
            (self.length, self.capacity) = (1, 2);
            arena.extend_from_slice(&[item; 2]);
            return;
        }
        if self.length == self.capacity {
            self.move_to_end(arena, item);
        }
        arena[(self.start + self.length) as usize] = item;
        self.length += 1;
    }

    #[cold]
    fn move_to_end<T: Copy>(&mut self, arena: &mut Vec<T>, filler: T) {
        let start = arena.len();
        for index in 0..self.len() {
            let item = arena[self.start as usize + index];
            arena.push(item);
        }
        let capacity = (2 * self.capacity).max(2);
        for _ in self.length..capacity {
            arena.push(filler);
        }
        self.start = start as u32;
        self.capacity = capacity;
    }

    pub(super) fn remove<T>(&mut self, arena: &mut [T], index: usize) {
        self.items_mut(arena)[index..].rotate_left(1);
        self.length -= 1;
    }

    #[inline]
    pub(super) fn pop<T: Copy>(&mut self, arena: &[T]) -> Option<T> {
        let last = self.items(arena).last().copied()?;
        self.length -= 1;
        Some(last)
    }
}

#[derive(Clone)]
pub(super) struct PendingTarget {
    pub(super) block: BlockId,
    pub(super) arguments: Range<u32>,
    pub(super) variable_arguments: ListInArena,
    pub(super) trailing_arguments: Range<u32>,
    pub(super) proofs: Range<u32>,
}

impl PendingTarget {
    pub(super) fn new(block: BlockId) -> PendingTarget {
        PendingTarget {
            block,
            arguments: 0..0,
            variable_arguments: ListInArena::default(),
            trailing_arguments: 0..0,
            proofs: 0..0,
        }
    }
}

pub(super) struct PendingTerminator {
    pub(super) kind: TerminatorKind,
    pub(super) position: Option<u32>,
    pub(super) fields: Range<u32>,
    pub(super) targets: Range<u32>,
}

impl PendingTerminator {
    pub(super) fn unreachable() -> PendingTerminator {
        PendingTerminator {
            kind: TerminatorKind::Unreachable,
            position: None,
            fields: 0..0,
            targets: 0..0,
        }
    }
}

pub(super) struct Covering {
    pub(super) handler: Handler,
    pub(super) edge: PendingTarget,
}

#[derive(Copy, Clone)]
pub(super) struct Landing {
    pub(super) role: HandlerRole,
    pub(super) visible_variable_count: u32,
}

pub(super) struct PendingBlock {
    pub(super) parameters: ListInArena,
    pub(super) variable_parameters: ListInArena,
    pub(super) edge_results: ListInArena,
    pub(super) first_value: u32,
    pub(super) last_value: u32,
    pub(super) value_count: u32,
    pub(super) value_word_count: u32,
    pub(super) terminator: Option<PendingTerminator>,
    pub(super) covering: Option<Covering>,
    pub(super) landing: Option<Landing>,
    pub(super) frequency: BlockFrequency,
}

impl PendingBlock {
    #[inline]
    pub(super) fn handler(&self) -> Option<Handler> {
        self.covering.as_ref().map(|covering| covering.handler)
    }

    #[inline]
    pub(super) fn handler_edge(&self) -> Option<&PendingTarget> {
        self.covering.as_ref().map(|covering| &covering.edge)
    }
}

impl Default for PendingBlock {
    fn default() -> PendingBlock {
        PendingBlock {
            parameters: ListInArena::default(),
            variable_parameters: ListInArena::default(),
            edge_results: ListInArena::default(),
            first_value: NO_VALUE,
            last_value: NO_VALUE,
            value_count: 0,
            value_word_count: 0,
            terminator: None,
            covering: None,
            landing: None,
            frequency: BlockFrequency::Normal,
        }
    }
}

pub struct FunctionBuilder {
    pub(super) function: Function,
    pub(super) words: Vec<u32>,
    pub(super) values: Vec<PendingValue>,
    pub(super) blocks: Vec<PendingBlock>,
    pub(super) targets: Vec<PendingTarget>,
    pub(super) listed_values: Vec<ValueId>,
    pub(super) current_block: BlockId,
    pub(super) position: Option<u32>,
    construction_start: Option<u32>,
    is_position_held: bool,
    stands_in_tail_position: bool,
    pub(super) ssa: SsaState,
    pub(super) finish_scratch: FinishScratch,
    pub(super) targets_by_block: TargetsByBlock,
    last_in_front_of_entry: u32,
}

impl FunctionBuilder {
    #[inline(always)]
    pub fn new(function: Function, scratch: BuilderScratch) -> FunctionBuilder {
        debug_assert!(function.body.code.is_empty());
        let mut builder = FunctionBuilder {
            function,
            words: scratch.words,
            values: scratch.values,
            blocks: scratch.blocks,
            targets: scratch.targets,
            listed_values: scratch.listed_values,
            current_block: ENTRY_BLOCK,
            position: None,
            construction_start: None,
            is_position_held: false,
            stands_in_tail_position: false,
            ssa: scratch.ssa,
            finish_scratch: scratch.finish,
            targets_by_block: scratch.targets_by_block,
            last_in_front_of_entry: NO_VALUE,
        };
        let entry = builder.create_block(None);
        for index in 0..builder.function.entry_parameter_count() {
            let position = builder.function.entry_parameter(index);
            let position = position.expect("an index below the count");
            let declared = builder.function.entry_parameter_type(position);
            builder.add_parameter(entry, Some(declared));
        }
        builder.seal(entry);
        builder
    }

    #[inline]
    pub fn function(&self) -> &Function {
        &self.function
    }

    #[optimize(speed)]
    pub fn entry_value(&self, position: EntryPosition) -> Option<ValueId> {
        let index = self.function.entry_parameter_index(position)?;
        let parameters = self.blocks[ENTRY_BLOCK.index()].parameters;
        Some(parameters.items(&self.listed_values)[index])
    }

    pub fn capture(&self, index: u32) -> ValueId {
        self.entry_value(EntryPosition::new(EntryParameter::Capture, index))
            .expect("the function declares the capture")
    }

    pub fn parameter(&self, index: u32) -> ValueId {
        self.entry_value(EntryPosition::new(EntryParameter::Parameter, index))
            .expect("the function declares the parameter")
    }

    pub fn this_value(&self) -> Option<ValueId> {
        self.entry_value(EntryPosition::single(EntryParameter::This))
    }

    pub fn callee(&self) -> Option<ValueId> {
        self.entry_value(EntryPosition::single(EntryParameter::Callee))
    }

    pub fn new_target(&self) -> Option<ValueId> {
        self.entry_value(EntryPosition::single(EntryParameter::NewTarget))
    }

    pub fn argument_count(&self) -> Option<ValueId> {
        self.entry_value(EntryPosition::single(EntryParameter::ArgumentCount))
    }

    pub fn hidden_rest(&self) -> Option<ValueId> {
        self.entry_value(EntryPosition::single(EntryParameter::HiddenRest))
    }

    #[optimize(speed)]
    pub fn create_block(&mut self, handler: Option<Handler>) -> BlockId {
        let block = BlockId::new(self.blocks.len());
        self.blocks.push(PendingBlock::default());
        self.ssa.add_block();
        if let Some(handler) = handler {
            debug_assert!(
                !self.ssa.is_sealed(handler.block),
                "a sealed handler covers no new block"
            );
            let edge = PendingTarget::new(handler.block);
            self.blocks[block.index()].covering = Some(Covering { handler, edge });
            self.ssa.add_predecessor(handler.block, block);
        }
        block
    }

    pub fn set_frequency(&mut self, block: BlockId, frequency: BlockFrequency) {
        self.blocks[block.index()].frequency = frequency;
    }

    pub fn create_handler(&mut self, role: HandlerRole, outer: Option<Handler>) -> Handler {
        let block = self.create_block(outer);
        let visible_variable_count = self.ssa.variable_count();
        self.blocks[block.index()].landing = Some(Landing {
            role,
            visible_variable_count,
        });
        Handler {
            block,
            visible_variable_count,
            reads_fields: false,
        }
    }

    #[inline]
    pub fn handler_of(&self, block: BlockId) -> Option<Handler> {
        self.blocks[block.index()].handler()
    }

    #[optimize(speed)]
    pub fn add_parameter(&mut self, block: BlockId, declared: Option<TypeId>) -> ValueId {
        self.assert_takes_parameters(block);
        debug_assert!(
            self.blocks[block.index()].edge_results.is_empty(),
            "parameters that every edge fills with an argument precede edge results"
        );
        let parameter = self.add_parameter_value(declared);
        let parameters = &mut self.blocks[block.index()].parameters;
        parameters.push(&mut self.listed_values, parameter);
        parameter
    }

    #[optimize(speed)]
    pub fn add_edge_result(&mut self, block: BlockId) -> ValueId {
        self.assert_takes_parameters(block);
        let parameter = self.add_parameter_value(None);
        let edge_results = &mut self.blocks[block.index()].edge_results;
        edge_results.push(&mut self.listed_values, parameter);
        parameter
    }

    fn assert_takes_parameters(&self, block: BlockId) {
        debug_assert!(
            !self.has_predecessors(block) && !self.ssa.is_sealed(block),
            "explicit parameters are added before the first edge"
        );
        debug_assert!(
            self.blocks[block.index()].landing.is_none(),
            "a handler block has variable parameters only"
        );
    }

    #[inline]
    pub(super) fn add_parameter_value(&mut self, declared: Option<TypeId>) -> ValueId {
        let value = self.next_value_id();
        self.values.push(PendingValue {
            at: optional_id_to_word(declared),
            word_count: 0,
            next: IS_PARAMETER,
        });
        value
    }

    #[inline]
    fn next_value_id(&self) -> ValueId {
        let index = self.values.len();
        assert!(
            index < IS_PARAMETER as usize,
            "the id of a value lies below IS_PARAMETER"
        );
        ValueId::new(index)
    }

    #[inline]
    pub fn switch_to(&mut self, block: BlockId) {
        self.current_block = block;
    }

    #[inline]
    pub fn current_block(&self) -> BlockId {
        self.current_block
    }

    #[inline]
    pub fn is_open(&self) -> bool {
        self.blocks[self.current_block.index()].terminator.is_none()
    }

    #[inline]
    pub fn is_unreachable(&self) -> bool {
        let block = self.current_block;
        !self.is_open()
            || (block != ENTRY_BLOCK && self.ssa.is_sealed(block) && !self.has_predecessors(block))
    }

    #[inline]
    pub fn has_predecessors(&self, block: BlockId) -> bool {
        self.ssa.predecessor_count(block) > 0
    }

    #[inline]
    pub fn set_position(&mut self, position: Option<u32>) {
        if !self.is_position_held {
            self.position = position;
        }
    }

    #[inline]
    pub fn hold_position(&mut self, is_held: bool) {
        self.is_position_held = is_held;
    }

    /// The position of the emitted operation identifies its site, also while the position is held.
    pub fn emit_at_site<R>(&mut self, position: u32, emit: impl FnOnce(&mut Self) -> R) -> R {
        let outer = self.position.replace(position);
        let emitted = emit(self);
        self.position = outer;
        emitted
    }

    /// Where `new` stands, for the next operation, which is a construction. An uncaught error and a call site report there, as under `bun run`.
    /// `Error.stack` reports at the operation's own position.
    pub fn set_construction_start(&mut self, start: u32) {
        let is_elsewhere = !self.is_position_held && self.position != Some(start);
        self.construction_start = is_elsewhere.then_some(start);
    }

    #[inline]
    pub fn set_tail_position(&mut self, stands: bool) -> bool {
        std::mem::replace(&mut self.stands_in_tail_position, stands)
    }

    #[cfg(test)]
    pub fn position(&self) -> Option<u32> {
        self.position
    }

    #[optimize(speed)]
    pub fn emit(&mut self, opcode: Opcode, fields: &[u32]) -> ValueId {
        debug_assert_eq!(
            visit_value_fields(opcode, fields, 0, &mut |_, _| {}),
            Some(fields.len()),
            "{}: the fields have their wire form",
            opcode.name()
        );
        if !self.is_open() {
            debug_assert!(false, "a value is emitted into an open block");
            let block = self.create_block(None);
            self.seal(block);
            self.switch_to(block);
        }
        let mut marks = 0;
        if self.stands_in_tail_position {
            marks |= STANDS_IN_TAIL_POSITION;
        }
        let construction_start = self.construction_start.take();
        if construction_start.is_some() {
            marks |= WRITTEN_POSITION_FOLLOWS;
        }
        let head = ValueHead {
            opcode: opcode as u32 | marks,
            position: self.position,
        };
        self.append_value(self.current_block, head, fields, construction_start, false)
    }

    pub fn place(&self) -> Place {
        Place {
            block: self.current_block,
            behind: self.blocks[self.current_block.index()].last_value,
            position: self.position,
        }
    }

    pub fn build_at(
        &mut self,
        place: Place,
        build: impl FnOnce(&mut FunctionBuilder) -> ValueId,
    ) -> ValueId {
        let position = core::mem::replace(&mut self.position, place.position);
        let (source, from) = (self.current_block, self.place().behind);
        let value = build(self);
        self.position = position;
        let id = value.to_word();
        debug_assert_eq!(
            self.current_block, source,
            "an open block takes the operation"
        );
        debug_assert_eq!(self.blocks[source.index()].last_value, id, "one operation");
        if source == place.block && from == place.behind {
            return value;
        }
        let word_count = self.values[value.index()].word_count;
        let pending = &mut self.blocks[source.index()];
        pending.last_value = from;
        pending.value_count -= 1;
        pending.value_word_count -= word_count;
        match from {
            NO_VALUE => pending.first_value = NO_VALUE,
            _ => self.values[from as usize].next = NO_VALUE,
        }
        let pending = &mut self.blocks[place.block.index()];
        pending.value_count += 1;
        pending.value_word_count += word_count;
        let behind = match place.behind {
            NO_VALUE if place.block == ENTRY_BLOCK => self.last_in_front_of_entry,
            behind => behind,
        };
        let next = match behind {
            NO_VALUE => core::mem::replace(&mut pending.first_value, id),
            behind => core::mem::replace(&mut self.values[behind as usize].next, id),
        };
        if next == NO_VALUE {
            pending.last_value = id;
        }
        self.values[value.index()].next = next;
        value
    }

    pub(super) fn append_operation(
        &mut self,
        block: BlockId,
        opcode: Opcode,
        position: Option<u32>,
        fields: &[u32],
        at_front: bool,
    ) -> ValueId {
        let head = ValueHead {
            opcode: opcode.to_wire(),
            position,
        };
        self.append_value(block, head, fields, None, at_front)
    }

    #[inline]
    #[optimize(speed)]
    fn append_value(
        &mut self,
        block: BlockId,
        head: ValueHead,
        fields: &[u32],
        second_position: Option<u32>,
        at_front: bool,
    ) -> ValueId {
        let value = self.next_value_id();
        head.append_to(&mut PushedWords(&mut self.words));
        push_words(&mut self.words, fields);
        push_words(&mut self.words, second_position.as_slice());
        let word_count = (ValueHead::WORDS + fields.len() + second_position.iter().len()) as u32;
        let at = self.end_of_words() - word_count;

        let id = value.to_word();
        if at_front && block == ENTRY_BLOCK && self.last_in_front_of_entry == NO_VALUE {
            self.last_in_front_of_entry = id;
        }
        let mut next = NO_VALUE;
        let pending = &mut self.blocks[block.index()];
        if pending.first_value == NO_VALUE {
            pending.first_value = id;
            pending.last_value = id;
        } else if at_front {
            next = pending.first_value;
            pending.first_value = id;
        } else {
            self.values[pending.last_value as usize].next = id;
            pending.last_value = id;
        }
        pending.value_count += 1;
        pending.value_word_count += word_count;
        self.values.push(PendingValue {
            at,
            word_count,
            next,
        });
        value
    }

    pub(super) fn opcode_of(&self, value: ValueId) -> Option<Opcode> {
        let pending = self.values[value.index()];
        if pending.next == IS_PARAMETER {
            return None;
        }
        let head = self.words[pending.at as usize];
        let opcode =
            Opcode::from_wire(head & !(STANDS_IN_TAIL_POSITION | WRITTEN_POSITION_FOLLOWS));
        debug_assert!(opcode.is_some(), "an operation begins with its opcode");
        opcode
    }

    pub fn constant_string(&self, value: ValueId) -> Option<StringId> {
        if self.opcode_of(value) != Some(Opcode::String) {
            return None;
        }
        let first_field = self.values[value.index()].at as usize + ValueHead::WORDS;
        Some(StringId::from_word(self.words[first_field]))
    }

    #[optimize(speed)]
    pub fn terminate(&mut self, kind: TerminatorKind, fields: &[u32], edges: &[Edge<'_>]) {
        debug_assert_eq!(
            visit_terminator_fields(kind, fields, 0, &mut |_, _| {}),
            Some(fields.len()),
            "{}: the fields have their wire form",
            kind.name()
        );
        if !self.is_open() {
            return;
        }
        let block = self.current_block;
        if self.is_unreachable() {
            self.blocks[block.index()].terminator = Some(PendingTerminator::unreachable());
            self.ssa.end_block(block);
            return;
        }
        let first_target = self.targets.len() as u32;
        for edge in edges {
            let target = self.create_target(edge);
            self.targets.push(target);
        }
        let own = &self.targets[first_target as usize..];
        self.targets_by_block.add(first_target, own);
        for edge in edges {
            self.ssa.add_predecessor(edge.block, block);
        }
        let fields = self.append_words(fields);
        self.blocks[block.index()].terminator = Some(PendingTerminator {
            kind,
            position: self.position,
            fields,
            targets: first_target..self.targets.len() as u32,
        });
        self.ssa.end_block(block);
    }

    #[inline]
    fn create_target(&mut self, edge: &Edge<'_>) -> PendingTarget {
        let target = &self.blocks[edge.block.index()];
        let parameter_count = target.parameters.len();
        debug_assert!(edge.block != ENTRY_BLOCK, "no edge targets block 0");
        debug_assert!(
            !self.ssa.is_sealed(edge.block),
            "a sealed block gets no new predecessor"
        );
        debug_assert!(
            target.landing.is_none(),
            "only handler edges reach a handler block"
        );
        debug_assert!(
            edge.proofs.len() <= target.edge_results.len(),
            "a proof fills an edge result"
        );
        debug_assert_eq!(
            edge.arguments.len() + edge.proofs.len(),
            parameter_count + target.edge_results.len(),
            "an edge fills every explicit parameter of its target"
        );
        let explicit_argument_count = parameter_count.min(edge.arguments.len());
        let (arguments, trailing_arguments) = edge.arguments.split_at(explicit_argument_count);
        PendingTarget {
            block: edge.block,
            arguments: self.append_pending_ids(arguments),
            variable_arguments: ListInArena::default(),
            trailing_arguments: self.append_pending_ids(trailing_arguments),
            proofs: self.append_words(edge.proofs),
        }
    }

    #[inline]
    fn append_pending_ids(&mut self, values: &[ValueId]) -> Range<u32> {
        if values.is_empty() {
            return 0..0;
        }
        let start = self.end_of_words();
        for value in values {
            self.words.push(value.to_word());
        }
        start..self.end_of_words()
    }

    #[inline]
    fn append_words(&mut self, words: &[u32]) -> Range<u32> {
        if words.is_empty() {
            return 0..0;
        }
        let start = self.end_of_words();
        push_words(&mut self.words, words);
        start..self.end_of_words()
    }

    #[inline]
    fn end_of_words(&self) -> u32 {
        u32::try_from(self.words.len()).expect("the words of a function fit 32 bits")
    }

    #[inline]
    pub fn create_variable(&mut self, declared: Option<TypeId>) -> LocalVariable {
        self.ssa.create_variable(declared)
    }
}
