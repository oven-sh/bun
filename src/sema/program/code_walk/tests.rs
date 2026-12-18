#![cfg(not(miri))]

use super::*;
use crate::program::code_test_host::{
    EMBEDDED_FILE_LOADER, HostEvent, StatementsHost, TEXT_LOADER, TestBuild, with_compile_context,
};
use crate::resolve::{CaseSensitivity, CodeHost, CodeResolution, HostResolution, SiteResolution};

const GRAPH: &[(&str, &str)] = &[
    (
        "/main.ts",
        "import \"./chain-a\"\nimport \"./left\"\nimport \"./right\"\nimport \"./cycle-a\"",
    ),
    ("/chain-a.ts", "import \"./chain-b\""),
    ("/chain-b.ts", ""),
    ("/left.ts", "import \"./shared\""),
    ("/right.ts", "import \"./shared\""),
    ("/shared.ts", ""),
    ("/cycle-a.ts", "import \"./cycle-b\""),
    ("/cycle-b.ts", "import \"./cycle-a\""),
];

#[derive(PartialEq, Eq, Debug)]
struct WalkedEntry {
    path: String,
    loader: HostLoader,
    role: FileRole,
    host_module: Option<HostModuleId>,
    package_depth: u32,
    targets: Vec<u32>,
}

#[derive(PartialEq, Eq, Debug)]
struct Walked {
    entries: Vec<WalkedEntry>,
    entry_points: Vec<u32>,
}

impl Walked {
    fn paths(&self) -> Vec<&str> {
        self.entries
            .iter()
            .map(|entry| entry.path.as_str())
            .collect()
    }

    fn entry(&self, path: &str) -> &WalkedEntry {
        let mut entries = self.entries.iter().filter(|entry| entry.path == path);
        let entry = entries.next().expect("the path has an entry");
        assert!(entries.next().is_none(), "{path} has two entries");
        entry
    }
}

fn host_of(files: &'static [(&'static str, &'static str)]) -> StatementsHost {
    StatementsHost {
        files,
        ..StatementsHost::default()
    }
}

fn with_code_files<R>(
    host: &StatementsHost,
    entry_points: &[&str],
    test: impl FnOnce(&CodeFiles<'_, '_>) -> R,
) -> R {
    let build = TestBuild::new(host, entry_points);
    let read_now = |paths: Vec<Vec<u8>>| {
        for path in paths {
            host.read_in_background(&path);
        }
    };
    with_compile_context(&build, |context| {
        test(&context.load_code_files(&read_now, &Default::default(), &mut || {}))
    })
}

fn walk(host: &StatementsHost, entry_points: &[&str]) -> Walked {
    with_code_files(host, entry_points, |files| Walked {
        entries: (files.entries.iter())
            .map(|entry| WalkedEntry {
                path: entry.key.path.as_bstr().to_string(),
                loader: entry.key.loader,
                role: entry.role,
                host_module: entry.host_module,
                package_depth: entry.package_depth,
                targets: entry.targets.clone(),
            })
            .collect(),
        entry_points: files.entry_points.clone(),
    })
}

fn find_entry<'f, 's, 'r>(files: &'f CodeFiles<'s, 'r>, path: &str) -> &'f CodeEntry<'s, 'r> {
    let mut entries = files.entries.iter();
    let entry = entries.find(|entry| entry.key.path == path.as_bytes());
    entry.expect("the path has an entry")
}

fn read(path: &str) -> HostEvent {
    HostEvent::ReadCode(path.into())
}

fn parsed(path: &str) -> HostEvent {
    HostEvent::ParsedCode(path.into())
}

fn position(events: &[HostEvent], event: &HostEvent) -> usize {
    let found = events.iter().position(|it| it == event);
    found.unwrap_or_else(|| panic!("{event:?} is not among {events:?}"))
}

fn count(events: &[HostEvent], event: &HostEvent) -> usize {
    events.iter().filter(|&it| it == event).count()
}

#[test]
fn imported_file_comes_before_importer() {
    let host = host_of(&[
        ("/main.ts", "import \"./a\""),
        ("/a.ts", "import \"./b\""),
        ("/b.ts", ""),
    ]);
    let walked = walk(&host, &["/main.ts"]);
    assert_eq!(walked.paths(), ["/b.ts", "/a.ts", "/main.ts"]);
    let targets: Vec<&[u32]> = (walked.entries.iter())
        .map(|entry| entry.targets.as_slice())
        .collect();
    assert_eq!(targets, [&[][..], &[0], &[1]]);
    assert_eq!(walked.entry_points, [2]);
}

#[test]
fn file_imported_twice_has_one_entry() {
    let host = host_of(&[
        (
            "/main.ts",
            "import \"./left\"\nimport \"./right\"\nimport \"./left\"",
        ),
        ("/left.ts", "import \"./shared\""),
        ("/right.ts", "import \"./shared\""),
        ("/shared.ts", ""),
    ]);
    let walked = walk(&host, &["/main.ts"]);
    assert_eq!(
        walked.paths(),
        ["/shared.ts", "/left.ts", "/right.ts", "/main.ts"]
    );
    assert_eq!(walked.entry("/main.ts").targets, [1, 2, 1]);
    assert_eq!(walked.entry("/right.ts").targets, [0]);
    assert_eq!(count(&host.events(), &read("/shared.ts")), 1);
}

#[test]
fn first_visit_orders_cycle() {
    let host = host_of(&[
        ("/main.ts", "import \"./a\""),
        ("/a.ts", "import \"./b\""),
        ("/b.ts", "import \"./a\"\nimport \"./main\""),
    ]);
    let walked = walk(&host, &["/main.ts"]);
    assert_eq!(walked.paths(), ["/b.ts", "/a.ts", "/main.ts"]);
    assert_eq!(walked.entry("/b.ts").targets, [1, 2]);
}

#[test]
fn entry_points_are_walked_in_order() {
    let files: &[(&str, &str)] = &[
        ("/first.ts", ""),
        ("/second.ts", "import \"./first\"\nimport \"./third\""),
        ("/third.ts", ""),
    ];
    let walked = walk(&host_of(files), &["/first.ts", "/second.ts", "/third.ts"]);
    assert_eq!(walked.paths(), ["/first.ts", "/third.ts", "/second.ts"]);
    assert_eq!(walked.entry_points, [0, 2, 1]);

    let walked = walk(&host_of(files), &["/third.ts", "/second.ts"]);
    assert_eq!(walked.paths(), ["/third.ts", "/first.ts", "/second.ts"]);
    assert_eq!(walked.entry_points, [0, 2]);
}

#[test]
fn order_does_not_depend_on_threads() {
    let expected = walk(&host_of(GRAPH), &["/main.ts"]);
    let paths = [
        "/chain-b.ts",
        "/chain-a.ts",
        "/shared.ts",
        "/left.ts",
        "/right.ts",
        "/cycle-b.ts",
        "/cycle-a.ts",
        "/main.ts",
    ];
    assert_eq!(expected.paths(), paths);
    let with_threads = StatementsHost {
        threads: 8,
        ..host_of(GRAPH)
    };
    let hosts = [
        with_threads,
        host_of(GRAPH).with_process_io_pool(1),
        host_of(GRAPH).with_process_io_pool(4),
    ];
    for host in &hosts {
        assert_eq!(
            walk(host, &["/main.ts"]),
            expected,
            "{} threads",
            host.threads
        );
    }
}

