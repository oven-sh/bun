//! The text of a declaration file.

/// Bytes of a declaration file. The emitter only adds a [`Piece`] to the end of them: it never reads them as a slice
/// to put them somewhere else.
#[derive(Clone, Default)]
pub(in crate::check) struct Text {
    bytes: Vec<u8>,
}

impl Text {
    pub(in crate::check) fn with_capacity(capacity: usize) -> Text {
        Text {
            bytes: Vec::with_capacity(capacity),
        }
    }

    pub(in crate::check) fn len(&self) -> usize {
        self.bytes.len()
    }

    pub(in crate::check) fn is_empty(&self) -> bool {
        self.bytes.is_empty()
    }

    pub(in crate::check) fn push(&mut self, byte: u8) {
        self.bytes.push(byte);
    }

    pub(in crate::check) fn extend_from_slice(&mut self, bytes: &[u8]) {
        self.bytes.extend_from_slice(bytes);
    }

    pub(in crate::check) fn add<'a>(&mut self, piece: impl Into<Piece<'a>>) {
        self.add_piece(piece.into());
    }

    fn add_piece(&mut self, piece: Piece<'_>) {
        match piece {
            Piece::Bytes(bytes) => self.bytes.extend_from_slice(bytes),
            Piece::Text(other) => self.bytes.extend_from_slice(&other.bytes),
        }
    }

    /// What `[..].concat()` is for bytes.
    pub(in crate::check) fn concat(pieces: &[Piece<'_>]) -> Text {
        let mut text = Text::with_capacity(pieces.iter().map(Piece::len).sum());
        for &piece in pieces {
            text.add_piece(piece);
        }
        text
    }

    pub(in crate::check) fn join(parts: &[Text], separator: &[u8]) -> Text {
        let separators = separator.len() * parts.len().saturating_sub(1);
        let mut joined =
            Text::with_capacity(parts.iter().map(Text::len).sum::<usize>() + separators);
        for (index, part) in parts.iter().enumerate() {
            if index != 0 {
                joined.extend_from_slice(separator);
            }
            joined.add(part);
        }
        joined
    }

    pub(in crate::check) fn into_bytes(self) -> Vec<u8> {
        self.bytes
    }
}

impl From<Vec<u8>> for Text {
    fn from(bytes: Vec<u8>) -> Text {
        Text { bytes }
    }
}

/// What [`text!`] concatenates, and what is added to a [`Text`].
#[derive(Copy, Clone)]
pub(in crate::check) enum Piece<'a> {
    Bytes(&'a [u8]),
    Text(&'a Text),
}

impl Piece<'_> {
    pub(in crate::check) fn len(&self) -> usize {
        match self {
            Piece::Bytes(bytes) => bytes.len(),
            Piece::Text(text) => text.bytes.len(),
        }
    }
}

impl<'a> From<&'a [u8]> for Piece<'a> {
    fn from(bytes: &'a [u8]) -> Piece<'a> {
        Piece::Bytes(bytes)
    }
}

impl<'a, const N: usize> From<&'a [u8; N]> for Piece<'a> {
    fn from(bytes: &'a [u8; N]) -> Piece<'a> {
        Piece::Bytes(bytes)
    }
}

impl<'a> From<&'a Vec<u8>> for Piece<'a> {
    fn from(bytes: &'a Vec<u8>) -> Piece<'a> {
        Piece::Bytes(bytes)
    }
}

impl<'a> From<&'a Text> for Piece<'a> {
    fn from(text: &'a Text) -> Piece<'a> {
        Piece::Text(text)
    }
}

/// `&a` of [`text!`] is a reference to a reference for a piece that is one already.
impl<'a, T: ?Sized> From<&&'a T> for Piece<'a>
where
    &'a T: Into<Piece<'a>>,
{
    fn from(piece: &&'a T) -> Piece<'a> {
        (*piece).into()
    }
}

/// Concatenates the pieces, like `[..].concat()`.
macro_rules! text {
    ($($piece:expr),+ $(,)?) => {
        $crate::check::errors_declaration_emit::text::Text::concat(&[
            $($crate::check::errors_declaration_emit::text::Piece::from(&$piece)),+
        ])
    };
}
pub(in crate::check) use text;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pieces_are_concatenated() {
        assert_eq!(size_of::<Text>(), size_of::<Vec<u8>>());
        let parts: [Text; 2] = [b"a".to_vec().into(), b"b".to_vec().into()];
        let joined = Text::join(&parts, b", ");
        let name: &[u8] = b"c";
        let line = text![b"    ", joined, name, b";".to_vec()];
        assert_eq!(line.into_bytes(), b"    a, bc;");
    }
}
