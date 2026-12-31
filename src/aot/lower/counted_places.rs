use bun_sema::hir::{ExprId, File, StmtId};
use rustc_hash::FxHashMap;
use smallvec::SmallVec;

use super::{FileLowering, FunctionLowering};
use crate::ir::{BlockId, StringId};
use crate::load::counted_places::CountedFile;
pub(in crate::lower) use crate::load::counted_places::CountedNode;

pub(in crate::lower) struct CountedPlaces<'s> {
    description: &'s [u8],
    interned_description: Option<StringId>,
    /// Those of an expression are below its type syntax, which is not always lowered.
    counters: FxHashMap<CountedNode, SmallVec<[u32; 2]>>,
}

impl CountedPlaces<'_> {
    pub(in crate::lower) fn of<'s>(file: &'s CountedFile, hir: &File<'_>) -> CountedPlaces<'s> {
        let mut counters = FxHashMap::<_, SmallVec<_>>::default();
        for &(mut node, counter) in &file.counters {
            if let CountedNode::Expression(e) = &mut node {
                *e = hir.skip_type_assertions(*e);
            }
            counters.entry(node).or_default().push(counter);
        }
        CountedPlaces {
            description: &file.description,
            interned_description: None,
            counters,
        }
    }
}

impl FileLowering<'_, '_, '_, '_> {
    pub(in crate::lower) fn counts_executions(&self) -> bool {
        self.counted_places.is_some()
    }
}

impl FunctionLowering<'_, '_, '_, '_, '_> {
    #[inline]
    pub(in crate::lower) fn count(&mut self, node: CountedNode) {
        if self.file.counts_executions() {
            self.emit_counts(node);
        }
    }

    fn emit_counts(&mut self, node: CountedNode) -> Option<()> {
        let module = self.file.module_id();
        let file = &mut *self.file;
        let places = file.counted_places.as_mut()?;
        for &counter in places.counters.get(&node)? {
            let description = *(places.interned_description)
                .get_or_insert_with(|| file.fragment.strings.intern(places.description));
            self.builder.count_execution(module, description, counter);
        }
        Some(())
    }

    pub(in crate::lower) fn count_statement(&mut self, statement: StmtId) {
        self.count(CountedNode::Statement(statement));
    }

    /// `branch` gets the block to jump to in order to skip `guarded`.
    pub(in crate::lower) fn branch_past(
        &mut self,
        guarded: StmtId,
        destination: BlockId,
        branch: impl FnOnce(&mut Self, BlockId),
    ) {
        let node = CountedNode::Skipped(guarded);
        let places = self.file.counted_places.as_ref();
        let is_counted = places.is_some_and(|it| it.counters.contains_key(&node));
        let skipped = is_counted.then(|| self.create_block());
        branch(self, skipped.unwrap_or(destination));
        if let Some(skipped) = skipped {
            self.continue_in(skipped);
            self.count(node);
            self.jump(destination);
        }
    }

    #[inline]
    pub(in crate::lower) fn enter_counted_expression(&mut self, expression: ExprId) -> ExprId {
        let outer = self.counted_expression;
        if self.file.counts_executions() {
            let expression = self.file.skip_type_syntax(expression);
            if expression != outer
                && (self.emit_counts(CountedNode::Expression(expression))).is_some()
            {
                self.counted_expression = expression;
            }
        }
        outer
    }

    #[inline]
    pub(in crate::lower) fn leave_counted_expression(&mut self, outer: ExprId) {
        self.counted_expression = outer;
    }

    /// In place of nothing, where the value of `expression` is known.
    pub(in crate::lower) fn lower_for_counters(&mut self, expression: ExprId) {
        if self.file.hir.holds_counter(expression) {
            self.lower_taken_value_for_effect(expression);
        }
    }
}