#[test]
fn loader_is_part_of_identity() {
    let host = StatementsHost {
        loaders: &[("/data.ts", Some("text"), TEXT_LOADER)],
        ..host_of(&[
            (
                "/main.ts",
                "import \"./data.ts\"\n\
                 import \"./data.ts\" with { type: \"text\" }\n\
                 import \"./again\"",
            ),
            ("/again.ts", "import \"./data.ts\" with { type: \"text\" }"),
            ("/data.ts", "import \"./only-code\""),
            ("/only-code.ts", ""),
        ])
    };
    let walked = walk(&host, &["/main.ts"]);
    let paths = [
        "/only-code.ts",
        "/data.ts",
        "/data.ts",
        "/again.ts",
        "/main.ts",
    ];
    assert_eq!(walked.paths(), paths);
    let (as_code, as_text) = (&walked.entries[1], &walked.entries[2]);
    assert_eq!(
        (as_code.loader, as_code.role),
        (HostLoader::default(), FileRole::Checked)
    );
    assert_eq!(as_code.targets, [0]);
    assert_eq!(
        (as_text.loader, as_text.role),
        (TEXT_LOADER, FileRole::Inferred)
    );
    assert!(as_text.targets.is_empty());
    assert_eq!(walked.entry("/again.ts").targets, [2]);
    assert_eq!(walked.entry("/main.ts").targets, [1, 2, 3]);
    assert_eq!(count(&host.events(), &read("/data.ts")), 2);
}

#[test]
fn path_of_embedded_file_is_not_resolved_by_the_build() {
    const FILES: &[(&str, &str)] = &[
        (
            "/main.ts",
            "import direct from \"./name.txt\" with { type: \"given\" }\n\
             import { again, kept } from \"./between\"\n\
             import * as all from \"./name.txt\" with { type: \"given\" }\n\
             import(direct)\nrequire(again)\nimport(kept)\nrequire(all.default)",
        ),
        (
            "/between.ts",
            "import given from \"./name.txt\" with { type: \"given\" }\n\
             export { default as again } from \"./name.txt\" with { type: \"given\" }\n\
             export const kept = given",
        ),
        ("/name.txt", "./named"),
        ("/named.ts", ""),
    ];
    let loads_named = |loader: HostLoader| {
        let loaders: &'static [_] = match loader {
            TEXT_LOADER => &[("/name.txt", Some("given"), TEXT_LOADER)],
            _ => &[("/name.txt", Some("given"), EMBEDDED_FILE_LOADER)],
        };
        let host = StatementsHost {
            loaders,
            ..host_of(FILES)
        };
        walk(&host, &["/main.ts"]).paths().contains(&"/named.ts")
    };
    assert!(loads_named(TEXT_LOADER));
    assert!(!loads_named(EMBEDDED_FILE_LOADER));
}

#[test]
fn host_looks_once_at_a_file_that_is_folded_again() {
    const FILES: &[(&str, &str)] = &[
        (
            "/main.ts",
            "import given from \"./name.txt\" with { type: \"given\" }\nimport \"./alone\"\nimport(given)",
        ),
        ("/name.txt", "./named"),
        ("/alone.ts", ""),
        ("/named.ts", ""),
        ("/implied.ts", ""),
    ];
    let host = StatementsHost {
        loaders: &[("/name.txt", Some("given"), TEXT_LOADER)],
        implied: vec![(
            "/main.ts",
            vec![HostResolution::Path(b"/implied.ts".into())],
        )],
        ..host_of(FILES)
    };
    let walked = walk(&host, &["/main.ts"]);
    assert!(walked.paths().contains(&"/named.ts"));
    assert!(walked.paths().contains(&"/implied.ts"));
    let events = host.events();
    for (path, _) in FILES {
        let finished = HostEvent::FinishedFile((*path).into());
        assert_eq!(count(&events, &finished), 1, "{path}");
    }
}

#[test]
fn import_is_followed_when_the_host_asks_for_it() {
    const FILES: &[(&str, &str)] = &[
        (
            "/main.ts",
            "import \"./first\"\nimport \"./never\"\nimport \"./late\"",
        ),
        ("/first.ts", "import \"./second\"\nimport \"./never\""),
        ("/second.ts", ""),
        ("/late.ts", ""),
        ("/never.ts", ""),
        ("/implied.ts", ""),
        ("/declared.d.ts", ""),
    ];
    let host = StatementsHost {
        implied: vec![(
            "/main.ts",
            vec![
                HostResolution::Path(b"/implied.ts".into()),
                HostResolution::Path(b"/declared.d.ts".into()),
            ],
        )],
        followed_on_request: Some(&[
            ("/main.ts", "/main.ts", "/first.ts"),
            ("/first.ts", "/first.ts", "/second.ts"),
            ("/second.ts", "/main.ts", "/late.ts"),
        ]),
        ..host_of(FILES)
    };
    let walked = walk(&host, &["/main.ts"]);
    assert_eq!(
        walked.paths(),
        [
            "/second.ts",
            "/first.ts",
            "/late.ts",
            "/declared.d.ts",
            "/main.ts"
        ]
    );
    assert_eq!(walked.entry("/main.ts").targets, [1, 2, 3]);
    assert_eq!(walked.entry("/first.ts").targets, [0]);
    let events = host.events();
    for path in ["/never.ts", "/implied.ts"] {
        assert_eq!(count(&events, &read(path)), 0, "{path}");
    }
    with_code_files(&host, &["/main.ts"], |files| {
        let code = find_entry(files, "/main.ts").code.lock();
        let code = code.as_ref().expect("the file has code");
        let erased = SiteResolution::Constant(CodeResolution::Erased);
        let is_erased: Vec<bool> = code.resolutions.iter().map(|&it| it == erased).collect();
        assert_eq!(is_erased, [false, true, false]);
        assert_eq!(code.implied.len(), 1);
    });
}

#[test]
fn import_in_folded_code_is_not_loaded() {
    let host = host_of(&[
        (
            "/main.ts",
            "if (false) import(\"./dead\")\nif (false) require(\"./dead-too\")\nimport(\"./live\")",
        ),
        ("/dead.ts", ""),
        ("/dead-too.ts", ""),
        ("/live.ts", ""),
    ]);
    assert_eq!(walk(&host, &["/main.ts"]).paths(), ["/live.ts", "/main.ts"]);
    let events = host.events();
    assert_eq!(count(&events, &read("/live.ts")), 1);
    assert_eq!(count(&events, &read("/dead.ts")), 0);
    assert_eq!(count(&events, &read("/dead-too.ts")), 0);
}

