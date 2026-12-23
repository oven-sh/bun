//! Specification for the `#[mordant::..]` attributes. Only `cargo mordant prove` compiles this.

use core::ops::Range;
use mordant_ghost::*;

// The steps of path.posix in lib/path.js of Node.js 22.23 (MIT, copyright Joyent, Inc. and other Node contributors), one function per loop.

pub(super) fn code(text: Seq<u8>, at: Int) -> Int {
    if 0 <= at && at < text.len() {
        int(text[at])
    } else {
        int(256)
    }
}

pub(super) fn part(start: Int, end: Int) -> (Int, Int) {
    if start < end {
        (start, end)
    } else {
        (int(0), int(0))
    }
}

pub(super) fn cuts(path: Seq<u8>, found: &Range<usize>, wanted: (Int, Int)) -> bool {
    is_part(path, int(found.start), int(found.end), wanted)
}

pub(super) fn is_part(path: Seq<u8>, low: Int, high: Int, wanted: (Int, Int)) -> bool {
    low <= high && high <= path.len() && path.slice(low, high).same(&path.slice(wanted.0, wanted.1))
}

#[mordant::decreases(i)]
pub(super) fn folder_end(path: Seq<u8>, i: Int, matched_slash: bool) -> Int {
    if i < 1 {
        -int(1)
    } else if code(path, i) != 47 {
        folder_end(path, i - 1, false)
    } else if !matched_slash {
        i
    } else {
        folder_end(path, i - 1, true)
    }
}

pub(super) fn dirname(path: Seq<u8>) -> Seq<u8> {
    let has_root = code(path, int(0)) == 47;
    let end = folder_end(path, path.len() - 1, true);
    if end == -1 {
        if has_root { b"/".view() } else { b".".view() }
    } else if has_root && end == 1 {
        b"//".view()
    } else {
        path.take(end)
    }
}

#[mordant::decreases(i + 1)]
pub(super) fn name(path: Seq<u8>, i: Int, end: Int, matched_slash: bool) -> (Int, Int) {
    if i < 0 {
        name_from(int(0), end)
    } else if code(path, i) == 47 {
        if !matched_slash {
            name_from(i + 1, end)
        } else {
            name(path, i - 1, end, true)
        }
    } else if end == -1 {
        name(path, i - 1, i + 1, false)
    } else {
        name(path, i - 1, end, matched_slash)
    }
}

pub(super) fn name_from(start: Int, end: Int) -> (Int, Int) {
    if end == -1 {
        (int(0), int(0))
    } else {
        part(start, end)
    }
}

pub(super) fn basename(path: Seq<u8>) -> (Int, Int) {
    name(path, path.len() - 1, -int(1), true)
}

#[mordant::decreases(i + 1)]
pub(super) fn stem(
    path: Seq<u8>,
    suffix: Seq<u8>,
    i: Int,
    end: Int,
    ext_index: Int,
    first_non_slash_end: Int,
    matched_slash: bool,
) -> (Int, Int) {
    if i < 0 {
        stem_from(path, int(0), end, first_non_slash_end)
    } else if code(path, i) == 47 {
        if !matched_slash {
            stem_from(path, i + 1, end, first_non_slash_end)
        } else {
            stem(
                path,
                suffix,
                i - 1,
                end,
                ext_index,
                first_non_slash_end,
                true,
            )
        }
    } else {
        let first = if first_non_slash_end == -1 {
            i + 1
        } else {
            first_non_slash_end
        };
        let matched = matched_slash && first_non_slash_end != -1;
        if ext_index < 0 {
            stem(path, suffix, i - 1, end, ext_index, first, matched)
        } else if code(path, i) != code(suffix, ext_index) {
            stem(path, suffix, i - 1, first, -int(1), first, matched)
        } else {
            stem(
                path,
                suffix,
                i - 1,
                if ext_index == 0 { i } else { end },
                ext_index - 1,
                first,
                matched,
            )
        }
    }
}

pub(super) fn stem_from(path: Seq<u8>, start: Int, end: Int, first: Int) -> (Int, Int) {
    part(
        start,
        if start == end {
            first
        } else if end == -1 {
            path.len()
        } else {
            end
        },
    )
}

pub(super) fn basename_without(path: Seq<u8>, suffix: Seq<u8>) -> (Int, Int) {
    if suffix.len() == 0 || path.len() < suffix.len() {
        basename(path)
    } else if suffix.same(&path) {
        (int(0), int(0))
    } else {
        stem(
            path,
            suffix,
            path.len() - 1,
            -int(1),
            suffix.len() - 1,
            -int(1),
            true,
        )
    }
}

