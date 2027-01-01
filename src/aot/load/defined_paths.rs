//! The folder matches `--define`, and lowering reads a value that starts at a global. Any other value is written
//! into the tree here, so that every analysis sees it like written code.

use bun_sema::atom::{Atom, Interner, known};
use bun_sema::bind::{Binding, Bound, Parent};
use bun_sema::fold::{Decision, NAME_OF_IMPORT_META};
use bun_sema::hir::{
    BinOp, Chain, ExprFlags, ExprId, ExprKind, FileBuilder, IdList, Keyword, PropKind,
    TextWrittenByLoader, TypeNodeKind, rare,
};
use bun_sema::resolve::{TransformRequest, TreeChange};
use bun_sema::session::Arena;

use super::react_compiler::module_items::finish_file;

struct Writer<'a, 's> {
    file: FileBuilder,
    bound: &'a Bound<'s>,
    atoms: &'a Interner<'s>,
}

impl Writer<'_, '_> {
    fn expression(&mut self, at: ExprId, kind: ExprKind) -> ExprId {
        let written = self.file.expr(kind, self.file[at].pos, self.file[at].end);
        self.file.add_flags(written, ExprFlags::WRITTEN_FOR_DEFINE);
        written
    }

    fn parent(&self, e: ExprId) -> Option<ExprId> {
        match self.bound.parent_of_expr(e) {
            Parent::Expr(parent) => parent.some(),
            _ => None,
        }
    }

    /// The program was checked against the type of the key, so the value must not add errors.
    fn cast(&mut self, at: ExprId, expr: ExprId, ty: TypeNodeKind) -> ExprKind {
        let ty = self.file.ty(ty, self.file[at].pos, self.file[at].end);
        ExprKind::As { expr, ty }
    }

    /// What follows `a?.b` is no optional chain once that is replaced.
    fn end_optional_chain(&mut self, mut link: ExprId) {
        while let Some(parent) = self.parent(link) {
            let chain = match &mut self.file[parent].kind {
                ExprKind::Dot { obj, chain, .. } | ExprKind::Index { obj, chain, .. }
                    if *obj == link =>
                {
                    chain
                }
                &mut ExprKind::Call(call) => match &mut self.file[call] {
                    call if call.callee == link => &mut call.chain,
                    _ => return,
                },
                ExprKind::NonNull(_) => &mut Chain::Continue,
                _ => return,
            };
            if *chain != Chain::Continue {
                return;
            }
            *chain = Chain::No;
            link = parent;
        }
    }

    /// What `toString()` of the function around it shows.
    #[optimize(size)]
    fn write_text(&mut self, key: ExprId, root: Atom, members: &[Atom]) {
        let with_default = self.parent(key).filter(
            |&it| matches!(self.file[it].kind, ExprKind::Assign { target, .. } if target == key),
        );
        let mut text = Vec::new();
        if let ExprKind::Ident(name) = self.file[key].kind
            && let Parent::Prop(property) = self.bound.parent_of_expr(with_default.unwrap_or(key))
            && self.file[property].kind == PropKind::Shorthand
        {
            self.file[property].kind = PropKind::Init;
            text = [self.atoms.bytes(name), b": "].concat();
        }
        text.extend_from_slice(self.atoms.bytes(root));
        for &member in members {
            text.push(b'.');
            text.extend_from_slice(self.atoms.bytes(member));
        }
        let (start, end) = (self.file[key].pos, self.file[key].end);
        // Only brackets keep the key apart from the keywords in `return(a)["b"]in c`.
        let in_front = self.file.text.get((start as usize).wrapping_sub(1));
        if in_front.is_some_and(u8::is_ascii_lowercase) {
            text.insert(0, b' ');
        }
        let mut behind = self.file.text.iter().skip(end as usize);
        if (behind.find(|&&it| it != b'!')).is_some_and(u8::is_ascii_lowercase) {
            text.push(b' ');
        }
        let text = self.atoms.intern(&text);
        (self.file.texts_written_by_loader).push(TextWrittenByLoader { start, end, text });
    }

    #[optimize(size)]
    fn write_path(&mut self, key: ExprId, root: Atom, members: &[Atom]) {
        self.write_text(key, root, members);
        self.end_optional_chain(key);

        let (pos, end) = (self.file[key].pos, self.file[key].end);
        let mut kind = ExprKind::Ident(root);
        if self.atoms.bytes(root) == NAME_OF_IMPORT_META {
            self.file.rare_syntax |= rare::IMPORT_META;
            kind = ExprKind::ImportMeta;
        } else if root == known::this {
            kind = ExprKind::This;
        }
        if !self.file.is_js() {
            let value = self.expression(key, kind);
            kind = self.cast(key, value, TypeNodeKind::Keyword(Keyword::Any));
        }
        for &member in members {
            let object = self.expression(key, kind);
            kind = self.file.dot((object, Chain::No), (member, pos), end);
        }

        if let written @ ExprKind::Ident(name) = self.file[key].kind
            && name != known::this
            && !self.file.is_js()
        {
            let type_of_key = TypeNodeKind::Typeof {
                name: self.file.entity_name([(name, pos)].into_iter()),
                args: IdList::EMPTY,
                has_type_arguments: false,
                expr: self.expression(key, written),
            };
            let value = self.expression(key, kind);
            kind = self.cast(key, value, type_of_key);
        }

        // A tag that is a lowercase name would be a string.
        if let ExprKind::Ident(_) = kind
            && let Some(parent) = self.parent(key)
            && matches!(self.file[parent].kind, ExprKind::Jsx(jsx) if self.file[jsx].tag == key)
        {
            kind = ExprKind::Binary {
                op: BinOp::Comma,
                left: self.expression(key, ExprKind::Null),
                right: self.expression(key, kind),
            };
        }

        self.file[key].kind = kind;
        self.file.expr_flags[key.idx()] &= ExprFlags::PARENTHESIZED;
        self.file.add_flags(key, ExprFlags::WRITTEN_FOR_DEFINE);
    }
}

#[optimize(size)]
pub(crate) fn write_defined_paths<'s>(
    arena: &'s Arena,
    atoms: &Interner<'s>,
    request: &mut TransformRequest<'_, 's>,
    defined_this: &[ExprId],
) -> TreeChange {
    let (hir, bound, decisions) = (&*request.hir, request.bound, &request.analysis.decisions);
    let find_path = |key: ExprId| {
        let Decision::GlobalPath(&[root, ref members @ ..]) = decisions.decision(key) else {
            return None;
        };
        let starts_at_global = atoms.bytes(root) != NAME_OF_IMPORT_META
            && root != known::this
            && bound.runtime.binding_of_defined_path(key) == Binding::Free;
        let stays =
            starts_at_global || decisions.is_dead_expr(key) || hir.is_replaced_by_parser(key);
        (!stays).then_some((key, root, members))
    };
    let keys = (0..hir.exprs.len() as u32).map(ExprId);
    let paths: Vec<_> = keys.filter_map(find_path).collect();
    if paths.is_empty() && defined_this.is_empty() {
        return TreeChange::Unchanged;
    }

    let file = FileBuilder::from_file(request.hir);
    let mut writer = Writer { file, bound, atoms };
    // As a free name it matches like any other key, and no analysis takes it for the exports.
    for &this in defined_this {
        writer.file[this].kind = ExprKind::Ident(known::this);
    }
    for (key, root, members) in paths {
        writer.write_path(key, root, members);
    }
    *request.hir = finish_file(writer.file, arena, atoms);
    TreeChange::Changed
}
