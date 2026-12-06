//! Projects a diff of the *normalized* re-prints of two files back onto their *original* lines: what changed is
//! decided on the canonical form (so `1 + 1` vs `2`, quote style or a reformat is not a change, and a branch that
//! became dead is), what is shown is the author's text (comments, types, JSX and names intact).

use std::borrow::Cow;
use std::collections::BTreeSet;

use crate::cli::pm_diff_command::Threads;
use crate::cli::pm_diff_normalize::{MapPoint, Normalized, same_program};
use bun_text_diff as text_diff;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(crate) enum Operation {
    Equal,
    Delete,
    Insert,
}

/// One displayed line. Numbers are 1-based and real (they index the original files).
#[derive(Clone, Copy)]
pub(crate) struct Op<'a> {
    pub kind: Operation,
    pub old_no: usize,
    pub new_no: usize,
    pub text: &'a [u8],
    /// An unchanged line whose canonical form nevertheless changed (it moved into or out of dead code).
    pub affected: bool,
    /// A line of closing brackets directly below the `+` lines that it was added with. It is shown
    /// as an unchanged line, but it is not part of the old side.
    pub came_along: bool,
}

pub(crate) struct Projection<'a> {
    pub ops: Vec<Op<'a>>,
    /// Textually different lines that were folded away as equivalent.
    pub hidden: usize,
}

impl Projection<'_> {
    /// Checks all folded lines at once: the old side that the diff shows, which is `old` with the
    /// folded lines in `new`'s text, has to be the same program as `old`.
    pub(crate) fn holds(&self, path: &[u8], old: &[u8], new: &[u8], same_key: bool) -> bool {
        let mut shown = Vec::with_capacity(old.len());
        let mut removed = Vec::new();
        let on_old_side =
            (self.ops.iter()).filter(|op| op.kind != Operation::Insert && !op.came_along);
        for (line, op) in on_old_side.enumerate() {
            if op.kind == Operation::Delete {
                removed.push(line as u32);
            }
            shown.extend_from_slice(op.text);
            shown.push(b'\n');
        }
        if shown == new {
            return same_key;
        }
        shown == old || same_program(path, old, &shown, &removed)
    }
}

/// A plain line diff as `Op`s — the skeleton every view starts from.
pub(crate) fn line_ops<'a>(old: &'a [u8], new: &'a [u8]) -> Vec<Op<'a>> {
    let hunks = text_diff::diff_lines(old, new);
    let lines = |text: &[u8]| bun_core::strings::count_char(text, b'\n') + 1;
    let inserted: usize = hunks.iter().map(|h| lines(&new[h.b_lo..h.b_hi])).sum();
    let mut ops = Vec::with_capacity(lines(old) + inserted);
    // A line is numbered by the position it occupies on each side; a side that did not advance keeps its last.
    let (mut o, mut n) = (0usize, 0usize);
    let mut oa = 0usize;
    for h in hunks.iter().chain(core::iter::once(&text_diff::Hunk {
        a_lo: old.len(),
        a_hi: old.len(),
        b_lo: new.len(),
        b_hi: new.len(),
    })) {
        for line in super::pm_diff_command::Lines(&old[oa..h.a_lo]) {
            o += 1;
            n += 1;
            ops.push(Op {
                kind: Operation::Equal,
                old_no: o,
                new_no: n,
                text: line,
                affected: false,
                came_along: false,
            });
        }
        for line in super::pm_diff_command::Lines(&old[h.a_lo..h.a_hi]) {
            o += 1;
            ops.push(Op {
                kind: Operation::Delete,
                old_no: o,
                new_no: n,
                text: line,
                affected: false,
                came_along: false,
            });
        }
        for line in super::pm_diff_command::Lines(&new[h.b_lo..h.b_hi]) {
            n += 1;
            ops.push(Op {
                kind: Operation::Insert,
                old_no: o,
                new_no: n,
                text: line,
                affected: false,
                came_along: false,
            });
        }
        oa = h.a_hi;
    }
    ops
}

/// What the key says about the printed lines that an original line produced.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum Image {
    None,
    Equal,
    /// At least one of them changed.
    Changed,
}

struct Side {
    /// Per original line (0-based).
    images: Vec<Image>,
    /// The original columns that carry a mapping (token starts that survived), by line and sorted.
    mapped: Vec<u32>,
    /// Per original line and one more: where its part of `mapped` starts.
    first_mapped: Vec<u32>,
}

