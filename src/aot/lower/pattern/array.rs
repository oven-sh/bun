use super::view::NodeShape;
use super::{DefaultHolder, PatternNode};
use crate::ir::generated::{BlockRole, IteratorCompletion, IteratorKind};
use crate::ir::{Edge, LocalVariable, TypeTable, ValueId};
use crate::lower::FunctionLowering;
use crate::lower::control::{CleanupLanding, CleanupPath};
use crate::lower::iteration::{IteratorStep, PatternShape};

/// With `variables`, each element goes into the one at its place, and not to its target.
pub(super) fn destructure_array(
    lowering: &mut FunctionLowering<'_, '_, '_, '_, '_>,
    node: PatternNode,
    value: ValueId,
    variables: Option<&[LocalVariable]>,
) {
    let elements = lowering.file.pattern_elements(node);
    let has_rest = elements.last().is_some_and(|element| element.is_rest);
    let shape = PatternShape {
        element_count: (elements.len() - usize::from(has_rest)) as u32,
        has_rest,
    };
    match node {
        PatternNode::Binding(pattern) => lowering.quote_pattern_if_next_fails(pattern),
        PatternNode::Assignment(pattern) => lowering.quote_assigned_pattern_if_next_fails(pattern),
    }
    let iterator = lowering.emit_iterator_open(value, IteratorKind::Sync, Some(shape));
    let position = lowering.position();
    lowering.destructured_position = None;
    lowering.begin_cleanup(BlockRole::IterationCleanup, Some(iterator));
    for (index, element) in elements.iter().enumerate() {
        let prepared = lowering.prepare_target(element.target);
        let read = if element.is_rest {
            lowering.collect_rest(iterator, position, index as u32)
        } else {
            let step = lowering.emit_pattern_step(iterator, position, index as u32);
            if lowering.file.node_shape(element.target) == NodeShape::Hole {
                continue;
            }
            step.value
        };
        let holder = DefaultHolder::ArrayPattern;
        let read = super::apply_default(lowering, read, element.default, element.target, holder);
        match variables {
            Some(variables) => lowering.builder.write_variable(variables[index], read),
            None => lowering.finish_target(element.target, prepared, read),
        }
    }
    lowering.end_cleanup_per_exit(CleanupLanding::KeepsException, &mut |lowering, path| {
        lowering.set_position(position);
        let completion = match path {
            CleanupPath::Normal => IteratorCompletion::Normal,
            CleanupPath::Rethrow | CleanupPath::Throw { .. } => IteratorCompletion::Throw,
        };
        let builder = &mut lowering.builder;
        builder.iterator_close(iterator, IteratorKind::Sync, completion, &[]);
    });
}

impl FunctionLowering<'_, '_, '_, '_, '_> {
    fn emit_pattern_step(&mut self, iterator: ValueId, position: u32, index: u32) -> IteratorStep {
        self.set_position(position);
        self.emit_iterator_step(iterator, IteratorKind::Sync, Some(index))
    }

    fn collect_rest(&mut self, iterator: ValueId, position: u32, index: u32) -> ValueId {
        self.set_position(position);
        let array = self.builder.new_array(TypeTable::ANYTHING, &[], &[]);
        let header = self.create_block();
        let append = self.create_block();
        let exit = self.create_block();
        self.builder.declare_loop_header(header, &[]);
        self.jump(header);
        self.builder.switch_to(header);
        self.builder.loop_hint();
        let step = self.emit_pattern_step(iterator, position, index);
        self.builder
            .branch(step.done, Edge::to(exit), Edge::to(append));
        self.continue_in(append);
        self.builder.append_element(array, step.value);
        self.jump(header);
        self.builder.seal(header);
        self.continue_in(exit);
        array
    }
}
