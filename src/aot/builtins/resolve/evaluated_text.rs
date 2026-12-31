use super::resolver::{ExprState, Resolver};
use super::{EvaluatedText, EvaluatedTextForm};
use crate::builtins::table::{self, BuiltinFlags, BuiltinId};
use bun_sema::atom::Atom;
use bun_sema::check::services::SignatureKind;
use bun_sema::fold::{Constant, FoldedValue};
use bun_sema::hir::{CallId, ExprId, ExprKind};
use smallvec::SmallVec;

fn evaluated_text_form(id: BuiltinId) -> Option<EvaluatedTextForm> {
    let evaluates_text = |id| table::has_flag(id, BuiltinFlags::EVALUATES_TEXT);
    debug_assert!(evaluates_text(BuiltinId::Function) && evaluates_text(BuiltinId::Eval));
    match id {
        BuiltinId::Function => Some(EvaluatedTextForm::FunctionBody),
        BuiltinId::Eval => Some(EvaluatedTextForm::Script),
        _ => None,
    }
}

impl Resolver<'_, '_> {
    pub(super) fn constant_text(&self, argument: ExprId) -> Option<Atom> {
        let input = self.input;
        let constant = match input.decisions.constant(input.hir, argument) {
            FoldedValue::Constant(constant) | FoldedValue::ConstantOutsideDeadZone(constant) => {
                constant
            }
            FoldedValue::Unknown => return None,
        };
        match constant {
            Constant::String(text) => Some(text),
            _ => None,
        }
    }

    fn constant_texts(&self, form: EvaluatedTextForm, call: CallId) -> Option<SmallVec<[Atom; 2]>> {
        let hir = self.input.hir;
        let mut arguments = hir.ids(hir.written_args(call));
        match form {
            EvaluatedTextForm::FunctionBody => arguments
                .map(|argument| self.constant_text(argument))
                .collect(),
            EvaluatedTextForm::Script => {
                let text = self.constant_text(arguments.next()?)?;
                Some(SmallVec::from_slice(&[text]))
            }
        }
    }

    #[rustfmt::skip]
    fn find_evaluated_text(&self, expr: ExprId) -> Option<EvaluatedText> {
        let input = self.input;
        match self.state(expr) {
            ExprState::NotEvaluated => return None,
            ExprState::Unvisited
            | ExprState::InProgress | ExprState::Unresolved | ExprState::Builtin(_)
            | ExprState::Held(_) | ExprState::DynamicGlobal(_) | ExprState::Intrinsic(_) => {}
        }
        let (call, invocation) = match input.hir[expr].kind {
            ExprKind::Call(call) => (call, SignatureKind::Call),
            ExprKind::New(call) => (call, SignatureKind::Construct),
            _ => return None,
        };
        let callee = self.value_of(input.hir[call].callee)?;
        let form = evaluated_text_form(callee.path.id)?;
        let is_direct_eval =
            input.bound.eval_scope(expr).is_some() || input.hir.is_settled_eval(call);
        if is_direct_eval
            || (form == EvaluatedTextForm::Script && invocation == SignatureKind::Construct)
        {
            return None;
        }
        let texts = self.constant_texts(form, call)?;
        Some(EvaluatedText { call: expr, form, callee: callee.path, texts })
    }

    pub(super) fn collect_evaluated_texts(&mut self) {
        let calls = self.evaluated_calls().iter();
        self.output.evaluated_texts = calls
            .filter_map(|&call| self.find_evaluated_text(call))
            .collect();
    }
}