#[test]
fn deferred_read_is_finished_after_every_other_file() {
    let files: &[(&str, &str)] = &[
        ("/main.ts", "import \"./late\"\nimport \"./a\""),
        ("/late.ts", "import \"./after\""),
        ("/a.ts", "import \"./b\""),
        ("/b.ts", ""),
        ("/after.ts", ""),
    ];
    for threads in [1, 8] {
        let host = StatementsHost {
            deferred: &[("/late.ts", ScriptKind::Ts)],
            threads,
            ..host_of(files)
        };
        let walked = walk(&host, &["/main.ts"]);
        let paths = ["/after.ts", "/late.ts", "/b.ts", "/a.ts", "/main.ts"];
        assert_eq!(walked.paths(), paths, "{threads} threads");
        let events = host.events();
        assert_eq!(count(&events, &HostEvent::FinishedDeferredReads), 1);
        let finished = position(&events, &HostEvent::FinishedDeferredReads);
        for path in ["/main.ts", "/a.ts", "/b.ts"] {
            assert!(
                position(&events, &parsed(path)) < finished,
                "{path}, {threads} threads"
            );
        }
        for path in ["/late.ts", "/after.ts"] {
            assert!(
                finished < position(&events, &parsed(path)),
                "{path}, {threads} threads"
            );
        }
    }
}

#[test]
fn no_file_waits_behind_a_read_by_plugin() {
    let files: &[(&str, &str)] = &[
        (
            "/main.ts",
            "import \"./slow\"\nimport \"./slower\"\nimport \"./slowest\"\nimport \"./a\"",
        ),
        ("/slow.ts", ""),
        ("/slower.ts", ""),
        ("/slowest.ts", "import \"./after\""),
        ("/a.ts", "import \"./b\""),
        ("/b.ts", ""),
        ("/after.ts", ""),
    ];
    let read_by_plugin: &[(&str, &str)] = &[
        ("/slow.ts", "/b.ts"),
        ("/slower.ts", "/b.ts"),
        ("/slowest.ts", "/b.ts"),
    ];
    let hosts = [
        StatementsHost {
            read_by_plugin,
            threads: 4,
            ..host_of(files)
        },
        StatementsHost {
            read_by_plugin,
            ..host_of(files)
        }
        .with_process_io_pool(4),
    ];
    for host in hosts {
        let walked = walk(&host, &["/main.ts"]);
        assert!(!host.has_waited_in_vain.load(Ordering::Relaxed));
        let paths = [
            "/slow.ts",
            "/slower.ts",
            "/after.ts",
            "/slowest.ts",
            "/b.ts",
            "/a.ts",
            "/main.ts",
        ];
        assert_eq!(walked.paths(), paths);
        let events = host.events();
        for path in paths {
            assert_eq!(count(&events, &read(path)), 1, "{path}");
            assert_eq!(count(&events, &parsed(path)), 1, "{path}");
        }
    }
}

#[test]
fn early_loaders_go_on_while_each_waiting_file_has_a_sleeper() {
    let mut state = WalkState {
        in_progress: 1,
        ..Default::default()
    };
    assert!(state.has_idle_threads());
    state.to_read.push_back(0);
    assert!(!state.has_idle_threads());
    state.asleep = 1;
    assert!(state.has_idle_threads());
    state.own_to_read.push_back(1);
    assert!(!state.has_idle_threads());
    state.asleep = 2;
    assert!(state.has_idle_threads());
    state.ready.push_back((2, Cow::Borrowed(&b""[..])));
    assert!(!state.has_idle_threads());
    state.asleep = 3;
    state.in_progress = 0;
    assert!(!state.has_idle_threads());
}

#[test]
fn each_unit_of_work_wakes_a_sleeper_that_takes_it() {
    const SLEEPERS: usize = 4;
    #[derive(Default)]
    struct Counts {
        asleep: usize,
        units: usize,
        taken: usize,
    }
    let counts = Guarded::new(Counts::default());
    let sleepers = Condvar::new();
    let is_reached_in_time = |is_reached: &dyn Fn(&Counts) -> bool| {
        let began = Instant::now();
        while !is_reached(&counts.lock()) {
            if began.elapsed() > Duration::from_secs(30) {
                return false;
            }
            std::thread::yield_now();
        }
        true
    };
    let give = |units: usize| {
        counts.lock().units += units;
        notify_for_work(&sleepers, units, SLEEPERS);
    };
    let mut two_were_taken = false;
    std::thread::scope(|scope| {
        for _ in 0..SLEEPERS {
            scope.spawn(|| {
                let mut counts = counts.lock();
                counts.asleep += 1;
                while counts.units == 0 {
                    sleepers.wait_guarded(&mut counts);
                }
                counts.units -= 1;
                counts.taken += 1;
            });
        }
        if is_reached_in_time(&|counts| counts.asleep == SLEEPERS) {
            give(0);
            give(2);
            two_were_taken = is_reached_in_time(&|counts| counts.taken == 2);
        }
        give(SLEEPERS);
    });
    assert!(two_were_taken);
    assert_eq!(counts.lock().taken, SLEEPERS);
}

#[test]
fn time_without_files_for_plugins_lies_between_an_answer_and_the_next_file() {
    let at = Duration::from_millis;
    let mut times = PluginReadTimes::default();
    times.note_queued(at(10));
    times.note_queued(at(20));
    times.note_answered(at(15), at(30));
    times.note_answered(at(30), at(50));
    times.note_queued(at(90));
    times.note_answered(at(95), at(100));
    assert_eq!(times.queued, Some((at(10), at(90))));
    assert_eq!(times.last_answer, at(100));
    assert_eq!(times.without_files, at(40));
    assert_eq!(times.waited, at(40));
}

#[test]
fn every_file_of_a_wide_graph_is_loaded_on_many_threads() {
    const FILES: usize = 200;
    let text_of = |index: usize| {
        let next = index + 1..FILES.min(index + 4);
        let imports: Vec<String> = next.map(|it| format!("import \"./file-{it}\"")).collect();
        imports.join("\n")
    };
    let files: Vec<(&'static str, &'static str)> = (0..FILES)
        .map(|index| {
            let path: &'static str = format!("/file-{index}.ts").leak();
            let text: &'static str = text_of(index).leak();
            (path, text)
        })
        .collect();
    let files: &'static [(&'static str, &'static str)] = files.leak();
    for threads in [1, 2, 16, 64] {
        let (sender, receiver) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let host = StatementsHost {
                threads,
                ..host_of(files)
            };
            let walked = walk(&host, &["/file-0.ts"]);
            let _ = sender.send(walked.entries.len());
        });
        let loaded = receiver.recv_timeout(Duration::from_secs(30));
        assert_eq!(loaded, Ok(FILES), "{threads} threads");
    }
}

#[test]
fn file_with_many_imports_is_walked_alike_on_any_number_of_threads() {
    const IMPORTS: usize = 300;
    let imports = (0..IMPORTS).map(|it| format!("import \"./file-{it}\""));
    let imports: Vec<String> = imports.collect();
    let main: &'static str = imports.join("\n").leak();
    let mut files: Vec<(&'static str, &'static str)> = vec![("/main.ts", main)];
    files.extend((0..IMPORTS).map(|index| {
        let path: &'static str = format!("/file-{index}.ts").leak();
        (path, "")
    }));
    let files: &'static [(&'static str, &'static str)] = files.leak();
    let walk_on = |threads: usize| {
        let (sender, receiver) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let host = StatementsHost {
                threads,
                ..host_of(files)
            };
            let _ = sender.send(walk(&host, &["/main.ts"]));
        });
        receiver.recv_timeout(Duration::from_secs(30))
    };
    let alone = walk_on(1);
    let count = alone.as_ref().map(|walked| walked.entries.len());
    assert_eq!(count.ok(), Some(IMPORTS + 1));
    for threads in [2, 16, 64] {
        assert_eq!(walk_on(threads), alone, "{threads} threads");
    }
}

