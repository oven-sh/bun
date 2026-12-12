use bun_sema::hir::{ExprId, ExprKind, TypeNodeId, TypeNodeKind};

use crate::ir::{LayoutId, LayoutKey, TypeId};
use crate::lower::fragment::LayoutAtPlace;
use crate::lower::{CheckerTypeId, FileLowering, SourceKind, last_token_position};

const MAX_DEPTH_OF_CONTENTS: usize = 3;

impl FileLowering<'_, '_, '_, '_> {
    /// Lists what the check and the lowering of the file have left, and asks neither for more: code that isn't lowered
    /// has no type here, and a type that the file has no layout for names none.
    pub(super) fn note_layouts_at_places(&mut self) {
        if self.source != SourceKind::Program {
            return;
        }
        let (file, hir) = (self.file, self.hir);
        let mut found = Vec::new();
        for &layout in self.fragment.layouts_named_in_file() {
            if let LayoutKey::Class(class) = self.fragment.layout_key(layout)
                && class.file == file
            {
                found.push(LayoutAtPlace::new(hir[class.class].name_pos, layout));
            }
        }
        // The program can hand over an object of a class of a package. What the package does with its own objects
        // is not the program's to fix.
        if !self.is_of_program_in_report() {
            found
                .into_iter()
                .for_each(|place| self.fragment.note_layout_at_place(place));
            return;
        }
        let literals = self.layouts.literals.iter();
        found.extend(
            literals.map(|(&literal, &layout)| LayoutAtPlace::new(hir[literal].pos, layout)),
        );
        for (index, node) in (0..).zip(hir.types.iter()) {
            if let TypeNodeKind::Ref { name, .. } = node.kind
                && let Some(at) = name.iter().next_back().map(|it| hir[it].pos())
                && let Some(ty) = (self.queries).find_type_left_at_type_node(TypeNodeId(index))
            {
                self.add_layouts_of(ty, at, false, &mut found);
            }
        }
        for index in 0..hir.exprs.len() as u32 {
            let expression = ExprId(index);
            match hir.written_kind(expression) {
                ExprKind::New(site) => {
                    if let Some(made) = self.queries.find_type_left_at_expression(expression) {
                        let callee = hir.skip_type_assertions(hir[site].callee);
                        let at = last_token_position(hir, callee, |_, _| false);
                        self.add_layouts_of(made, at, false, &mut found);
                    }
                }
                ExprKind::Dot { obj, .. } | ExprKind::Index { obj, .. } => {
                    if let Some(ty) = self.queries.find_type_left_at_expression(obj) {
                        // Where the engine reports the access. `new A()` may count as `new A`.
                        let behind = last_token_position(hir, obj, |_, _| false);
                        let at_callee =
                            last_token_position(hir, obj, |_, it| hir[it].args.len() == 0);
                        self.add_layouts_of(ty, behind, false, &mut found);
                        if at_callee != behind {
                            self.add_layouts_of(ty, at_callee, false, &mut found);
                        }
                    }
                    if let Some(ty) = self.queries.find_type_left_at_expression(expression) {
                        let at = last_token_position(hir, expression, |_, _| false);
                        self.add_layouts_of(ty, at, true, &mut found);
                    }
                }
                _ => {}
            }
        }
        for place in found {
            self.fragment.note_layout_at_place(place);
        }
    }

    /// `with_contents`: a list, a map or a promise of objects gives them away too.
    fn add_layouts_of(
        &mut self,
        ty: CheckerTypeId,
        at: u32,
        with_contents: bool,
        found: &mut Vec<LayoutAtPlace>,
    ) {
        let Some(mapped) = self.find_type_mapped_in_file(ty) else {
            return;
        };
        let types = &self.fragment.types;
        let own = types.get(mapped.ty).layouts.iter();
        found.extend(own.map(|&layout| LayoutAtPlace::new(at, layout)));
        if !with_contents {
            return;
        }
        let mut pending: Vec<(TypeId, usize)> = vec![(mapped.ty, 0)];
        while let Some((holder, depth)) = pending.pop() {
            let parts = types.get(holder).classes.iter();
            for &held in parts.flat_map(|part| &part.contents) {
                let layouts = types.get(held).layouts.iter();
                found.extend(layouts.map(|&layout| LayoutAtPlace {
                    is_of_contents: true,
                    ..LayoutAtPlace::new(at, layout)
                }));
                if depth + 1 < MAX_DEPTH_OF_CONTENTS {
                    pending.push((held, depth + 1));
                }
            }
        }
    }
}

impl LayoutAtPlace {
    fn new(at: u32, layout: LayoutId) -> LayoutAtPlace {
        LayoutAtPlace {
            at,
            layout,
            is_of_contents: false,
        }
    }
}
