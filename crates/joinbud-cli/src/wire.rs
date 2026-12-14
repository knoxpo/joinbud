//! LSP uses a bounded ASCII header followed by an exact byte count of UTF-8 JSON.
use serde_json::Value;
use std::io::{self, BufRead, Write};

const MAX_HEADER: u64 = 8192;
pub(crate) const MAX_BODY: usize = 2 * 1024 * 1024;
fn invalid(message: &str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, message)
}

pub(crate) fn read(reader: &mut impl BufRead) -> io::Result<Option<Vec<u8>>> {
    use io::Read;
    let mut remaining = MAX_HEADER;
    let mut length = None;
    loop {
        let mut line = Vec::new();
        let n = reader
            .by_ref()
            .take(remaining)
            .read_until(b'\n', &mut line)?;
        if n == 0 && remaining == MAX_HEADER {
            return Ok(None);
        }
        if n == 0 || !line.ends_with(b"\r\n") {
            return Err(invalid("incomplete or oversized LSP header"));
        }
        remaining -= n as u64;
        if line == b"\r\n" {
            break;
        }
        let header =
            std::str::from_utf8(&line[..n - 2]).map_err(|_| invalid("invalid LSP header"))?;
        let (name, value) = header
            .split_once(':')
            .ok_or_else(|| invalid("malformed LSP header"))?;
        if name.eq_ignore_ascii_case("Content-Length") {
            let value = value.trim();
            let parsed = value
                .parse::<usize>()
                .map_err(|_| invalid("invalid Content-Length"))?;
            if length.is_some()
                || !value.bytes().all(|b| b.is_ascii_digit())
                || !(1..=MAX_BODY).contains(&parsed)
            {
                return Err(invalid("duplicate or out-of-bounds Content-Length"));
            }
            length = Some(parsed);
        }
    }
    let mut bytes = vec![0; length.ok_or_else(|| invalid("missing Content-Length"))?];
    reader.read_exact(&mut bytes)?;
    Ok(Some(bytes))
}

pub(crate) fn write(output: &mut impl Write, message: &Value) -> io::Result<()> {
    let bytes = serde_json::to_vec(message)?;
    if bytes.len() > MAX_BODY {
        return Err(invalid("outgoing LSP body exceeds limit"));
    }
    write!(output, "Content-Length: {}\r\n\r\n", bytes.len())?;
    output.write_all(&bytes)?;
    output.flush()
}
