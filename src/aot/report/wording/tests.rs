use super::*;

const EXPLAIN_PAGE: &str = include_str!("../../../../docs/compiler/explain.mdx");

fn assert_all_differ(texts: &[&str]) {
    for (index, text) in texts.iter().enumerate() {
        assert!(!texts[..index].contains(text), "{text}");
    }
}

#[test]
fn each_heap_cause_but_none_has_sentence() {
    for cause in AllocationHeapCause::ALL {
        let sentence = heap_cause_sentence(cause);
        assert_eq!(
            sentence.is_none(),
            cause == AllocationHeapCause::None,
            "{cause:?}"
        );
    }
}

#[test]
fn escape_reasons_cover_every_bit_in_order() {
    let mut covered = AllocationEscapeReason::default();
    for (bit, (reason, sentence)) in ESCAPE_REASONS.into_iter().enumerate() {
        assert_eq!(reason, AllocationEscapeReason(1 << bit), "{sentence}");
        covered |= reason;
    }
    assert_eq!(covered, AllocationEscapeReason::ALL);
}

#[test]
fn codes_of_one_table_differ() {
    assert_all_differ(&UnprovenCause::ALL.map(cause_code));
    assert_all_differ(&TypeTestFailure::ALL.map(failure_code));
    assert_all_differ(&CodeForm::ALL.map(form_label));
    assert_all_differ(&TypeOriginReason::ALL.map(origin_code));
}

fn topics() -> Vec<Topic> {
    let reasons = TypeOriginReason::ALL.into_iter();
    let origins = reasons.filter(|&reason| says_more_than_cause(reason));
    let causes = UnprovenCause::ALL.map(Topic::Cause).into_iter();
    let topics = causes.chain(origins.map(Topic::Origin));
    let others = [
        Topic::Inheritance,
        Topic::DynamicImport,
        Topic::CodeFromStrings,
        Topic::BoundFunction,
        Topic::DataFile,
        Topic::CommonJsExports,
        Topic::Decorator,
    ];
    topics.chain(others).collect()
}

#[test]
fn each_topic_has_one_section_in_the_documentation() {
    let mut headings: Vec<&str> = EXPLAIN_PAGE
        .lines()
        .filter_map(|line| line.strip_prefix("### "))
        .collect();
    let mut codes: Vec<&str> = topics().into_iter().map(topic_code).collect();
    headings.sort_unstable();
    codes.sort_unstable();
    assert_eq!(headings, codes);
}

#[test]
fn name_goes_where_the_message_has_a_place_for_it() {
    let message = |reason, name: &[u8]| {
        String::from_utf8(topic_wording(Topic::Origin(reason)).message(name)).expect("text")
    };
    assert_eq!(
        message(TypeOriginReason::BuiltinResult, b"JSON.parse()"),
        "The compiler can't tell what JSON.parse() returns"
    );
    assert_eq!(
        message(TypeOriginReason::BuiltinResult, b""),
        "The compiler can't tell what kind of value this is"
    );
    assert_eq!(
        message(TypeOriginReason::CaughtException, b"'error'"),
        "A caught error can be anything"
    );
}

#[test]
fn messages_fit_a_terminal() {
    for topic in topics() {
        let wording = topic_wording(topic);
        for name in [&b""[..], b"'name'"] {
            let line = "warn: ".len() + wording.message(name).len();
            assert!(line <= 100, "{topic:?}: {line}");
        }
    }
}
