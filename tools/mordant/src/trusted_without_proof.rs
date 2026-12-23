use crate::baseline::emit;
use rustc_attr_ir::Attribute;
use rustc_lint::{LateContext, LateLintPass};

rustc_lint::declare_lint! {
    /// Flags `#[mordant::trusted]`: `cargo mordant prove` assumes the function's other attributes,
    /// and each proof that calls it depends on them. The baseline records how many there are.
    pub TRUSTED_WITHOUT_PROOF,
    Warn,
    "a function whose attributes cargo mordant prove assumes without proof"
}

rustc_lint::declare_lint_pass!(TrustedWithoutProof => [TRUSTED_WITHOUT_PROOF]);

impl<'tcx> LateLintPass<'tcx> for TrustedWithoutProof {
    fn check_attribute(&mut self, cx: &LateContext<'tcx>, attribute: &'tcx Attribute) {
        if let Attribute::Tool(item) = attribute
            && item.path.to_string() == "mordant::trusted"
        {
            emit(
                cx,
                TRUSTED_WITHOUT_PROOF,
                item.span,
                "this function's attributes are assumed, not proved",
                "remove `trusted` if the body can be proved, or move the unsupported part into a smaller function",
            );
        }
    }
}
