//! Moves legal comments to the end of an output file or to a `.LEGAL.txt` file.

use std::borrow::Cow;

use bun_ast::trivia::LegalComments;
use bun_core::strings;
use bun_hash::{FxHashMap, FxHashSet};

use crate::options::{Loader, OutputFile, OutputFileData, OutputFileInit, OutputKind};
use crate::source_map::SidecarLink;

const EXTENSION: &[u8] = b".LEGAL.txt";

struct ThirdPartyEntry<'a> {
    package_paths: Vec<&'a [u8]>,
    comments: Vec<&'a [u8]>,
}

#[derive(Default)]
pub(crate) struct LegalCommentList<'a> {
    first_party: Vec<&'a [u8]>,
    third_party: Vec<ThirdPartyEntry<'a>>,
    /// Comments to the index of their entry in `third_party`.
    identical: FxHashMap<Vec<&'a [u8]>, usize>,
}

/// At most one of these has text.
#[derive(Default)]
pub(crate) struct ExtractedLegalComments {
    pub(crate) end_of_file: Box<[u8]>,
    pub(crate) external: Box<[u8]>,
}

fn unique<'a>(items: impl IntoIterator<Item = &'a [u8]>) -> impl Iterator<Item = &'a [u8]> {
    let mut seen = FxHashSet::default();
    items.into_iter().filter(move |item| seen.insert(*item))
}

impl<'a> LegalCommentList<'a> {
    pub(crate) fn add(
        &mut self,
        path: &bun_paths::fs::Path<'a>,
        comments: impl Iterator<Item = &'a [u8]>,
    ) {
        self.add_unique(path, unique(comments).collect());
    }

    fn add_unique(&mut self, path: &bun_paths::fs::Path<'a>, comments: Vec<&'a [u8]>) {
        if comments.is_empty() {
            return;
        }

        // Many licenses do not say which package they are for.
        let needle = bun_paths::NODE_MODULES_NEEDLE;
        let package_path = strings::last_index_of(path.text, needle)
            .filter(|_| !path.is_data_url())
            .and_then(|index| path.text.get(index + needle.len()..));
        let Some(package_path) = package_path else {
            return self.first_party.extend(comments);
        };
        let index = *self
            .identical
            .entry(comments)
            .or_insert_with_key(|comments| {
                self.third_party.push(ThirdPartyEntry {
                    package_paths: Vec::new(),
                    comments: comments.clone(),
                });
                self.third_party.len() - 1
            });
        self.third_party[index].package_paths.push(package_path);
    }

    #[optimize(size)]
    pub(crate) fn extract(self, mode: LegalComments, slash_tag: &[u8]) -> ExtractedLegalComments {
        let is_external = mode.has_external_file();

        let mut text = Vec::new();
        for comment in unique(self.first_party) {
            text.extend_from_slice(comment);
            text.push(b'\n');
        }

        let mut list = Vec::new();
        for entry in self.third_party {
            list.push(b'\n');
            for package_path in unique(entry.package_paths) {
                list.extend_from_slice(&bun_paths::to_portable(package_path));
                list.extend_from_slice(b":\n");
            }
            for comment in entry.comments {
                // Comments do not nest, so these become ML-style comments.
                let comment: Cow<[u8]> = match comment {
                    _ if is_external => comment.into(),
                    [b'/', b'/', rest @ ..] => [b"(*", rest, b" *)"].concat().into(),
                    [b'/', rest @ .., b'/'] => [b"(", rest, b")"].concat().into(),
                    _ => continue,
                };
                list.extend_from_slice(b"  ");
                list.extend_from_slice(&strings::replace_owned(&comment, b"\n", b"\n  "));
                list.push(b'\n');
            }
        }

        let mut extracted = ExtractedLegalComments::default();
        if is_external {
            if !list.is_empty() {
                text.extend((!text.is_empty()).then_some(b'\n'));
                text.extend_from_slice(b"Bundled license information:\n");
                text.append(&mut list);
            }
            extracted.external = text.into();
        } else {
            if !list.is_empty() {
                text.extend_from_slice(b"/*! Bundled license information:\n");
                text.extend_from_slice(&strings::replace_owned(&list, b"*/", b"* /"));
                text.extend_from_slice(b"*/\n");
            }
            extracted.end_of_file = strings::escape_closing_tag(&text, slash_tag).into();
        }
        extracted
    }
}

pub(crate) fn append_link(
    comments: &mut Vec<u8>,
    mode: LegalComments,
    external: &[u8],
    link: &SidecarLink,
) {
    if mode == LegalComments::LinkedWithComment && !external.is_empty() {
        comments.extend_from_slice(b"/*! For license information please see ");
        comments.extend_from_slice(link.url());
        comments.extend_from_slice(EXTENSION);
        comments.extend_from_slice(b" */\n");
    }
}

/// The `.LEGAL.txt` file of the output at `final_rel_path`.
pub(crate) fn output_file(final_rel_path: &[u8], external: Box<[u8]>) -> Option<OutputFile> {
    (!external.is_empty()).then(|| {
        let path = strings::concat(&[final_rel_path, EXTENSION]);
        OutputFile::init(OutputFileInit {
            input_path: path.clone(),
            output_path: path,
            loader: Loader::Text,
            input_loader: Loader::File,
            output_kind: OutputKind::Asset,
            data: OutputFileData::Buffer { data: external },
            ..Default::default()
        })
    })
}