#[mordant::decreases(i + 1)]
pub(super) fn look(
    path: Seq<u8>,
    start: Int,
    i: Int,
    start_dot: Int,
    end: Int,
    pre_dot_state: Int,
    matched_slash: bool,
) -> (Int, Int, Int, Int) {
    if i < start || i < 0 {
        (start_dot, int(0), end, pre_dot_state)
    } else if code(path, i) == 47 {
        if !matched_slash {
            (start_dot, i + 1, end, pre_dot_state)
        } else {
            look(path, start, i - 1, start_dot, end, pre_dot_state, true)
        }
    } else {
        let last = if end == -1 { i + 1 } else { end };
        let matched = matched_slash && end != -1;
        if code(path, i) == 46 {
            if start_dot == -1 {
                look(path, start, i - 1, i, last, pre_dot_state, matched)
            } else {
                look(path, start, i - 1, start_dot, last, int(1), matched)
            }
        } else {
            look(
                path,
                start,
                i - 1,
                start_dot,
                last,
                if start_dot != -1 {
                    -int(1)
                } else {
                    pre_dot_state
                },
                matched,
            )
        }
    }
}

pub(super) fn has_no_extension(found: (Int, Int, Int, Int)) -> bool {
    found.0 == -1
        || found.2 == -1
        || found.3 == 0
        || found.3 == 1 && found.0 == found.2 - 1 && found.0 == found.1 + 1
}

pub(super) fn extname(path: Seq<u8>) -> (Int, Int) {
    let found = look(path, int(0), path.len() - 1, -int(1), -int(1), int(0), true);
    if has_no_extension(found) {
        (int(0), int(0))
    } else {
        part(found.0, found.2)
    }
}

pub(super) fn parse(path: Seq<u8>) -> ((Int, Int), (Int, Int), (Int, Int), (Int, Int), (Int, Int)) {
    let first = if code(path, int(0)) == 47 {
        int(1)
    } else {
        int(0)
    };
    let found = look(path, first, path.len() - 1, -int(1), -int(1), int(0), true);
    let start = if found.1 == 0 { first } else { found.1 };
    let dir = if found.1 == 0 {
        part(int(0), first)
    } else {
        part(int(0), found.1 - 1)
    };
    let base = name_from(start, found.2);
    if has_no_extension(found) {
        (part(int(0), first), dir, base, (int(0), int(0)), base)
    } else {
        (
            part(int(0), first),
            dir,
            base,
            part(found.0, found.2),
            part(start, found.0),
        )
    }
}

// What the code computes instead, and the lemmas that connect the two.

#[mordant::decreases(end)]
pub(super) fn trimmed(path: Seq<u8>, end: Int, least: Int) -> Int {
    if end <= least || end <= 0 || code(path, end - 1) != 47 {
        end
    } else {
        trimmed(path, end - 1, least)
    }
}

#[mordant::decreases(end)]
pub(super) fn start(path: Seq<u8>, end: Int) -> Int {
    if end <= 0 || code(path, end - 1) == 47 {
        end
    } else {
        start(path, end - 1)
    }
}

#[mordant::decreases(end)]
pub(super) fn mark(path: Seq<u8>, end: Int) -> Int {
    if end <= 0 || code(path, end - 1) == 47 || code(path, end - 1) == 46 {
        end
    } else {
        mark(path, end - 1)
    }
}

pub(super) fn is_before(found: Option<usize>, after: Int) -> bool {
    match found {
        None => after == 0,
        Some(at) => int(at) + 1 == after,
    }
}

#[mordant::requires(0 <= end)]
#[mordant::ensures(0 <= start(path, end) && start(path, end) <= end && (start(path, end) == 0 || code(path, start(path, end) - 1) == 47) && (end == 0 || code(path, int(0)) != 47 || 0 < start(path, end)))]
#[mordant::decreases(end)]
pub(super) fn under(path: Seq<u8>, end: Int) {
    if end > 0 {
        under(path, end - 1);
    }
}

#[mordant::requires(0 <= end && 0 <= least)]
#[mordant::ensures(0 <= trimmed(path, end, least) && trimmed(path, end, least) <= end && (end < least || least <= trimmed(path, end, least)) && (trimmed(path, end, least) <= least || code(path, trimmed(path, end, least) - 1) != 47))]
#[mordant::decreases(end)]
pub(super) fn trims(path: Seq<u8>, end: Int, least: Int) {
    if end > least {
        trims(path, end - 1, least);
    }
}

