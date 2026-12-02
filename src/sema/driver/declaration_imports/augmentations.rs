//! `declare module "dependency" { .. }` can't have a `resolution-mode`, so its file needs the format that leads there.

use super::edits::{Edits, Parsed, cat, with_parsed};
use super::generated::{suffixed, without_extension};
use super::globals::{Helper, Names, global_namespace};
use super::imports::{FileForm, Resolved, bindings_of};
use super::{Place, Publisher, Target, native};
use bun_sema::check::DeclaredImport;
use bun_sema::hir::{
    ImportEqualsTarget, ModuleName, ResolutionMode, SpecifierKind, StmtId, StmtKind,
};
use bun_sema::program::FileId;
use bun_sema::resolve::split_package_name;

impl Publisher<'_, '_, '_, '_> {
    /// Adds the files that have them now to `loads`.
    pub(super) fn move_augmentations(
        &mut self,
        file: FileId,
        text: &[u8],
        loads: &mut Vec<Target>,
    ) -> Vec<u8> {
        with_parsed(text, |parsed| {
            let mut edits = Edits::default();
            for block in parsed.top_level() {
                if let Some(format) = self.format_for_augmentation(file, parsed, block) {
                    match self.move_augmentation(file, parsed, block, format, loads) {
                        Some(instead) => edits.replace(parsed.range(block), instead),
                        None => edits.remove(parsed.text, parsed.range(block)),
                    }
                }
            }
            edits.apply(parsed.text).0
        })
    }

    fn format_for_augmentation(
        &mut self,
        file: FileId,
        parsed: &Parsed<'_, '_>,
        statement: StmtId,
    ) -> Option<ResolutionMode> {
        let StmtKind::Module(block) = parsed.hir[statement].kind else {
            return None;
        };
        let ModuleName::String(name) = parsed.hir[block].name else {
            return None;
        };
        let (name, kind) = (parsed.name(name), SpecifierKind::Import);
        match self.resolve(parsed, file, name, kind, ResolutionMode::None) {
            Resolved::Installed(target, _) => self.other_format_for(name, &target),
            // Nothing in the project imports it, so it isn't loaded.
            Resolved::Kept(target) if split_package_name(name).0 != self.build.package.name => {
                self.other_format_for(name, &target)
            }
            _ => None,
        }
    }

    /// Returns what takes the place of the block.
    fn move_augmentation(
        &mut self,
        file: FileId,
        parsed: &Parsed<'_, '_>,
        block: StmtId,
        format: ResolutionMode,
        loads: &mut Vec<Target>,
    ) -> Option<Vec<u8>> {
        let (hir, (start, end)) = (&parsed.hir, parsed.range(block));
        let (path, text) = (
            native(self.checker.source_path(file)),
            parsed.slice(start, end),
        );
        let namespace = cat!(b"_", self.unique_name(text));
        let mut names = Names::default();
        with_parsed(text, |it| names.add(it, FileForm::Script));

        let (mut moved, mut helper, mut locals) = (Vec::new(), Helper::default(), Vec::new());
        let alias = |name: &[u8]| cat!(b"import ", name, b" = ", namespace, b".", name, b";\n");
        for statement in parsed.top_level() {
            let (spec, kind) = match hir[statement].kind {
                StmtKind::Import(it) => (hir[it].spec, SpecifierKind::Import),
                StmtKind::ImportEquals(it)
                    if matches!(hir[it].target, ImportEqualsTarget::Require(_)) =>
                {
                    (hir[it].target.spec(), SpecifierKind::Require)
                }
                _ => {
                    for name in parsed.names_bound_by(statement) {
                        if names.is_used(name) && !locals.iter().any(|it| it == name) {
                            locals.push(name.to_vec());
                            moved.extend(alias(name));
                        }
                    }
                    continue;
                }
            };
            let mut bindings = bindings_of(parsed, statement).1;
            bindings.retain(|it| names.is_used(it.name));
            let at = parsed.specifier_after(hir[statement].start);
            let Some((from, to)) = at.filter(|_| !bindings.is_empty()) else {
                continue;
            };
            let (specifier, mode) = (parsed.slice(from, to), ResolutionMode::None);
            let declared = self.resolve_as_declared(file, parsed.name(spec), kind, mode);
            let exported = self.names_to_hand_over(file, &declared);
            for binding in &bindings {
                if let DeclaredImport::Package { .. } = declared {
                    moved.extend(binding.import_as(binding.name, true, specifier));
                } else {
                    helper.import(parsed, binding, binding.name, specifier, &exported);
                    moved.extend(alias(binding.name));
                }
            }
        }
        moved.extend(cat!(text, b"\nexport {};\n"));

        let form = FileForm::ModuleIn(format);
        let mut published = self.rewrite_imports(vec![(file, moved)], Vec::new(), form);
        let id = cat!(b"*imports:", path, b":", text);
        (published.loads).extend(self.add_helper(id, file, &namespace, helper));
        let place = suffixed(Some(&Place::Like(without_extension(&path))), b".augment");
        let id = cat!(b"*augment:", path, b":", text);
        loads.push(self.add_generated(id, place, published, Some(file)));
        (!locals.is_empty()).then(|| global_namespace(&namespace, &locals))
    }
}