const WITH_ASSETS: &[(&str, &str)] = &[
    (
        "/main.ts",
        "import \"./first.bin\"\nimport \"./slow\"\nimport \"./a\"\nimport \"./second.bin\"",
    ),
    ("/first.bin", "import \"./never\""),
    ("/second.bin", "import \"./never\""),
    ("/slow.ts", "import \"./after\""),
    ("/a.ts", "import \"./b\""),
    ("/b.ts", ""),
    ("/after.ts", ""),
    ("/never.ts", ""),
];
const ASSETS_READ_BY_PLUGIN: &[(&str, &str)] = &[
    ("/first.bin", "/b.ts"),
    ("/second.bin", "/b.ts"),
    ("/slow.ts", "/b.ts"),
];
const ASSETS: &[&str] = &["/first.bin", "/second.bin"];

fn started_background_reads() -> HostEvent {
    HostEvent::StartedBackgroundReads(ASSETS.iter().map(|&path| path.into()).collect())
}

fn hosts_with_assets(change: impl Fn(StatementsHost) -> StatementsHost) -> [StatementsHost; 2] {
    let host = || {
        change(StatementsHost {
            read_by_plugin: ASSETS_READ_BY_PLUGIN,
            background_readable: ASSETS,
            ..host_of(WITH_ASSETS)
        })
    };
    let on_four_threads = StatementsHost {
        threads: 4,
        ..host()
    };
    [on_four_threads, host().with_process_io_pool(4)]
}

#[test]
fn assets_are_read_in_background_after_all_other_files() {
    for host in hosts_with_assets(|host| host) {
        let walked = walk(&host, &["/main.ts"]);
        assert!(!host.has_waited_in_vain.load(Ordering::Relaxed));
        let paths = [
            "/first.bin",
            "/after.ts",
            "/slow.ts",
            "/b.ts",
            "/a.ts",
            "/second.bin",
            "/main.ts",
        ];
        assert_eq!(walked.paths(), paths);
        let events = host.events();
        let started = position(&events, &started_background_reads());
        assert_eq!(count(&events, &started_background_reads()), 1);
        for path in ["/main.ts", "/slow.ts", "/after.ts", "/a.ts", "/b.ts"] {
            assert_eq!(count(&events, &read(path)), 1, "{path}");
            assert!(position(&events, &parsed(path)) < started, "{path}");
        }
        for &path in ASSETS {
            assert_eq!(count(&events, &read(path)), 0, "{path}");
            assert_eq!(
                count(&events, &HostEvent::BackgroundRead(path.into())),
                1,
                "{path}"
            );
            assert_eq!(count(&events, &parsed(path)), 1, "{path}");
            assert!(started < position(&events, &parsed(path)), "{path}");
        }
    }
}

#[test]
fn assets_are_read_normally_if_host_rejects_background_reads() {
    let rejects_background_reads = |host| StatementsHost {
        rejects_background_reads: true,
        ..host
    };
    for host in hosts_with_assets(rejects_background_reads) {
        let walked = walk(&host, &["/main.ts"]);
        assert!(!host.has_waited_in_vain.load(Ordering::Relaxed));
        let paths = [
            "/never.ts",
            "/first.bin",
            "/after.ts",
            "/slow.ts",
            "/b.ts",
            "/a.ts",
            "/second.bin",
            "/main.ts",
        ];
        assert_eq!(walked.paths(), paths);
        let events = host.events();
        assert_eq!(count(&events, &started_background_reads()), 1);
        for path in paths {
            assert_eq!(count(&events, &read(path)), 1, "{path}");
            assert_eq!(count(&events, &parsed(path)), 1, "{path}");
            assert_eq!(
                count(&events, &HostEvent::BackgroundRead(path.into())),
                0,
                "{path}"
            );
        }
    }
}

#[test]
fn assets_are_read_before_deferred_reads_finish() {
    let with_deferred_read = |host| StatementsHost {
        deferred: &[("/after.ts", ScriptKind::Ts)],
        ..host
    };
    for host in hosts_with_assets(with_deferred_read) {
        walk(&host, &["/main.ts"]);
        let events = host.events();
        assert_eq!(count(&events, &started_background_reads()), 0);
        let finished = position(&events, &HostEvent::FinishedDeferredReads);
        for &path in ASSETS {
            assert_eq!(count(&events, &read(path)), 1, "{path}");
            assert!(position(&events, &parsed(path)) < finished, "{path}");
        }
    }
}

#[test]
fn deferred_reads_are_finished_together() {
    let host = StatementsHost {
        deferred: &[("/late.ts", ScriptKind::Ts), ("/later.ts", ScriptKind::Ts)],
        ..host_of(&[
            ("/main.ts", "import \"./late\"\nimport \"./later\""),
            ("/late.ts", ""),
            ("/later.ts", ""),
        ])
    };
    assert_eq!(
        walk(&host, &["/main.ts"]).paths(),
        ["/late.ts", "/later.ts", "/main.ts"]
    );
    let events = host.events();
    assert_eq!(count(&events, &HostEvent::FinishedDeferredReads), 1);
    assert_eq!(count(&events, &parsed("/late.ts")), 1);
    assert_eq!(count(&events, &parsed("/later.ts")), 1);
}

#[test]
fn build_without_deferred_read_finishes_none() {
    let host = host_of(GRAPH);
    walk(&host, &["/main.ts"]);
    assert_eq!(count(&host.events(), &HostEvent::FinishedDeferredReads), 0);
}

#[test]
fn deferred_read_omitted_by_host_is_empty_module() {
    let host = StatementsHost {
        claims: vec![("./ghost", HostResolution::Path(b"/ghost.ts".to_vec()))],
        deferred: &[("/ghost.ts", ScriptKind::Ts)],
        ..host_of(&[("/main.ts", "import \"./ghost\"")])
    };
    with_code_files(&host, &["/main.ts"], |files| {
        let ghost = find_entry(files, "/ghost.ts");
        assert_eq!(ghost.role, FileRole::Checked);
        assert!(ghost.targets.is_empty());
        let mut loaded = ghost.loaded.lock();
        let module = &mut loaded.as_mut().expect("the file is loaded").module;
        let hir = &module.trees.get_mut().hir;
        assert!(hir.body.is_empty());
        assert_eq!(hir.source_len, 0);
        assert!(!hir.has_errors);
    });
}