impl Side {
    /// `key_changed` says per printed line whether the key diff marked it changed.
    fn new(original: &[u8], norm: &Normalized, mut key_changed: Vec<bool>) -> Side {
        // Comments the printer kept (`/*!`) are judged by the text skeleton, not the key: a changed banner must
        // not mark the statement whose point its line repeats.
        let mut kept = Vec::new();
        for (g, line) in super::pm_diff_command::Lines(&norm.text).enumerate() {
            let t = line.trim_ascii_start();
            // Only `*`, `* …`, `*/` continue a block comment; `*name(`, `*[Symbol.x](`, `*#p(`, `*"k"(` are generators.
            let continues_block =
                t.starts_with(b"*") && matches!(t.get(1), None | Some(b' ' | b'*' | b'/' | b'\t'));
            if t.starts_with(b"/*") || t.starts_with(b"//") || continues_block {
                if bun_ast::G::Comment::is_legal(t) {
                    kept.extend(norm.kept_comment_at(g, line.len() - t.len()));
                }
                if let Some(c) = key_changed.get_mut(g) {
                    *c = false;
                }
            }
        }
        // The points of such a comment, and each line that starts by repeating one, are where the comment is
        // written. They are not code of that line.
        let code: Cow<'_, [MapPoint]> = if kept.is_empty() {
            Cow::Borrowed(&norm.map)
        } else {
            kept.sort_unstable();
            let is_code = |m: &&MapPoint| kept.binary_search(&(m.orig_line, m.orig_col)).is_err();
            norm.map.iter().filter(is_code).copied().collect()
        };
        let lines = bun_core::strings::count_char(original, b'\n') + 1;
        let mut images = vec![Image::None; lines];
        for m in code.iter() {
            if let Some(image) = images.get_mut(m.orig_line as usize) {
                *image = (*image).max(match key_changed.get(m.gen_line as usize) {
                    Some(false) => Image::Equal,
                    _ => Image::Changed,
                });
            }
        }
        // A counting sort by line. `first_mapped[line + 1]` is where the next column of `line` goes.
        let on_a_line = || code.iter().filter(|m| (m.orig_line as usize) < lines);
        let mut first_mapped = vec![0u32; lines + 2];
        for m in on_a_line() {
            first_mapped[m.orig_line as usize + 2] += 1;
        }
        for line in 2..first_mapped.len() {
            first_mapped[line] += first_mapped[line - 1];
        }
        let mut mapped = vec![0u32; first_mapped[lines + 1] as usize];
        for m in on_a_line() {
            let at = &mut first_mapped[m.orig_line as usize + 1];
            mapped[*at as usize] = m.orig_col;
            *at += 1;
        }
        first_mapped.pop();
        for &[from, to] in first_mapped.array_windows() {
            mapped[from as usize..to as usize].sort_unstable();
        }
        Side {
            first_mapped,
            images,
            mapped,
        }
    }
    /// The line produced canonical output and none of it changed.
    fn keyed_equal(&self, line0: usize) -> bool {
        self.images.get(line0) == Some(&Image::Equal)
    }
    fn no_image(&self, line0: usize) -> bool {
        self.images.get(line0).is_none_or(|&it| it == Image::None)
    }
    /// Some surviving token starts inside `[lo, hi)` on that line: the differing text is code the key vouched for.
    fn mapped_within(&self, line0: usize, lo: usize, hi: usize) -> bool {
        let Some(&[from, to]) = self.first_mapped.get(line0..line0 + 2) else {
            return false;
        };
        let on_line = &self.mapped[from as usize..to as usize];
        let first = on_line.partition_point(|&it| (it as usize) < lo);
        on_line.get(first).is_some_and(|&it| (it as usize) < hi)
    }
}

/// Only whitespace and grouping punctuation: a line the printer may add or drop without meaning anything.
fn trivial(text: &[u8]) -> bool {
    text.iter().all(|b| {
        b.is_ascii_whitespace()
            || matches!(b, b'(' | b')' | b'{' | b'}' | b'[' | b']' | b';' | b',')
    })
}

/// For lines the key has no opinion on (directives, lone comments): equal once whitespace, semicolons and quote
/// style are ignored.
fn loose(text: &[u8]) -> Vec<u8> {
    text.iter()
        .filter(|b| !b.is_ascii_whitespace() && **b != b';')
        .map(|&b| if b == b'\'' { b'"' } else { b })
        .collect()
}