pub(super) fn above(path: Seq<u8>, end: Int) -> Int {
    if start(path, end) < 2 {
        -int(1)
    } else {
        start(path, end) - 1
    }
}

#[mordant::requires(0 <= end)]
#[mordant::ensures(folder_end(path, end - 1, false) == above(path, end))]
#[mordant::decreases(end)]
pub(super) fn folder_on(path: Seq<u8>, end: Int) {
    if end > 1 {
        folder_on(path, end - 1);
    } else {
        assert!(start(path, int(0)) == 0);
    }
}

#[mordant::requires(0 <= end)]
#[mordant::ensures(folder_end(path, end - 1, true) == above(path, trimmed(path, end, int(1))))]
#[mordant::decreases(end)]
pub(super) fn folder(path: Seq<u8>, end: Int) {
    folder_on(path, end);
    if end > 1 {
        folder_on(path, end - 1);
        folder(path, end - 1);
    }
}

#[mordant::requires(0 <= left && 0 <= end)]
#[mordant::ensures(name(path, left - 1, end, false).same(&part(start(path, left), end)))]
#[mordant::decreases(left)]
pub(super) fn name_on(path: Seq<u8>, left: Int, end: Int) {
    if left > 0 {
        name_on(path, left - 1, end);
    }
}

#[mordant::requires(0 <= left)]
#[mordant::ensures(name(path, left - 1, -int(1), true).same(&part(start(path, trimmed(path, left, int(0))), trimmed(path, left, int(0)))))]
#[mordant::decreases(left)]
pub(super) fn names(path: Seq<u8>, left: Int) {
    if left > 0 {
        name_on(path, left - 1, left);
        names(path, left - 1);
    }
}

pub(super) fn dotted(
    path: Seq<u8>,
    floor: Int,
    left: Int,
    dot: Int,
    end: Int,
    state: Int,
) -> (Int, Int, Int, Int) {
    let begin = start(path, left);
    let lowest = if begin < floor { floor } else { begin };
    (
        dot,
        if begin <= floor { int(0) } else { begin },
        end,
        if left <= lowest {
            state
        } else if code(path, lowest) == 46 {
            int(1)
        } else {
            -int(1)
        },
    )
}

pub(super) fn marked(path: Seq<u8>, floor: Int, left: Int, end: Int) -> (Int, Int, Int, Int) {
    let after = mark(path, left);
    if after <= floor {
        (-int(1), int(0), end, int(0))
    } else if code(path, after - 1) == 47 {
        (-int(1), after, end, int(0))
    } else {
        dotted(path, floor, after - 1, after - 1, end, int(0))
    }
}

#[mordant::requires(0 <= left)]
#[mordant::ensures(0 <= mark(path, left) && mark(path, left) <= left && (if mark(path, left) == 0 { start(path, left) == 0 } else if code(path, mark(path, left) - 1) == 47 { start(path, left) == mark(path, left) } else { code(path, mark(path, left) - 1) == 46 && start(path, left) == start(path, mark(path, left) - 1) && start(path, left) < mark(path, left) }))]
#[mordant::decreases(left)]
pub(super) fn marks(path: Seq<u8>, left: Int) {
    if left > 0 {
        under(path, left - 1);
        marks(path, left - 1);
    }
}

#[mordant::requires(0 <= floor && 0 <= left && 0 <= dot && 0 <= end)]
#[mordant::ensures(look(path, floor, left - 1, dot, end, state, false).same(&dotted(path, floor, left, dot, end, state)))]
#[mordant::decreases(left)]
pub(super) fn look_on(path: Seq<u8>, floor: Int, left: Int, dot: Int, end: Int, state: Int) {
    if left > 0 {
        under(path, left - 1);
        look_on(
            path,
            floor,
            left - 1,
            dot,
            end,
            if code(path, left - 1) == 46 {
                int(1)
            } else {
                -int(1)
            },
        );
    }
}

#[mordant::requires(0 <= floor && 0 <= left && 0 <= end)]
#[mordant::ensures(look(path, floor, left - 1, -int(1), end, int(0), false).same(&marked(path, floor, left, end)))]
#[mordant::decreases(left)]
pub(super) fn look_in(path: Seq<u8>, floor: Int, left: Int, end: Int) {
    if left > 0 {
        marks(path, left - 1);
        look_on(path, floor, left - 1, left - 1, end, int(0));
        look_in(path, floor, left - 1, end);
    }
}