#[test]
fn declaration_file_is_types_only_and_not_read() {
    let host = host_of(&[
        ("/main.ts", "import \"./types.d.ts\"\nimport \"./a\""),
        ("/types.d.ts", "import \"./never-followed\""),
        ("/never-followed.ts", ""),
        ("/a.ts", ""),
    ]);
    with_code_files(&host, &["/main.ts"], |files| {
        let paths: Vec<&[u8]> = files.entries.iter().map(|entry| entry.key.path).collect();
        assert_eq!(paths, [&b"/types.d.ts"[..], b"/a.ts", b"/main.ts"]);
        let types = find_entry(files, "/types.d.ts");
        assert_eq!(types.role, FileRole::TypesOnly);
        assert!(types.targets.is_empty());
        assert!(types.loaded.lock().is_none());
        assert!(types.code.lock().is_none());
        assert!(types.payload.is_none());
        assert!(types.settings.is_none());

        let code = find_entry(files, "/a.ts");
        assert_eq!(code.role, FileRole::Checked);
        assert!(code.loaded.lock().is_some());
        assert!(code.code.lock().is_some());
        assert!(code.payload.is_some());
        assert!(code.settings.is_some());
    });
    let events = host.events();
    assert_eq!(count(&events, &read("/types.d.ts")), 0);
    assert_eq!(count(&events, &parsed("/types.d.ts")), 0);
}

#[test]
fn type_only_import_is_predicted_and_not_walked() {
    let host = host_of(&[
        (
            "/main.ts",
            "import type t from \"./only-types\"\nimport \"./a\"",
        ),
        ("/only-types.ts", ""),
        ("/a.ts", ""),
    ]);
    with_code_files(&host, &["/main.ts"], |files| {
        assert_eq!(files.entries.len(), 2);
        let predicted = &find_entry(files, "/main.ts").predicted_type_files;
        assert_eq!(
            predicted[..],
            [(&b"/only-types.ts"[..], false), (&b"/a.ts"[..], false)]
        );
    });
    assert_eq!(count(&host.events(), &read("/only-types.ts")), 0);
}

#[test]
fn package_depth_counts_steps_into_packages() {
    let host = host_of(&[
        ("/main.ts", "import \"./a\""),
        ("/a.ts", "import \"pkg\""),
        (
            "/node_modules/pkg/index.js",
            "import \"./b.js\"\nimport \"nested\"",
        ),
        ("/node_modules/pkg/b.js", ""),
        ("/node_modules/nested/index.js", ""),
    ]);
    let walked = walk(&host, &["/main.ts"]);
    let depth_of = |path: &str| walked.entry(path).package_depth;
    assert_eq!(depth_of("/main.ts"), 0);
    assert_eq!(depth_of("/a.ts"), 0);
    assert_eq!(depth_of("/node_modules/pkg/index.js"), 1);
    assert_eq!(depth_of("/node_modules/pkg/b.js"), 1);
    assert_eq!(depth_of("/node_modules/nested/index.js"), 2);
}

#[test]
fn package_depth_is_lowest_of_all_ways() {
    let host = host_of(&[
        (
            "/main.ts",
            "import \"pkg\"\nimport \"./node_modules/pkg/b.js\"",
        ),
        ("/node_modules/pkg/index.js", "import \"./b.js\""),
        ("/node_modules/pkg/b.js", "import \"./c.js\""),
        ("/node_modules/pkg/c.js", ""),
    ]);
    let walked = walk(&host, &["/main.ts"]);
    let depth_of = |path: &str| walked.entry(path).package_depth;
    assert_eq!(depth_of("/node_modules/pkg/index.js"), 1);
    assert_eq!(depth_of("/node_modules/pkg/b.js"), 0);
    assert_eq!(depth_of("/node_modules/pkg/c.js"), 0);
}

#[test]
fn entry_point_that_is_only_evaluated_text_begins_where_a_package_does() {
    let host = StatementsHost {
        evaluated_texts: &["/node_modules/pkg/job.js"],
        ..host_of(&[
            (
                "/main.ts",
                "import \"pkg\"\nimport \"./node_modules/pkg/by_path.js\"",
            ),
            (
                "/node_modules/pkg/job.js",
                "import \"./alone.js\"\nimport \"./index.js\"\nimport \"./by_path.js\"\nimport \"nested\"",
            ),
            ("/node_modules/pkg/alone.js", ""),
            ("/node_modules/pkg/index.js", ""),
            ("/node_modules/pkg/by_path.js", ""),
            ("/node_modules/nested/index.js", ""),
        ])
    };
    let walked = walk(&host, &["/main.ts", "/node_modules/pkg/job.js"]);
    let depth_of = |path: &str| walked.entry(path).package_depth;
    assert_eq!(depth_of("/main.ts"), 0);
    assert_eq!(depth_of("/node_modules/pkg/job.js"), 1);
    assert_eq!(depth_of("/node_modules/pkg/alone.js"), 1);
    assert_eq!(depth_of("/node_modules/pkg/index.js"), 1);
    assert_eq!(depth_of("/node_modules/pkg/by_path.js"), 0);
    assert_eq!(depth_of("/node_modules/nested/index.js"), 2);
}

fn entry_with_targets(targets: Vec<u32>) -> CodeEntry<'static, 'static> {
    CodeEntry {
        key: LoadKey {
            path: b"",
            loader: HostLoader::default(),
        },
        host_module: None,
        role: FileRole::Inferred,
        package_depth: u32::MAX,
        targets,
        predicted_type_files: Vec::new(),
        jsdoc_imports: Vec::new(),
        loaded: Guarded::new(None),
        code: Guarded::new(None),
        payload: None,
        settings: None,
        package: None,
        side_effects: DeclaredSideEffects::Unspecified,
        file: None,
    }
}

fn package_depths(edges: &[&[(u32, bool)]], entry_points: &[u32]) -> Vec<u32> {
    let targets_of = |edges: &&[(u32, bool)]| edges.iter().map(|edge| edge.0).collect();
    let entries: Vec<CodeEntry<'_, '_>> = (edges.iter())
        .map(|edges| entry_with_targets(targets_of(edges)))
        .collect();
    let steps: Vec<Vec<bool>> = (edges.iter())
        .map(|edges| edges.iter().map(|edge| edge.1).collect())
        .collect();
    compute_package_depths(&StatementsHost::default(), &entries, entry_points, &steps)
}

#[test]
fn later_cheaper_edge_lowers_depth_of_everything_below() {
    let edges: [&[(u32, bool)]; 5] = [
        &[(1, true), (4, false)],
        &[(2, false)],
        &[(3, true)],
        &[],
        &[(1, false)],
    ];
    assert_eq!(package_depths(&edges, &[0]), [0, 0, 0, 1, 0]);
}

#[test]
fn depth_in_cycle_ends() {
    let edges: [&[(u32, bool)]; 3] = [&[(1, true)], &[(2, true)], &[(1, true), (0, true)]];
    assert_eq!(package_depths(&edges, &[0]), [0, 1, 2]);
}

#[test]
fn every_entry_point_has_depth_zero() {
    let edges: [&[(u32, bool)]; 3] = [&[(1, true)], &[(2, true)], &[]];
    assert_eq!(package_depths(&edges, &[0, 1, 1]), [0, 0, 1]);
}

#[test]
fn host_module_does_not_depend_on_importer_order() {
    let source = || HostResolution::ModuleSource {
        module: HostModuleId(3),
        path: b"/bun/fs.ts".to_vec(),
    };
    let by_path_first: &[(&str, &str)] = &[
        ("/main.ts", "import \"/bun/fs.ts\"\nimport \"node:fs\""),
        ("/bun/fs.ts", ""),
    ];
    let by_name_first: &[(&str, &str)] = &[
        ("/main.ts", "import \"node:fs\"\nimport \"/bun/fs.ts\""),
        ("/bun/fs.ts", ""),
    ];
    for files in [by_path_first, by_name_first] {
        let host = StatementsHost {
            claims: vec![("node:fs", source())],
            ..host_of(files)
        };
        let walked = walk(&host, &["/main.ts"]);
        assert_eq!(walked.paths(), ["/bun/fs.ts", "/main.ts"]);
        assert_eq!(
            walked.entry("/bun/fs.ts").host_module,
            Some(HostModuleId(3))
        );
        assert_eq!(walked.entry("/main.ts").host_module, None);
    }
}