fn changed_lines(a: &[u8], b: &[u8]) -> (Vec<bool>, Vec<bool>) {
    let count = |t: &[u8]| {
        if t.is_empty() {
            0
        } else {
            bun_core::strings::count_char(t, b'\n') + usize::from(!t.ends_with(b"\n"))
        }
    };
    let (mut ca, mut cb) = (vec![false; count(a)], vec![false; count(b)]);
    let (mut la, mut lb) = (0usize, 0usize);
    let (mut oa, mut ob) = (0usize, 0usize);
    for h in text_diff::diff_lines(a, b) {
        la += count(&a[oa..h.a_lo]);
        lb += count(&b[ob..h.b_lo]);
        for c in &mut ca[la..la + count(&a[h.a_lo..h.a_hi])] {
            *c = true;
        }
        for c in &mut cb[lb..lb + count(&b[h.b_lo..h.b_hi])] {
            *c = true;
        }
        la += count(&a[h.a_lo..h.a_hi]);
        lb += count(&b[h.b_lo..h.b_hi]);
        oa = h.a_hi;
        ob = h.b_hi;
    }
    (ca, cb)
}

fn widen(text: &[u8], (mut lo, mut hi): (usize, usize)) -> (usize, usize) {
    let ident = |b: u8| b.is_ascii_alphanumeric() || b == b'_' || b == b'$' || b & 0x80 != 0;
    while lo > 0 && ident(text[lo - 1]) && text.get(lo).is_some_and(|&b| ident(b)) {
        lo -= 1;
    }
    while hi < text.len() && ident(text[hi]) && hi > 0 && ident(text[hi - 1]) {
        hi += 1;
    }
    (lo, hi)
}

/// The differing byte span of `a` against `b` (common prefix/suffix removed).
fn span(a: &[u8], b: &[u8]) -> (usize, usize) {
    let lo = a.iter().zip(b).take_while(|(x, y)| x == y).count();
    let max_suffix = a.len().min(b.len()) - lo;
    let suffix = a
        .iter()
        .rev()
        .zip(b.iter().rev())
        .take(max_suffix)
        .take_while(|(x, y)| x == y)
        .count();
    (lo, a.len() - suffix)
}

