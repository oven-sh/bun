use smallvec::SmallVec;

use super::{Cleanup, CleanupExit, ControlEntry, Exit};
use crate::ir::generated::IteratorCompletion;
use crate::ir::{BlockId, Edge, ValueId};
use crate::lower::FunctionLowering;

impl FunctionLowering<'_, '_, '_, '_, '_> {
    fn pop_cleanup(&mut self) -> (Cleanup, BlockId) {
        let Some(ControlEntry::Cleanup(mut cleanup)) = self.control.entries.pop() else {
            unreachable!("the top entry of the control stack is a cleanup");
        };
        if !self.builder.is_unreachable() {
            let block = self.create_block_under(cleanup.outer);
            self.jump(block);
            let fall_through = CleanupExit {
                exit: Exit::FallThrough,
                block,
            };
            cleanup.exits.insert(0, fall_through);
        }
        self.leave_handler(cleanup.outer);
        let after = self.create_block();
        (cleanup, after)
    }

    fn continue_exit(&mut self, exit: Exit, after: BlockId) {
        match exit {
            Exit::FallThrough => self.jump(after),
            Exit::Break(_) | Exit::Continue(_) | Exit::Return(_) => self.emit_exit(exit),
        }
    }

    /// Continues in the handler, and answers the block behind the cleanup.
    fn end_cleanup_per_exit(&mut self, emit: &mut dyn FnMut(&mut Self)) -> BlockId {
        let (cleanup, after) = self.pop_cleanup();
        for exit in &cleanup.exits {
            self.continue_in(exit.block);
            emit(self);
            self.continue_exit(exit.exit, after);
        }
        self.continue_in(cleanup.handler.block());
        after
    }

    pub(crate) fn end_cleanup_keeping_exception(
        &mut self,
        emit: &mut dyn FnMut(&mut Self, IteratorCompletion),
    ) {
        let after =
            self.end_cleanup_per_exit(&mut |lowering| emit(lowering, IteratorCompletion::Normal));
        let exception = self.builder.catch_exception();
        emit(self, IteratorCompletion::Throw);
        self.builder.rethrow(exception);
        self.continue_in(after);
    }

    pub(crate) fn end_cleanup_taking_thrown_value(
        &mut self,
        emit: &mut dyn FnMut(&mut Self, Option<ValueId>),
    ) {
        let after = self.end_cleanup_per_exit(&mut |lowering| emit(lowering, None));
        let thrown = self.builder.catch_value();
        emit(self, Some(thrown));
        if !self.builder.is_unreachable() {
            self.emit_throw(thrown);
        }
        self.continue_in(after);
    }

    pub(in crate::lower) fn end_cleanup_shared(
        &mut self,
        body: &mut dyn FnMut(&mut FunctionLowering<'_, '_, '_, '_, '_>),
    ) {
        let (cleanup, after) = self.pop_cleanup();
        let exits = &cleanup.exits;
        let shared = self.create_block();
        let builder = &mut self.builder;
        let selector = (!exits.is_empty()).then(|| builder.add_parameter(shared, None));
        let has_return_path = exits.iter().any(|path| path.exit.returned().is_some());
        let shared_returned = has_return_path.then(|| builder.add_parameter(shared, None));
        let shared_thrown = builder.add_parameter(shared, None);

        let landing = (cleanup.handler.block(), None);
        let entries = exits.iter().map(|exit| (exit.block, exit.exit.returned()));
        for (path, (block, returned)) in entries.chain([landing]).enumerate() {
            self.continue_in(block);
            let builder = &mut self.builder;
            let thrown = (path == exits.len()).then(|| builder.catch_value());
            let mut arguments: SmallVec<[ValueId; 3]> = SmallVec::new();
            if selector.is_some() {
                arguments.push(builder.integer(path as i64));
            }
            if shared_returned.is_some() {
                arguments.push(returned.unwrap_or_else(|| builder.undefined()));
            }
            arguments.push(thrown.unwrap_or_else(|| builder.undefined()));
            self.jump_with(shared, &arguments);
        }

        self.continue_in(shared);
        body(self);
        let exit_paths: SmallVec<[BlockId; 4]> =
            exits.iter().map(|_| self.create_block()).collect();
        let landing_path = self.create_block();
        match selector {
            Some(selector) => {
                let cases: SmallVec<[i64; 4]> = (0..exit_paths.len() as i64).collect();
                let edges: SmallVec<[Edge<'_>; 4]> =
                    exit_paths.iter().map(|&exit| Edge::to(exit)).collect();
                let otherwise = Edge::to(landing_path);
                self.builder.switch(selector, &cases, &edges, otherwise);
            }
            None => self.jump(landing_path),
        }

        for (exit, continuation) in exits.iter().zip(&exit_paths) {
            self.continue_in(*continuation);
            let returned = exit.exit.returned().and(shared_returned);
            let returned = returned.map(|returned| self.convert_to_result(returned));
            self.continue_exit(returned.map_or(exit.exit, Exit::Return), after);
        }
        self.continue_in(landing_path);
        self.emit_throw(shared_thrown);
        self.continue_in(after);
    }
}