#[test]
fn case_insensitive_host_has_one_entry_per_file() {
    let files: &[(&str, &str)] = &[
        ("/main.ts", "import \"./x\"\nimport \"./A\""),
        ("/x.ts", "import \"./a\""),
        ("/a.ts", ""),
    ];
    for threads in [1, 8] {
        let host = StatementsHost {
            case_sensitivity: CaseSensitivity::Insensitive,
            threads,
            ..host_of(files)
        };
        let walked = walk(&host, &["/main.ts"]);
        assert_eq!(
            walked.paths(),
            ["/a.ts", "/x.ts", "/main.ts"],
            "{threads} threads"
        );
        assert_eq!(walked.entry("/main.ts").targets, [1, 0]);
    }
}

#[test]
fn case_sensitive_host_has_one_entry_per_spelling() {
    let host = host_of(&[
        ("/main.ts", "import \"./a\"\nimport \"./A\""),
        ("/a.ts", ""),
        ("/A.ts", ""),
    ]);
    assert_eq!(
        walk(&host, &["/main.ts"]).paths(),
        ["/a.ts", "/A.ts", "/main.ts"]
    );
}

#[test]
fn equal_settings_are_copied_once() {
    let host = host_of(&[
        (
            "/main.ts",
            "import \"./x/a\"\nimport \"./y/b\"\nimport \"./z/c\"",
        ),
        ("/x/tsconfig.json", ""),
        ("/x/a.ts", ""),
        ("/y/tsconfig.json", ""),
        ("/y/b.ts", ""),
        ("/z/tsconfig.json", "experimentalDecorators"),
        ("/z/c.ts", ""),
    ]);
    let build = TestBuild::new(&host, &["/main.ts"]);
    with_compile_context(&build, |context| {
        let of_resolver = |path: &[u8]| context.resolver.transpile_settings(path);
        assert!(!std::ptr::eq(
            of_resolver(b"/x/a.ts"),
            of_resolver(b"/y/b.ts")
        ));
        assert_eq!(of_resolver(b"/x/a.ts"), of_resolver(b"/y/b.ts"));

        let files = context.load_code_files(&|_| {}, &Default::default(), &mut || {});
        let settings_of = |path| find_entry(&files, path).settings.expect("a file with code");
        assert!(std::ptr::eq(settings_of("/x/a.ts"), settings_of("/y/b.ts")));
        assert!(std::ptr::eq(
            settings_of("/x/a.ts"),
            settings_of("/main.ts")
        ));
        assert!(!std::ptr::eq(
            settings_of("/x/a.ts"),
            settings_of("/z/c.ts")
        ));
        assert!(!settings_of("/x/a.ts").experimental_decorators);
        assert!(settings_of("/z/c.ts").experimental_decorators);
    });
}

#[test]
fn package_is_copied_once_per_directory() {
    let host = host_of(&[
        ("/main.ts", "import \"pkg\"\nimport \"other\""),
        ("/node_modules/pkg/package.json", "pkg@1.0.0"),
        ("/node_modules/pkg/index.js", "import \"./b.js\""),
        ("/node_modules/pkg/b.js", ""),
        ("/node_modules/other/package.json", "other@2.0.0"),
        ("/node_modules/other/index.js", ""),
    ]);
    with_code_files(&host, &["/main.ts"], |files| {
        let package_of = |path| find_entry(files, path).package;
        assert_eq!(package_of("/main.ts"), None);
        let pkg = package_of("/node_modules/pkg/index.js").expect("a file of a package");
        let expected = EnclosingPackage {
            directory: b"/node_modules/pkg",
            name: b"pkg",
            version: b"1.0.0",
        };
        assert_eq!(pkg, expected);
        let same = package_of("/node_modules/pkg/b.js").expect("a file of a package");
        assert!(std::ptr::eq(pkg.directory, same.directory));
        assert!(std::ptr::eq(pkg.name, same.name));
        let other = package_of("/node_modules/other/index.js").expect("a file of a package");
        assert_eq!((other.name, other.version), (&b"other"[..], &b"2.0.0"[..]));
    });
}

#[test]
fn unreadable_file_is_empty_module() {
    let host = StatementsHost {
        claims: vec![("./ghost", HostResolution::Path(b"/ghost.ts".to_vec()))],
        ..host_of(&[("/main.ts", "import \"./ghost\"")])
    };
    with_code_files(&host, &["/main.ts"], |files| {
        let ghost = find_entry(files, "/ghost.ts");
        assert_eq!(ghost.role, FileRole::Checked);
        assert!(ghost.targets.is_empty());
        let mut loaded = ghost.loaded.lock();
        let module = &mut loaded.as_mut().expect("the file is loaded").module;
        let hir = &module.trees.get_mut().hir;
        assert!(hir.body.is_empty());
        assert!(!hir.has_errors);
    });
    let events = host.events();
    assert_eq!(count(&events, &read("/ghost.ts")), 1);
    assert_eq!(count(&events, &HostEvent::FinishedDeferredReads), 0);
}

const INSIDE_REQUIRE: (ModuleFormat, bool) = (ModuleFormat::CommonJs, true);
const ONLY_IMPORTED: (ModuleFormat, bool) = (ModuleFormat::Esm, false);
const REQUIRED_FIRST: (ModuleFormat, bool) = (ModuleFormat::CommonJs, false);

/// The format that the file is loaded in, and whether it runs inside a `require()`.
fn form_of(entry: &CodeEntry<'_, '_>) -> (ModuleFormat, bool) {
    let code = entry.code.lock();
    let analyzed = &code.as_ref().expect("the file has code").analyzed;
    (
        analyzed.analysis.module_format,
        analyzed.runs_inside_require,
    )
}

fn forms_of(
    files: &'static [(&'static str, &'static str)],
    entry_point: &str,
    paths: &[&str],
) -> Vec<(ModuleFormat, bool)> {
    with_code_files(&host_of(files), &[entry_point], |files| {
        let forms = paths.iter().map(|path| form_of(find_entry(files, path)));
        forms.collect()
    })
}

// In these programs the text of an empty `.cjs` file does not say which format it has: it is a module where an import loads it first.