/// Also returns the plain line diff, with nothing folded away.
pub(crate) fn project<'a>(
    old: &'a [u8],
    new: &'a [u8],
    key_old: &Normalized,
    key_new: &Normalized,
    threads: Threads,
) -> (Projection<'a>, Vec<Op<'a>>) {
    let (raw, (so, sn)) = threads.join(
        old.len() + new.len(),
        || line_ops(old, new),
        || {
            let (kco, kcn) = changed_lines(&key_old.text, &key_new.text);
            (Side::new(old, key_old, kco), Side::new(new, key_new, kcn))
        },
    );
    let mut ops: Vec<Op<'a>> = Vec::with_capacity(raw.len());
    let mut hidden = 0usize;
    let mut i = 0;
    while i < raw.len() {
        if raw[i].kind == Operation::Equal {
            let op = raw[i];
            // Same text on both sides but only one side produced code from it: it went dead, or came alive.
            let affected =
                !trivial(op.text) && (so.no_image(op.old_no - 1) != sn.no_image(op.new_no - 1));
            ops.push(Op { affected, ..op });
            i += 1;
            continue;
        }
        let start = i;
        while i < raw.len() && raw[i].kind != Operation::Equal {
            i += 1;
        }
        let run = &raw[start..i];
        let dels: Vec<Op<'a>> = run
            .iter()
            .filter(|o| o.kind == Operation::Delete)
            .copied()
            .collect();
        let ins: Vec<Op<'a>> = run
            .iter()
            .filter(|o| o.kind == Operation::Insert)
            .copied()
            .collect();
        // A line may fold away when the key vouches for it, it is only punctuation, or (having no image at all —
        // a directive, a lone comment) it loosely equals an image-less line on the other side.
        let unseen_old: BTreeSet<Vec<u8>> = dels
            .iter()
            .filter(|d| so.no_image(d.old_no - 1) && !trivial(d.text))
            .map(|d| loose(d.text))
            .collect();
        let unseen_new: BTreeSet<Vec<u8>> = ins
            .iter()
            .filter(|n| sn.no_image(n.new_no - 1) && !trivial(n.text))
            .map(|n| loose(n.text))
            .collect();
        let ok = |side: &Side, line0: usize, text: &[u8], others: &BTreeSet<Vec<u8>>| {
            if side.no_image(line0) {
                trivial(text) || others.contains(&loose(text))
            } else {
                side.keyed_equal(line0)
            }
        };
        if dels.len() == ins.len() {
            // Line against line: beyond both being vouched for, the differing span itself must be code the key saw
            // (or whitespace) — otherwise it is a type annotation or inline comment riding on an unchanged statement.
            // Kept pairs stay adjacent (`-` then `+`); hidden ones become the new side's line as context, in place.
            let mut keep_d: Vec<Op<'a>> = Vec::new();
            let mut keep_n: Vec<Op<'a>> = Vec::new();
            let flush =
                |ops: &mut Vec<Op<'a>>, keep_d: &mut Vec<Op<'a>>, keep_n: &mut Vec<Op<'a>>| {
                    ops.append(keep_d);
                    ops.append(keep_n);
                };
            for (d, n) in dels.iter().zip(&ins) {
                let (dl, nl) = (d.old_no - 1, n.new_no - 1);
                let mut hide = ok(&so, dl, d.text, &unseen_new) && ok(&sn, nl, n.text, &unseen_old);
                if hide && !so.no_image(dl) && !sn.no_image(nl) {
                    // Out to token edges, so a renamed identifier is judged by its own mapping (`utils` → `utils$1`).
                    let (dlo, dhi) = widen(d.text, span(d.text, n.text));
                    let (nlo, nhi) = widen(n.text, span(n.text, d.text));
                    // A differing span of only whitespace / grouping punctuation is layout, whichever side it is on.
                    let ws = |t: &[u8], lo: usize, hi: usize| trivial(&t[lo..hi]);
                    hide = (ws(d.text, dlo, dhi) || so.mapped_within(dl, dlo, dhi))
                        && (ws(n.text, nlo, nhi) || sn.mapped_within(nl, nlo, nhi));
                }
                if hide {
                    hidden += usize::from(!trivial(d.text));
                    flush(&mut ops, &mut keep_d, &mut keep_n);
                    ops.push(Op {
                        kind: Operation::Equal,
                        ..*n
                    });
                } else {
                    keep_d.push(*d);
                    keep_n.push(*n);
                }
            }
            flush(&mut ops, &mut keep_d, &mut keep_n);
        } else {
            // Uneven run: beyond being key-vouched, an image-bearing line only folds against some image-bearing line
            // on the other side that differs from it purely in code the key saw — the paired case's guard, so a
            // type annotation or inline comment edit riding along with an added sibling is not swallowed.
            // A differing span of only whitespace / grouping punctuation is layout, whichever side it is on.
            let ws = |t: &[u8], lo: usize, hi: usize| trivial(&t[lo..hi]);
            let code_only = |a: &Op, aside: &Side, al: usize, b: &Op, bside: &Side, bl: usize| {
                let (alo, ahi) = widen(a.text, span(a.text, b.text));
                let (blo, bhi) = widen(b.text, span(b.text, a.text));
                (ws(a.text, alo, ahi) || aside.mapped_within(al, alo, ahi))
                    && (ws(b.text, blo, bhi) || bside.mapped_within(bl, blo, bhi))
            };
            let fold_old = |d: &Op| {
                let dl = d.old_no - 1;
                ok(&so, dl, d.text, &unseen_new)
                    && (so.no_image(dl)
                        || ins.is_empty()
                        || ins.iter().any(|n| {
                            !sn.no_image(n.new_no - 1)
                                && code_only(d, &so, dl, n, &sn, n.new_no - 1)
                        }))
            };
            let fold_new = |n: &Op| {
                let nl = n.new_no - 1;
                ok(&sn, nl, n.text, &unseen_old)
                    && (sn.no_image(nl)
                        || dels.is_empty()
                        || dels.iter().any(|d| {
                            !so.no_image(d.old_no - 1)
                                && code_only(n, &sn, nl, d, &so, d.old_no - 1)
                        }))
            };
            // If the run starts with folded lines on both sides, the new side's folded lines are
            // shown as unchanged lines in place of the old side's, before the first `-` line.
            let lead = match dels.first() {
                Some(d) if fold_old(d) => ins.iter().take_while(|n| fold_new(n)).count(),
                _ => 0,
            };
            let (head, rest) = ins.split_at(lead);
            ops.extend(head.iter().map(|n| Op {
                kind: Operation::Equal,
                ..*n
            }));
            // Closing brackets are removed or added together with the lines directly above them.
            let closes = |text: &[u8]| {
                trivial(text) && bun_core::strings::index_of_any(text, b"(){}[]").is_some()
            };
            let mut after_removed = false;
            for d in &dels {
                after_removed = !fold_old(d) || (after_removed && closes(d.text));
                if after_removed {
                    ops.push(*d);
                } else {
                    hidden += usize::from(!trivial(d.text));
                }
            }
            let mut after_added = false;
            for n in rest {
                if fold_new(n) {
                    after_added = after_added && closes(n.text);
                    ops.push(Op {
                        kind: Operation::Equal,
                        came_along: after_added,
                        ..*n
                    });
                } else {
                    after_added = true;
                    ops.push(*n);
                }
            }
        }
    }
    (Projection { ops, hidden }, raw)
}
