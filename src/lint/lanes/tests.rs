use super::{Job, Left, RunsOn, Seat, lanes_for, may_free, reserved, select};

const GB: usize = 1_000_000_000;

#[test]
fn admits_lanes() {
    // 64 GB, of which 4 for the other VMs: 5 lanes of 12 GB fit.
    assert_eq!(lanes_for(64 * GB, 4 * GB, 12 * GB, 546, 8), 5);
    assert_eq!(lanes_for(64 * GB, 4 * GB, 12 * GB, 546, 4), 4);
    // One for 16 files at most.
    assert_eq!(lanes_for(64 * GB, 0, 12 * GB, 17, 8), 2);
    assert_eq!(lanes_for(64 * GB, 0, 12 * GB, 16, 8), 1);
    // Not even one fits: the first VM lints them all the same.
    assert_eq!(lanes_for(8 * GB, 4 * GB, 12 * GB, 546, 8), 1);
    // No typed files: only the first VM.
    assert_eq!(lanes_for(64 * GB, 0, 12 * GB, 0, 8), 1);
}

fn seats(lanes: &[bool]) -> Vec<Seat> {
    let seat = |&is_lane: &bool| Seat {
        is_lane,
        ..Seat::default()
    };
    lanes.iter().map(seat).collect()
}

/// Typed files are left, heavy ones aren't.
const TYPED: Left = Left {
    has_heavy: false,
    is_done_with_heavy: true,
    is_done_with_typed: false,
};

#[test]
fn frees_a_lane_but_never_the_first() {
    let all = seats(&[true, true, true]);
    let free = |at, too_much| may_free(all.iter().copied(), Some(TYPED), at, too_much);
    assert!(free(1, true));
    assert!(free(2, true));
    assert!(!free(0, true));
    assert!(!free(1, false));
}

#[test]
fn keeps_the_first_and_one_more() {
    let all = seats(&[true, true]);
    assert!(!may_free(all.iter().copied(), Some(TYPED), 1, true));
}

#[test]
fn frees_one_at_a_time() {
    let mut all = seats(&[true, true, true, true]);
    all[3].is_freed = true;
    assert!(!may_free(all.iter().copied(), Some(TYPED), 1, true));
    all[3].is_gone = true;
    assert!(may_free(all.iter().copied(), Some(TYPED), 1, true));
}

#[test]
fn counts_the_first_once_when_it_is_heavy_and_a_lane() {
    let all = seats(&[true, true, false]);
    let left = |has_heavy, is_done_with_typed| {
        Some(Left {
            has_heavy,
            is_done_with_heavy: !has_heavy,
            is_done_with_typed,
        })
    };
    assert_eq!(reserved(all.iter().copied(), left(true, false)), 2);
    assert_eq!(reserved(all.iter().copied(), left(true, true)), 1);
    assert_eq!(reserved(all.iter().copied(), left(false, true)), 0);
    assert_eq!(reserved(all.iter().copied(), None), 0);
}

#[test]
fn without_typed_files_keeps_the_first_while_it_has_heavy_files() {
    let left = |has_heavy| {
        Some(Left {
            has_heavy,
            is_done_with_heavy: true,
            is_done_with_typed: true,
        })
    };
    let three = seats(&[true, false, false]);
    assert!(may_free(three.iter().copied(), left(true), 1, true));
    let two = seats(&[true, false]);
    assert!(!may_free(two.iter().copied(), left(true), 1, true));
    assert!(may_free(two.iter().copied(), left(false), 1, true));
}

const LIGHT: Job = Job {
    is_heavy: false,
    runs_on: RunsOn::AnyVm,
};
const HEAVY: Job = Job {
    is_heavy: true,
    ..LIGHT
};
const FOR_A_LANE: Job = Job {
    runs_on: RunsOn::Lane,
    ..LIGHT
};
const LANE: Seat = Seat {
    is_freed: false,
    is_gone: false,
    is_lane: true,
};
const NO_LANE: Seat = Seat {
    is_lane: false,
    ..LANE
};

fn selected(jobs: &[Job], at: usize, seat: Seat, others_are_free: bool) -> Option<usize> {
    select(&jobs.iter().copied(), at, seat, others_are_free)
}

#[test]
fn the_first_takes_a_job_for_a_lane_while_others_are_free() {
    assert_eq!(selected(&[LIGHT, FOR_A_LANE], 0, LANE, true), Some(1));
    assert_eq!(selected(&[LIGHT, FOR_A_LANE], 0, LANE, false), Some(1));
    assert_eq!(selected(&[LIGHT], 0, LANE, true), None);
    assert_eq!(selected(&[LIGHT], 0, LANE, false), Some(0));
}

#[test]
fn heavy_jobs_go_to_the_first_before_all_others() {
    let jobs = [LIGHT, FOR_A_LANE, HEAVY];
    assert_eq!(selected(&jobs, 0, LANE, true), Some(2));
    assert_eq!(selected(&[HEAVY], 1, LANE, false), None);
    assert_eq!(selected(&[HEAVY], 1, NO_LANE, false), None);
}

#[test]
fn only_lanes_take_a_job_for_a_lane() {
    assert_eq!(
        selected(&[HEAVY, FOR_A_LANE, LIGHT], 1, LANE, true),
        Some(1)
    );
    assert_eq!(
        selected(&[HEAVY, FOR_A_LANE, LIGHT], 1, NO_LANE, true),
        Some(2)
    );
    assert_eq!(selected(&[FOR_A_LANE], 1, NO_LANE, false), None);
}

#[test]
fn a_freed_vm_takes_no_job() {
    let freed = Seat {
        is_freed: true,
        ..LANE
    };
    assert_eq!(selected(&[FOR_A_LANE, LIGHT], 1, freed, false), None);
}