#[test]
fn file_below_modules_that_are_required_from_below_runs_inside_require() {
    let below_the_first = forms_of(
        &[
            ("/main.cjs", "require(\"./e0.mjs\")"),
            ("/e0.mjs", "import \"./e1.mjs\"\nimport \"./r0.cjs\""),
            ("/e1.mjs", "import \"./e2.mjs\"\nimport \"./r1.cjs\""),
            ("/e2.mjs", "import \"./r2.cjs\""),
            ("/r0.cjs", ""),
            ("/r1.cjs", "require(\"./e0.mjs\")"),
            ("/r2.cjs", "require(\"./e1.mjs\")"),
        ],
        "/main.cjs",
        &["/r0.cjs"],
    );
    assert_eq!(below_the_first, [INSIDE_REQUIRE]);
    let below_the_last = forms_of(
        &[
            ("/main.cjs", "require(\"./e0.mjs\")"),
            ("/e0.mjs", "import \"./e1.mjs\"\nimport \"./r0.cjs\""),
            ("/e1.mjs", "import \"./e2.mjs\"\nimport \"./r1.cjs\""),
            ("/e2.mjs", "import \"./empty.cjs\"\nimport \"./r2.cjs\""),
            ("/r0.cjs", "exports.level"),
            ("/r1.cjs", "require(\"./e0.mjs\")"),
            ("/r2.cjs", "require(\"./e1.mjs\")"),
            ("/empty.cjs", ""),
        ],
        "/main.cjs",
        &["/empty.cjs"],
    );
    assert_eq!(below_the_last, [INSIDE_REQUIRE]);
    let below_each = forms_of(
        &[
            ("/main.cjs", "require(\"./e0.mjs\")"),
            (
                "/e0.mjs",
                "import \"./e1.mjs\"\nimport \"./r0.cjs\"\nimport \"./empty0.cjs\"",
            ),
            (
                "/e1.mjs",
                "import \"./e2.mjs\"\nimport \"./r1.cjs\"\nimport \"./empty1.cjs\"",
            ),
            ("/e2.mjs", "import \"./r2.cjs\"\nimport \"./empty2.cjs\""),
            ("/r0.cjs", "exports.level"),
            ("/r1.cjs", "require(\"./e0.mjs\")"),
            ("/r2.cjs", "require(\"./e1.mjs\")"),
            ("/empty0.cjs", ""),
            ("/empty1.cjs", ""),
            ("/empty2.cjs", ""),
        ],
        "/main.cjs",
        &["/empty0.cjs", "/empty1.cjs", "/empty2.cjs"],
    );
    assert_eq!(below_each, [INSIDE_REQUIRE; 3]);
}

#[test]
fn files_below_one_required_module_run_inside_require() {
    let below_imports = forms_of(
        &[
            ("/main.cjs", "require(\"./e0.mjs\")"),
            ("/e0.mjs", "import \"./e1.mjs\"\nimport \"./empty0.cjs\""),
            ("/e1.mjs", "import \"./e2.mjs\"\nimport \"./empty1.cjs\""),
            ("/e2.mjs", "import \"./empty2.cjs\""),
            ("/empty0.cjs", ""),
            ("/empty1.cjs", ""),
            ("/empty2.cjs", ""),
        ],
        "/main.cjs",
        &["/empty0.cjs", "/empty1.cjs", "/empty2.cjs"],
    );
    assert_eq!(below_imports, [INSIDE_REQUIRE; 3]);
    let below_modules_that_import_one_another = forms_of(
        &[
            ("/main.cjs", "require(\"./e0.mjs\")"),
            ("/e0.mjs", "import \"./e1.mjs\""),
            ("/e1.mjs", "import \"./e0.mjs\"\nimport \"./empty.cjs\""),
            ("/empty.cjs", ""),
        ],
        "/main.cjs",
        &["/empty.cjs"],
    );
    assert_eq!(below_modules_that_import_one_another, [INSIDE_REQUIRE]);
    let below_an_import_call = forms_of(
        &[
            ("/main.cjs", "require(\"./e0.mjs\")"),
            ("/e0.mjs", "import(\"./e1.mjs\")"),
            ("/e1.mjs", "import \"./empty.cjs\""),
            ("/empty.cjs", ""),
        ],
        "/main.cjs",
        &["/empty.cjs"],
    );
    assert_eq!(below_an_import_call, [INSIDE_REQUIRE]);
}

#[test]
fn file_that_no_required_module_leads_to_is_a_module() {
    let beside_a_required_module = forms_of(
        &[
            ("/main.mjs", "import \"./e0.mjs\"\nimport \"./side.cjs\""),
            ("/e0.mjs", "import \"./e1.mjs\"\nimport \"./empty0.cjs\""),
            ("/e1.mjs", "import \"./empty1.cjs\""),
            ("/empty0.cjs", ""),
            ("/empty1.cjs", ""),
            ("/side.cjs", "require(\"./other.mjs\")"),
            ("/other.mjs", "import \"./leaf.mjs\""),
            ("/leaf.mjs", ""),
        ],
        "/main.mjs",
        &["/empty0.cjs", "/empty1.cjs"],
    );
    assert_eq!(beside_a_required_module, [ONLY_IMPORTED; 2]);
    // The `require()` of a CommonJS file starts no module.
    let below_a_required_commonjs_file = forms_of(
        &[
            ("/main.cjs", "require(\"./e0.mjs\")"),
            ("/e0.mjs", "import \"./r.cjs\""),
            ("/r.cjs", "require(\"./empty.cjs\")"),
            ("/empty.cjs", ""),
        ],
        "/main.cjs",
        &["/empty.cjs"],
    );
    assert_eq!(below_a_required_commonjs_file, [REQUIRED_FIRST]);
}

#[test]
fn file_runs_inside_require_unless_an_import_in_front_of_it_has_run_the_file() {
    let imported_in_front = forms_of(
        &[
            ("/main.mjs", "import \"./empty.cjs\"\nimport \"./r.cjs\""),
            ("/r.cjs", "require(\"./e.mjs\")"),
            ("/e.mjs", "import \"./empty.cjs\""),
            ("/empty.cjs", ""),
        ],
        "/main.mjs",
        &["/empty.cjs"],
    );
    assert_eq!(imported_in_front, [ONLY_IMPORTED]);
    let imported_behind = forms_of(
        &[
            ("/main.mjs", "import \"./r.cjs\"\nimport \"./empty.cjs\""),
            ("/r.cjs", "require(\"./e.mjs\")"),
            ("/e.mjs", "import \"./empty.cjs\""),
            ("/empty.cjs", ""),
        ],
        "/main.mjs",
        &["/empty.cjs"],
    );
    assert_eq!(imported_behind, [INSIDE_REQUIRE]);
    let imported_between_two = forms_of(
        &[
            (
                "/main.mjs",
                "import \"./first.cjs\"\nimport \"./empty.cjs\"\nimport \"./second.cjs\"",
            ),
            ("/first.cjs", "require(\"./e.mjs\")"),
            ("/second.cjs", "require(\"./f.mjs\")"),
            ("/e.mjs", "import \"./empty.cjs\""),
            ("/f.mjs", "import \"./empty.cjs\""),
            ("/empty.cjs", ""),
        ],
        "/main.mjs",
        &["/empty.cjs"],
    );
    assert_eq!(imported_between_two, [INSIDE_REQUIRE]);
}

