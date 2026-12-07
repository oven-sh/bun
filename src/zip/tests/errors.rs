use bun_alloc::AllocError;
use bun_zip::{Archive, Error, Kind, Problem};

use crate::build::*;

#[test]
fn kinds_and_sentences() {
    let starts_with_entry = [
        (Problem::Overlap, Kind::InvalidArchive),
        (Problem::OutOfBounds, Kind::InvalidArchive),
        (Problem::InvalidLocalHeader, Kind::InvalidArchive),
        (Problem::AmbiguousName, Kind::InvalidArchive),
        (Problem::AmbiguousType, Kind::InvalidArchive),
        (Problem::NulInName, Kind::InvalidArchive),
        (Problem::NameTurnsBack, Kind::InvalidArchive),
        (Problem::ContentsWithoutFile, Kind::InvalidArchive),
        (Problem::SharedPath, Kind::InvalidArchive),
        (Problem::UnknownMethod(12), Kind::UnsupportedFeature),
        (Problem::CutSize, Kind::UnsupportedFeature),
        (Problem::MissingPassword, Kind::MissingPassword),
        (Problem::WrongPassword, Kind::InvalidPassword),
        (Problem::OtherEncoding, Kind::InvalidEncodedData),
        (Problem::WrongCrc32, Kind::CorruptEntry),
    ];
    for (problem, kind) in starts_with_entry {
        assert_eq!(problem.kind(), kind);
        assert_eq!(
            problem.of(b"a").to_string(),
            format!("entry \"a\" {problem}")
        );
        assert_eq!(Error::from(problem).to_string(), format!("entry {problem}"));
    }
    let stands_alone = [
        (Problem::NamesDisagree, Kind::InvalidArchive),
        (Problem::MultiDisk, Kind::UnsupportedFeature),
        (Problem::NameTooLong, Kind::EntryTooLarge),
        (Problem::CommentTooLong, Kind::ArchiveTooLarge),
        (Problem::Alloc(AllocError), Kind::OutOfMemory),
    ];
    for (problem, kind) in stands_alone {
        assert_eq!(problem.kind(), kind);
        assert_eq!(
            problem.of(b"a").to_string(),
            format!("{problem} for entry \"a\"")
        );
        assert_eq!(Error::from(problem).to_string(), problem.to_string());
    }
}

#[test]
fn names_are_quoted() {
    let message = Problem::Encrypted.of("\"\n\x1b[0m\u{9b}ö".as_bytes());
    assert_eq!(
        message.to_string(),
        r#"entry "\"\n\u001B[0m\u009bö" is encrypted"#
    );
}

#[test]
fn entry_is_named_as_it_is_listed() {
    let entry = Raw::stored(b"\x94", "1").both(|it| it.compressed_size = 99);
    let error = Archive::open(&archive(&[entry])[..]).err().unwrap();
    assert_eq!(error, Problem::OutOfBounds.of("ö".as_bytes()));

    let archive = located(&archive(&[Raw::stored(b"\x94", "")])[..]).unwrap();
    let error = archive.entry(0).unwrap().error(Problem::WrongCrc32);
    assert_eq!(error, Problem::WrongCrc32.of("ö".as_bytes()));
}
