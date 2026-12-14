//! Framing shared by the native compiler service and its protocol tests.
//!
//! The payload is opaque to this layer. Each peer validates and interprets the
//! UTF-8 JSON envelope after reading a complete frame.
//!
//! ```
//! use joinbud_compiler::{read_frame, write_frame};
//! use std::io::Cursor;
//!
//! let mut bytes = Vec::new();
//! write_frame(&mut bytes, b"{}")?;
//! assert_eq!(bytes, [0, 0, 0, 2, b'{', b'}']);
//! let mut stream = Cursor::new(bytes);
//! assert_eq!(read_frame(&mut stream)?, Some(b"{}".to_vec()));
//! assert_eq!(read_frame(&mut stream)?, None);
//! # Ok::<(), std::io::Error>(())
//! ```
#![deny(missing_docs, rustdoc::broken_intra_doc_links)]

use std::io::{self, ErrorKind, Read, Write};

/// Largest permitted payload in bytes, excluding the four-byte frame header.
pub const MAX_FRAME_BYTES: usize = 1_048_576;

fn invalid(message: &str) -> io::Error {
    io::Error::new(ErrorKind::InvalidData, message)
}

/// Read one length-prefixed frame, allocating only after validating its size.
/// A clean EOF between frames returns `Ok(None)`.
///
/// # Errors
///
/// Returns an I/O error for a truncated frame, an invalid body size, or an
/// underlying read failure. After an error the caller must discard this stream.
pub fn read_frame(reader: &mut impl Read) -> io::Result<Option<Vec<u8>>> {
    let mut length = [0; 4];
    // Distinguish clean EOF between requests from a truncated header.
    loop {
        match reader.read(&mut length[..1]) {
            Ok(0) => return Ok(None),
            Ok(_) => break,
            Err(e) if e.kind() == ErrorKind::Interrupted => continue,
            Err(e) => return Err(e),
        }
    }
    reader.read_exact(&mut length[1..])?;
    let length = u32::from_be_bytes(length) as usize;
    if !(1..=MAX_FRAME_BYTES).contains(&length) {
        return Err(invalid("invalid frame length"));
    }
    let mut body = vec![0; length];
    reader.read_exact(&mut body)?;
    Ok(Some(body))
}

/// Write and flush one complete frame using a four-byte big-endian length.
///
/// # Errors
///
/// Returns an error when `body` is empty, exceeds [`MAX_FRAME_BYTES`], or the
/// writer fails. A partial write makes the stream unsuitable for further frames.
pub fn write_frame(writer: &mut impl Write, body: &[u8]) -> io::Result<()> {
    if !(1..=MAX_FRAME_BYTES).contains(&body.len()) {
        return Err(invalid("invalid response length"));
    }
    writer.write_all(&(body.len() as u32).to_be_bytes())?;
    writer.write_all(body)?;
    writer.flush()
}

pub mod generate;