#[mordant::requires(0 <= floor && 0 <= left)]
#[mordant::ensures(look(path, floor, left - 1, -int(1), -int(1), int(0), true).same(&(if trimmed(path, left, floor) <= floor { (-int(1), int(0), -int(1), int(0)) } else { marked(path, floor, trimmed(path, left, floor), trimmed(path, left, floor)) })))]
#[mordant::decreases(left)]
pub(super) fn looks(path: Seq<u8>, floor: Int, left: Int) {
    if left > floor {
        look_in(path, floor, left, left);
        looks(path, floor, left - 1);
    }
}

#[mordant::decreases(count)]
pub(super) fn unmatched(path: Seq<u8>, suffix: Seq<u8>, left: Int, count: Int, floor: Int) -> Int {
    if count <= 0 || left <= floor || code(path, left - 1) != code(suffix, count - 1) {
        left
    } else {
        unmatched(path, suffix, left - 1, count - 1, floor)
    }
}

#[mordant::requires(0 <= left && 0 <= first)]
#[mordant::ensures(stem(path, suffix, left - 1, end, -int(1), first, false).same(&stem_from(path, start(path, left), end, first)))]
#[mordant::decreases(left)]
pub(super) fn stem_on(path: Seq<u8>, suffix: Seq<u8>, left: Int, end: Int, first: Int) {
    if left > 0 {
        stem_on(path, suffix, left - 1, end, first);
    }
}

pub(super) fn matched(
    path: Seq<u8>,
    suffix: Seq<u8>,
    left: Int,
    count: Int,
    first: Int,
) -> (Int, Int) {
    let begin = start(path, left);
    let place = unmatched(path, suffix, left, count, begin);
    if place == left - count {
        stem_from(path, begin, place, first)
    } else if place == begin {
        part(begin, path.len())
    } else {
        stem_from(path, begin, first, first)
    }
}

#[mordant::requires(0 <= floor && floor <= left && left <= path.len() && 0 <= count && count <= suffix.len())]
#[mordant::ensures(floor <= unmatched(path, suffix, left, count, floor) && unmatched(path, suffix, left, count, floor) <= left && left - count <= unmatched(path, suffix, left, count, floor) && (left - count < floor || (unmatched(path, suffix, left, count, floor) == left - count) == path.slice(left - count, left).same(&suffix.slice(int(0), count))) && (count < left - floor || (unmatched(path, suffix, left, count, floor) == floor) == path.slice(floor, left).same(&suffix.slice(count - (left - floor), count))))]
#[mordant::decreases(count)]
pub(super) fn within(path: Seq<u8>, suffix: Seq<u8>, left: Int, count: Int, floor: Int) {
    if count > 0 && left > floor {
        within(path, suffix, left - 1, count - 1, floor);
    }
}

#[mordant::requires(0 <= left && left <= first && first <= path.len() && 0 < count && count <= suffix.len())]
#[mordant::ensures(stem(path, suffix, left - 1, -int(1), count - 1, first, false).same(&matched(path, suffix, left, count, first)))]
#[mordant::decreases(left)]
pub(super) fn stem_in(path: Seq<u8>, suffix: Seq<u8>, left: Int, count: Int, first: Int) {
    if left > 0 {
        under(path, left - 1);
        stem_on(path, suffix, left - 1, first, first);
        stem_on(path, suffix, left - 1, left - 1, first);
        within(path, suffix, left - 1, count - 1, start(path, left - 1));
        if count > 1 {
            stem_in(path, suffix, left - 1, count - 1, first);
        }
    }
}

#[mordant::requires(0 <= left && left <= path.len() && 0 < suffix.len())]
#[mordant::ensures(stem(path, suffix, left - 1, -int(1), suffix.len() - 1, -int(1), true).same(&(if trimmed(path, left, int(0)) == 0 { part(int(0), path.len()) } else { matched(path, suffix, trimmed(path, left, int(0)), suffix.len(), trimmed(path, left, int(0))) })))]
#[mordant::decreases(left)]
pub(super) fn stems(path: Seq<u8>, suffix: Seq<u8>, left: Int) {
    if left > 0 {
        stem_in(path, suffix, left, suffix.len(), left);
        stems(path, suffix, left - 1);
    }
}
