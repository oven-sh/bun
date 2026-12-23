use mordant_prove::Construct;
use mordant_prove::ir::{self, Clause, FnId, Keyword};
use rustc_middle::mir::{BasicBlock, BasicBlockData, Body};
use rustc_middle::ty::{self, Instance, Ty, TyCtxt};
use rustc_span::Span;

use super::super::rejection::{Rejection, refuse};
use super::types::{is_too_large, reaches};
use super::{Lowering, env, origin};

/// The clauses at the start of the body, each with the block that its marker call terminates.
fn clauses_at_entry<'tcx>(tcx: TyCtxt<'tcx>, body: &Body<'tcx>) -> Vec<(BasicBlock, Keyword)> {
    let mut keywords = Vec::new();
    let mut at = BasicBlock::ZERO;
    while let Some(keyword) = origin::keyword(tcx, body[at].terminator())
        && let Some(next) = body[at].terminator().successors().next()
        && body.basic_blocks.predecessors()[at].len() == keywords.len().min(1)
        && !matches!(keyword, Keyword::By | Keyword::Invariant)
    {
        keywords.push((at, keyword));
        at = next;
    }
    keywords
}

fn is_mut_ref(of: &Ty<'_>) -> bool {
    matches!(of.kind(), ty::Ref(_, _, how) if how.is_mut())
}

impl<'tcx> Lowering<'tcx> {
    /// The last block of the entry clauses, if callers use the function's contract and its body is
    /// not verified in this crate.
    pub(super) fn last_contract_block(
        &mut self,
        instance: Instance<'tcx>,
        id: FnId,
        body: &Body<'tcx>,
        function: &ir::Function,
    ) -> Option<BasicBlock> {
        let keywords = clauses_at_entry(self.tcx, body);
        let has = |keyword| keywords.iter().any(|it| it.1 == keyword);
        let is_lost = |(at, it): (_, &BasicBlockData<'_>)| {
            let keyword = origin::keyword(self.tcx, it.terminator());
            matches!(
                keyword,
                Some(Keyword::Requires | Keyword::Ensures | Keyword::Trusted | Keyword::Leaf)
            ) && !keywords.iter().any(|it| it.0 == at)
        };
        if body.basic_blocks.iter_enumerated().any(is_lost) {
            refuse(self.tcx, body.span, Rejection::HiddenAttributes);
        }
        let is_generic = instance.args.non_erasable_generics().next().is_some();
        let is_found = self.depth > 1 && !keywords.is_empty() && (function.is_local || is_generic);
        if is_found {
            self.roots.push(id);
        }
        let is_root = is_found || self.depth == 1;
        if is_root
            && function.in_normal_build
            && !has(Keyword::Trusted)
            && !keywords.is_empty()
            && let Some(why) = self.leaks_mut_ref(body)
        {
            refuse(self.tcx, self.tcx.def_span(instance.def_id()), why);
        }
        let is_lemma = body.return_ty().is_unit() && has(Keyword::Ensures);
        let skips_body =
            has(Keyword::Trusted) || !is_root && (function.in_normal_build || is_lemma);
        keywords.last().filter(|_| skips_body).map(|it| it.0)
    }

    /// Why the signature could pass a closure or a `&mut` to unverified code, if it could.
    fn leaks_mut_ref(&self, body: &Body<'tcx>) -> Option<Rejection<'static>> {
        let params = || body.args_iter().map(|it| body.local_decls[it].ty);
        let held = params().map(|it| {
            it.builtin_deref(false)
                .filter(|_| is_mut_ref(&it))
                .unwrap_or(it)
        });
        let mut all = held.chain([body.return_ty()]);
        all.find_map(|it| {
            if reaches(self.tcx, it, |_| false) {
                Some(Rejection::LargeTypeInSignature)
            } else if self.contains_callable(it) {
                Some(Rejection::ClosureInSignature)
            } else if reaches(self.tcx, it, |it| is_mut_ref(&it)) {
                Some(Rejection::MutRefInSignature)
            } else {
                None
            }
        })
    }

    /// A clause that is dropped would never be checked, so a failure is reported even on a path
    /// that no proof reaches.
    pub(super) fn clause(
        &mut self,
        keyword: Keyword,
        closure: Ty<'tcx>,
        of: &Body<'tcx>,
        at: Span,
    ) -> Result<Clause, Construct> {
        let read = match *closure.kind() {
            _ if is_too_large(closure) => Err(Construct::AttributeOnLargeTypes),
            ty::Closure(def, args) => self
                .check_closure_signature(keyword, args.as_closure(), of)
                .map(|()| (def, args)),
            _ => Err(Construct::AttributeWithoutClosure),
        };
        let (def, args) = read.inspect_err(|why| {
            self.tcx.dcx().span_err(at, why.to_string());
        })?;
        self.clauses.insert(def);
        Ok(Clause {
            keyword,
            closure: self.function_id(Instance::new_raw(def, args)),
            at: self.span(at),
        })
    }

    /// The macros only have tokens, so the closure's parameters are checked against the function's
    /// types.
    fn check_closure_signature(
        &self,
        keyword: Keyword,
        closure: ty::ClosureArgs<TyCtxt<'tcx>>,
        of: &Body<'tcx>,
    ) -> Result<(), Construct> {
        let tcx = self.tcx;
        if !matches!(keyword, Keyword::Requires | Keyword::Ensures) {
            return Ok(());
        }
        let shared = |it: Ty<'tcx>| match *it.kind() {
            ty::Ref(region, to, _) => Ty::new_imm_ref(tcx, region, to),
            _ => it,
        };
        let params = || of.args_iter().map(|it| of.local_decls[it].ty);
        let mut expected: Vec<_> = params().map(shared).collect();
        if keyword == Keyword::Ensures {
            // Nothing can be written through a shared reference, but a `&mut` may be stored there.
            let lends = params().any(|it| is_mut_ref(&it));
            let is_value = |it: &Ty<'tcx>| !is_mut_ref(it) && (lends || !it.is_ref());
            for value in params().filter(is_value).chain([of.return_ty()]) {
                if reaches(tcx, value, |_| false) {
                    return Err(Construct::AttributeOnLargeTypes);
                } else if reaches(tcx, value, |it| is_mut_ref(&it)) {
                    return Err(Construct::EnsuresWithBorrow);
                }
            }
            expected.extend(params().filter(is_mut_ref).map(shared));
            expected.push(of.return_ty());
        }
        let signature = tcx.normalize_erasing_late_bound_regions(env(), closure.sig());
        if closure.upvar_tys().is_empty() && signature.inputs()[0].tuple_fields()[..] == expected {
            return Ok(());
        }
        Err(Construct::AttributeOnSignature)
    }
}
