use std::borrow::Cow;

use bun_sema::hir::{ArenaFew, File, IdList, MovedExport, StmtId, StmtKind, rare};

/// tsc and `bun run` print `export = value` at the end of the file.
pub(crate) fn move_to_end<'s>(
    hir: &mut File<'s>,
    text: &[u8],
    parse: impl FnOnce(&[u8]) -> File<'s>,
) {
    if hir.rare_syntax & rare::EXPORT_ASSIGNMENT == 0 || hir.is_js() {
        return;
    }
    let is_export = |it: &StmtId| matches!(hir[*it].kind, StmtKind::ExportAssign(_));
    let is_in_order = (hir.ids(hir.body).skip_while(|it| !is_export(it))).all(|it| {
        is_export(&it)
            || hir.is_erased_statement(it)
            || matches!(hir[it].kind, StmtKind::Empty | StmtKind::Fn(_))
    });
    if is_in_order {
        return;
    }
    let (mut whole, mut moved) = (text.to_vec(), Vec::new());
    for export in hir.ids(hir.body).filter(is_export) {
        let (written_start, start) = (hir[export].start, whole.len() as u32 + 1);
        whole.push(b'\n');
        whole.extend_from_slice(&text[written_start as usize..hir[export].loc.end as usize]);
        moved.push(MovedExport {
            start,
            end: whole.len() as u32,
            written_start,
        });
    }
    let mut in_order = parse(&text_to_parse(&whole, &moved));
    let body: Vec<StmtId> = in_order.ids(in_order.body).collect();
    for statement in body {
        // `bun run` inlines no constant that is declared below it.
        if (moved.iter()).any(|it| it.written_start == in_order[statement].start) {
            in_order[statement].kind = StmtKind::Block(IdList::EMPTY);
        }
    }
    in_order.comment_directives = std::mem::take(&mut hir.comment_directives);
    in_order.moved_exports = ArenaFew::from_iter_in(moved.into_iter(), hir.arena());
    in_order.text = Cow::Owned(whole);
    *hir = in_order;
}

/// `text` without `moved` where they are written. What stands in for one ends the statements around it as it did.
pub(crate) fn text_to_parse<'t>(text: &'t [u8], moved: &[MovedExport]) -> Cow<'t, [u8]> {
    let mut text = Cow::Borrowed(text);
    for it in moved {
        let length = (it.end - it.start) as usize;
        let written = &mut text.to_mut()[it.written_start as usize..][..length];
        written.fill(b' ');
        written[length - 1] = b';';
        written[..b"debugger".len()].copy_from_slice(b"debugger");
    }
    text
}
