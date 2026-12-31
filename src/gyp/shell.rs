use bstr::BStr;
use bun_core::strings;

use crate::error::{Result, gyp_error};
use crate::value::Text;

/// gyp's `EncodePOSIXShellList`.
pub(crate) fn encode_list(list: &[Text]) -> Vec<u8> {
    let mut out = Vec::new();
    for (i, item) in list.iter().enumerate() {
        if i > 0 {
            out.push(b' ');
        }
        let quotes = item.is_empty() || strings::contains_any(item, b"\t\n #$%&'()*;<=>?[{|}~");
        out.extend(quotes.then_some(b'"'));
        for &byte in item.iter() {
            out.extend(matches!(byte, b'"' | b'\\' | b'`').then_some(b'\\'));
            out.push(byte);
        }
        out.extend(quotes.then_some(b'"'));
    }
    out
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Dialect {
    Shlex,
    /// Stops at what `sh` would do more with than remove quotes.
    Sh,
}

fn split(text: &[u8], dialect: Dialect) -> Option<Vec<Vec<u8>>> {
    let is_sh = dialect == Dialect::Sh;
    let mut words = Vec::new();
    let mut word: Option<Vec<u8>> = None;
    let mut bytes = text.iter().copied();
    while let Some(byte) = bytes.next() {
        match byte {
            b' ' | b'\t' => words.extend(word.take()),
            b'\n' | b'\r' if !is_sh => words.extend(word.take()),
            b'\'' => {
                let word = word.get_or_insert_default();
                loop {
                    match bytes.next()? {
                        b'\'' => break,
                        byte => word.push(byte),
                    }
                }
            }
            b'"' => {
                let word = word.get_or_insert_default();
                loop {
                    match bytes.next()? {
                        b'"' => break,
                        b'$' | b'`' if is_sh => return None,
                        b'\\' => match bytes.next()? {
                            byte @ (b'"' | b'\\') => word.push(byte),
                            byte @ (b'$' | b'`') if is_sh => word.push(byte),
                            b'\n' if is_sh => {}
                            byte => word.extend([b'\\', byte]),
                        },
                        byte => word.push(byte),
                    }
                }
            }
            b'\\' => match bytes.next()? {
                b'\n' if is_sh => {}
                byte => word.get_or_insert_default().push(byte),
            },
            _ if is_sh && strings::contains_char(b"\n|&;<>()$`*?[]{}~#!", byte) => return None,
            _ => word.get_or_insert_default().push(byte),
        }
    }
    words.extend(word);
    Some(words)
}

/// Python's `shlex.split`.
pub(crate) fn split_words(text: &[u8]) -> Result<Vec<Vec<u8>>> {
    split(text, Dialect::Shlex)
        .ok_or_else(|| gyp_error!("No closing quotation in {}", BStr::new(text)))
}

/// The arguments of `command`, if all that `sh -c` has to do is to look up the first and run it.
pub(crate) fn simple_command(command: &[u8]) -> Option<Vec<Vec<u8>>> {
    if strings::contains_char(command, 0) {
        return None;
    }
    split(command, Dialect::Sh)
}

/// The same for a script of a package.json. On Windows, `cmd` parses the arguments again in node-gyp.cmd.
pub fn words_of_script(script: &[u8]) -> Option<Vec<Vec<u8>>> {
    if cfg!(windows) && strings::contains_any(script, b"\"'\\%^") {
        return None;
    }
    simple_command(script)
}
