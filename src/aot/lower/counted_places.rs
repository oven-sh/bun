#[cfg(test)]
mod tests;

use bun_sema::hir::{ExprId, ExprKind};

use super::{FileLowering, FunctionLowering};
use crate::ir::StringId;
use crate::load::sources::CountedFile;

pub(in crate::lower) struct CountedPlaces<'a> {
    file: &'a CountedFile,
    description: Option<StringId>,
}

impl CountedPlaces<'_> {
    pub(in crate::lower) fn of(file: &CountedFile) -> CountedPlaces<'_> {
        let description = None;
        CountedPlaces { file, description }
    }
}

impl FileLowering<'_, '_, '_, '_> {
    pub(in crate::lower) fn counts_executions(&self) -> bool {
        self.counted_places.is_some()
    }
}

impl FunctionLowering<'_, '_, '_, '_, '_> {
    pub(in crate::lower) fn lower_count(&mut self, count: ExprId) {
        let hir = self.file.hir;
        if let ExprKind::Call(site) = hir[count].kind
            && let ExprKind::Number(counter) = hir[hir[site].callee].kind
        {
            self.count(Some(hir.numbers[counter as usize] as u32));
        }
    }

    /// Returns what is left to lower.
    pub(in crate::lower) fn lower_counters(&mut self, mut expression: ExprId) -> ExprId {
        while let ExprKind::Binary { left, right, .. } = self.file.hir[expression].kind
            && self.file.hir.is_count(left)
        {
            self.lower_count(left);
            expression = right;
        }
        expression
    }

    /// `None`: the start of the module.
    pub(in crate::lower) fn count(&mut self, counter: Option<u32>) {
        let module = self.file.module_id();
        let file = &mut *self.file;
        let Some(places) = file.counted_places.as_mut() else {
            return;
        };
        let description = *(places.description)
            .get_or_insert_with(|| file.fragment.strings.intern(&places.file.description));
        let counter = counter.unwrap_or(places.file.counters);
        self.builder.count_execution(module, description, counter);
    }
}