#[test]
fn file_that_a_require_names_is_asked_about_that_require_too() {
    let imported_in_front = forms_of(
        &[
            ("/main.mjs", "import \"./empty.cjs\"\nimport \"./r.cjs\""),
            ("/r.cjs", "require(\"./empty.cjs\")"),
            ("/empty.cjs", ""),
        ],
        "/main.mjs",
        &["/empty.cjs"],
    );
    assert_eq!(imported_in_front, [ONLY_IMPORTED]);
    let imported_behind = forms_of(
        &[
            ("/main.mjs", "import \"./r.cjs\"\nimport \"./empty.cjs\""),
            ("/r.cjs", "require(\"./empty.cjs\")"),
            ("/empty.cjs", ""),
        ],
        "/main.mjs",
        &["/empty.cjs"],
    );
    assert_eq!(imported_behind, [REQUIRED_FIRST]);
    // A `.mjs` file that only requires leaves its format open too.
    let module_required_by_what_it_requires = forms_of(
        &[
            ("/f0.mjs", "import \"./f1.cjs\""),
            ("/f1.cjs", "require(\"./f2.mjs\")"),
            ("/f2.mjs", "require(\"./f1.cjs\")"),
        ],
        "/f0.mjs",
        &["/f2.mjs"],
    );
    assert_eq!(
        module_required_by_what_it_requires,
        [(ModuleFormat::Esm, true)]
    );
}

#[test]
fn file_below_several_required_modules_runs_inside_require() {
    let two_files_require_both_modules = forms_of(
        &[
            (
                "/main.mjs",
                "import \"./first.cjs\"\nimport \"./empty.cjs\"\nimport \"./second.cjs\"",
            ),
            ("/first.cjs", "require(\"./e.mjs\")\nrequire(\"./f.mjs\")"),
            ("/second.cjs", "require(\"./f.mjs\")\nrequire(\"./e.mjs\")"),
            ("/e.mjs", "import \"./empty.cjs\""),
            ("/f.mjs", "import \"./empty.cjs\""),
            ("/empty.cjs", ""),
        ],
        "/main.mjs",
        &["/empty.cjs"],
    );
    assert_eq!(two_files_require_both_modules, [INSIDE_REQUIRE]);
    let module_that_nothing_requires_lies_between = forms_of(
        &[
            ("/main.cjs", "require(\"./top.mjs\")"),
            ("/top.mjs", "import \"./mid.mjs\""),
            ("/mid.mjs", "import \"./r.cjs\"\nimport \"./low.mjs\""),
            ("/r.cjs", "require(\"./low.mjs\")"),
            ("/low.mjs", "import \"./empty.cjs\""),
            ("/empty.cjs", ""),
        ],
        "/main.cjs",
        &["/empty.cjs"],
    );
    assert_eq!(module_that_nothing_requires_lies_between, [INSIDE_REQUIRE]);
    let nearest_module_is_required_highest = forms_of(
        &[
            ("/main.cjs", "require(\"./e2.mjs\")\nrequire(\"./c1.cjs\")"),
            ("/c1.cjs", "require(\"./e1.mjs\")\nrequire(\"./c2.cjs\")"),
            ("/c2.cjs", "require(\"./e0.mjs\")"),
            ("/e0.mjs", "import \"./e1.mjs\""),
            ("/e1.mjs", "import \"./e2.mjs\""),
            ("/e2.mjs", "import \"./empty.cjs\""),
            ("/empty.cjs", ""),
        ],
        "/main.cjs",
        &["/empty.cjs"],
    );
    assert_eq!(nearest_module_is_required_highest, [INSIDE_REQUIRE]);
    // The requires that lead to one file stand in other branches than those that lead to the next.
    let requires_in_three_branches = forms_of(
        &[
            (
                "/main.cjs",
                "require(\"./m1.mjs\")\nrequire(\"./b1.cjs\")\nrequire(\"./c1.cjs\")\nrequire(\"./d1.cjs\")",
            ),
            ("/b1.cjs", "require(\"./m4.mjs\")"),
            ("/c1.cjs", "require(\"./c2.cjs\")"),
            ("/c2.cjs", "require(\"./m2.mjs\")"),
            ("/d1.cjs", "require(\"./m3.mjs\")"),
            ("/m1.mjs", "import \"./x1.cjs\""),
            (
                "/m2.mjs",
                "import \"./x1.cjs\"\nimport \"./x2.cjs\"\nimport \"./x3.cjs\"",
            ),
            ("/m3.mjs", "import \"./x2.cjs\""),
            ("/m4.mjs", "import \"./x1.cjs\"\nimport \"./x3.cjs\""),
            ("/x1.cjs", ""),
            ("/x2.cjs", ""),
            ("/x3.cjs", ""),
        ],
        "/main.cjs",
        &["/x1.cjs", "/x2.cjs", "/x3.cjs"],
    );
    assert_eq!(requires_in_three_branches, [INSIDE_REQUIRE; 3]);
}

const CLUSTERS_DRAWN: usize = 200;

struct Drawn(u64);

impl Drawn {
    fn below(&mut self, bound: usize) -> usize {
        self.0 = self
            .0
            .wrapping_mul(6364136223846793005)
            .wrapping_add(1442695040888963407);
        ((self.0 >> 33) as usize) % bound
    }
}

/// Modules and CommonJS files that load one another, the first of them first, and an empty `.cjs` file last.
fn draw_cluster(drawn: &mut Drawn, cluster: usize, files: &mut Vec<(String, String)>) {
    let count = 3 + drawn.below(5);
    let kinds: Vec<&str> = (0..count).map(|_| ["mjs", "cjs"][drawn.below(2)]).collect();
    let name_of = |place: usize| match place == count {
        true => format!("/c{cluster}empty.cjs"),
        false => format!("/c{cluster}f{place}.{}", kinds[place]),
    };
    for place in 0..count {
        let mut text = String::new();
        for _ in 0..1 + drawn.below(3) {
            let target = name_of(drawn.below(count + 1));
            let load = match (kinds[place], drawn.below(8)) {
                ("mjs", 0) | ("cjs", 0..6) => format!("require(\".{target}\")\n"),
                ("mjs", 2..) => format!("import \".{target}\"\n"),
                _ => format!("import(\".{target}\")\n"),
            };
            text.push_str(&load);
        }
        files.push((name_of(place), text));
    }
    files.push((name_of(count), String::new()));
}

#[test]
fn walk_from_a_file_finds_the_loads_that_handing_every_start_on_brings_to_it() {
    let mut drawn = Drawn(1);
    let mut files: Vec<(String, String)> = Vec::new();
    let mut main = String::new();
    for cluster in 0..CLUSTERS_DRAWN {
        let first = files.len();
        draw_cluster(&mut drawn, cluster, &mut files);
        main.push_str(&format!("import \".{}\"\n", files[first].0));
    }
    files.push((String::from("/main.mjs"), main));
    let files = files.into_iter();
    let files: Vec<(&'static str, &'static str)> = files
        .map(|(path, text)| (&*path.leak(), &*text.leak()))
        .collect();
    let forms = with_code_files(&host_of(files.leak()), &["/main.mjs"], |files| {
        let empty = files.entries.iter();
        let empty = empty.filter(|entry| entry.key.path.ends_with(b"empty.cjs"));
        empty.map(form_of).collect::<Vec<_>>()
    });
    // `find_files_that_require_may_load` holds each walk to what handing every start on finds.
    for form in [INSIDE_REQUIRE, ONLY_IMPORTED, REQUIRED_FIRST] {
        let count = forms.iter().filter(|&&it| it == form).count();
        assert!(count > CLUSTERS_DRAWN / 8, "{count} of {form:?}");
    }
}
