//! The side of `load/thread_copies.rs` that cannot be written as JavaScript.

use bun_sema::bind::Binding;
use bun_sema::check::compute_ecma_line_starts;
use bun_sema::hir::{ExprId, FnId, FnKind};
use bun_sema::import_sites::JsxImport;

use crate::ir::generated::{ColumnAdjustment, SourcePositions};
use crate::ir::{BlockId, ModuleId, TypeTable, ValueId};
use crate::load::thread_copies::{Role, find_linked_jsx, find_what_load_asks, is_link, role_of};
use crate::lower::member::PropertyName;
use crate::lower::{FileLowering, FunctionLowering, call};
use crate::modules::ModuleRef;

#[derive(Copy, Clone)]
pub(super) enum Sought {
    Module(ModuleRef),
    Required(ValueId, ModuleId),
    Imported(ValueId),
}

impl<'a> FileLowering<'a, '_, '_, '_> {
    #[inline]
    pub(in crate::lower) fn role_in_copies(&self) -> Role {
        match self.inputs.options.uses_threads {
            true => role_of(self.queries.files(), self.file),
            false => Role::None,
        }
    }

    #[inline]
    pub(in crate::lower) fn find_what_load_asks(&self, load: ExprId) -> Option<ExprId> {
        match self.role_in_copies() {
            Role::None | Role::Registry => None,
            Role::Asks | Role::Factory { .. } => find_what_load_asks(self.hir, self.bound, load),
        }
    }

    /// The imported name or the load that a factory has replaced with `call`.
    pub(in crate::lower) fn find_text_under_link(&self, call: ExprId) -> Option<&'a [u8]> {
        let hir = self.hir;
        (matches!(self.role_in_copies(), Role::Factory { .. }) && is_link(hir, call))
            .then(|| &hir.text[hir[call].pos as usize..hir[call].end as usize])
    }

    /// `None`: as any other function.
    pub(in crate::lower) fn hides_frames_for_copies(&self, function: FnId) -> Option<bool> {
        let function = &self.hir[function];
        match self.role_in_copies() {
            Role::Registry => Some(true),
            role => {
                (role.header().contains(&function.start)).then_some(function.kind == FnKind::Arrow)
            }
        }
    }
}

impl FunctionLowering<'_, '_, '_, '_, '_> {
    /// Returns the `finder_of_copies` to put back.
    #[inline]
    pub(super) fn enter_load(&mut self, call: ExprId) -> Option<ExprId> {
        let finder = self.file.find_what_load_asks(call);
        core::mem::replace(&mut self.finder_of_copies, finder)
    }

    fn leave_if_undefined(&mut self, value: ValueId, target: BlockId) -> ValueId {
        let split = self.split_on_type(value, TypeTable::UNDEFINED);
        self.builder.switch_to(split.taken);
        self.jump(target);
        self.builder.switch_to(split.not_taken);
        split.not_taken_value
    }

    /// The load of the shared module reports a name that is not found.
    fn emit_resolved_name(
        &mut self,
        name: ValueId,
        referrer: ModuleId,
        is_import: bool,
        failed: BlockId,
    ) -> ValueId {
        let resolved = self.create_block();
        let handler = self.begin_handler();
        let path = self
            .builder
            .resolve_dynamic(name, referrer, is_import, !is_import);
        self.end_handler(handler);
        self.jump(resolved);

        self.continue_in(handler.block());
        self.builder.catch_value();
        self.jump(failed);

        self.continue_in(resolved);
        path
    }

    #[cold]
    pub(super) fn emit_copy_or(
        &mut self,
        sought: Sought,
        emit_shared: &mut dyn FnMut(&mut Self) -> ValueId,
    ) -> ValueId {
        let written = self.finder_of_copies.take();
        let was_in_tail_position = core::mem::take(&mut self.is_call_in_tail_position);
        let result = self.builder.create_variable(None);
        let (shared, done) = (self.create_block(), self.create_block());
        let finder = self.lower_expression(written.expect("the caller has tested it"));
        let finder = self.leave_if_undefined(finder, shared);
        let path = match sought {
            Sought::Module(ModuleRef::File(file)) => {
                self.emit_text(self.file.inputs.sources.public_path(file))
            }
            Sought::Module(_) => self.builder.undefined(),
            Sought::Required(name, referrer) => {
                self.emit_resolved_name(name, referrer, false, shared)
            }
            Sought::Imported(name) => {
                let referrer = self.file.module_id();
                self.emit_resolved_name(name, referrer, true, shared)
            }
        };
        let load = call::emit_call(self, finder, None, &[path]);
        let load = self.leave_if_undefined(load, shared);
        let copy = call::emit_call(self, load, None, &[]);
        self.builder.write_variable(result, copy);
        self.jump(done);

        self.continue_in(shared);
        let loaded = emit_shared(self);
        self.builder.write_variable(result, loaded);
        self.jump(done);

        self.continue_in(done);
        self.is_call_in_tail_position = was_in_tail_position;
        self.finder_of_copies = written;
        self.builder.read_variable(result)
    }

    pub(in crate::lower) fn emit_linked_jsx_import(
        &mut self,
        import: JsxImport,
    ) -> Option<ValueId> {
        let files = self.file.queries.files();
        let (symbol, _) =
            find_linked_jsx(files, self.file.file).filter(|it| it.1.contains(import))?;
        let links = self.get_binding(Binding::Symbol(symbol), self.file.bound.symbol(symbol).name);
        let key = self.file.name_key(files.atoms.intern(import.export_name()));
        let link = self.emit_get(links, PropertyName::Constant(key));
        Some(call::emit_call(self, link, None, &[]))
    }
}

/// The lines and columns of the file that a factory is made of.
#[cold]
pub(super) fn positions_without_header(text: &[u8], at: u32, length: u32) -> SourcePositions {
    let text = [&text[..at as usize], &text[(at + length) as usize..]].concat();
    let mut positions = crate::emit::source_positions(&text, compute_ecma_line_starts(&text));
    let line = positions.line_starts.partition_point(|&it| it <= at) - 1;
    let adjustments = &mut positions.column_adjustments;
    let place = adjustments.partition_point(|it| it.offset <= at);
    let column = match adjustments[..place].last() {
        Some(last) if last.line as usize == line => last.column + (at - last.offset),
        _ => at - positions.line_starts[line],
    };
    adjustments.insert(
        place,
        ColumnAdjustment {
            offset: at,
            line: line as u32,
            column,
        },
    );
    for adjustment in &mut adjustments[place..] {
        adjustment.offset += length;
    }
    for start in &mut positions.line_starts[line + 1..] {
        *start += length;
    }
    positions
}
