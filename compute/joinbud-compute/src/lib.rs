//! Rust side of Joinbud compute.
//!
//! Mark a function with [`macro@export`] and its parameter and result structs with
//! [`derive@ComputeType`]. The Joinbud compiler reads those markers and generates the
//! TypeScript binding, the wrapper that decodes arguments and encodes the result, and the
//! entry point that exports only the functions an application still calls.
//!
//! # Wire format
//!
//! Values cross the boundary as bytes, little-endian, in declaration order, with no names:
//! `bool` is one byte (0 or 1); integers and floats are their fixed width; `String` and
//! `Vec<T>` are a `u32` count followed by the UTF-8 bytes or the items, and [`Buffer`] is a `Vec`; `Option<T>` is one
//! tag byte (0 or 1) followed by the value when present; a struct is its fields in order.
#![deny(missing_docs)]

pub use joinbud_compute_macros::{ComputeType, export};

/// Largest argument or result buffer, in bytes.
pub const MAX_MESSAGE_BYTES: usize = 16 << 20;

/// Why bytes could not be read as the expected value.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum WireError {
    /// The input ended before the value did.
    Truncated,
    /// A tag byte, boolean or string was not valid.
    Invalid(&'static str),
    /// Bytes were left over after the last argument.
    Trailing,
}

impl core::fmt::Display for WireError {
    fn fmt(&self, f: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        match self {
            Self::Truncated => f.write_str("input ended early"),
            Self::Invalid(what) => write!(f, "invalid {what}"),
            Self::Trailing => f.write_str("unexpected bytes after the last argument"),
        }
    }
}

/// Reads values from the front of a byte slice.
pub struct Reader<'a> {
    bytes: &'a [u8],
}

impl<'a> Reader<'a> {
    /// Start reading at the beginning of `bytes`.
    pub fn new(bytes: &'a [u8]) -> Self {
        Self { bytes }
    }

    /// Take the next `count` bytes.
    ///
    /// # Errors
    /// [`WireError::Truncated`] when fewer remain.
    pub fn bytes(&mut self, count: usize) -> Result<&'a [u8], WireError> {
        if count > self.bytes.len() {
            return Err(WireError::Truncated);
        }
        let (head, tail) = self.bytes.split_at(count);
        self.bytes = tail;
        Ok(head)
    }

    /// Check that every byte was consumed.
    ///
    /// # Errors
    /// [`WireError::Trailing`] when input remains.
    pub fn finish(&self) -> Result<(), WireError> {
        if self.bytes.is_empty() {
            Ok(())
        } else {
            Err(WireError::Trailing)
        }
    }
}

/// A value that can cross the compute boundary.
pub trait Wire: Sized {
    /// Append this value's bytes.
    fn put(&self, out: &mut Vec<u8>);
    /// Read one value from the front of `input`.
    ///
    /// # Errors
    /// A [`WireError`] when the bytes are not a valid value of this type.
    fn take(input: &mut Reader<'_>) -> Result<Self, WireError>;
    /// Append every item of a list, without its count. Numbers override this to write the
    /// whole list in one pass.
    fn put_many(items: &[Self], out: &mut Vec<u8>) {
        for item in items {
            item.put(out);
        }
    }
    /// Read `len` items of a list whose count was already read. Numbers override this to read
    /// the whole list in one pass.
    ///
    /// # Errors
    /// A [`WireError`] when an item is not valid or the input ends first.
    fn take_many(input: &mut Reader<'_>, len: usize) -> Result<Vec<Self>, WireError> {
        // Never trust the count for the allocation: a short message can claim any length.
        // Reserve no more memory than the message is long, whatever the element's size.
        let mut items = Vec::with_capacity(len.min(input.bytes.len() / size_of::<Self>().max(1)));
        for _ in 0..len {
            items.push(Self::take(input)?);
        }
        Ok(items)
    }
}

macro_rules! number {
    ($($ty:ty),*) => {$(
        impl Wire for $ty {
            fn put(&self, out: &mut Vec<u8>) {
                out.extend_from_slice(&self.to_le_bytes());
            }
            fn take(input: &mut Reader<'_>) -> Result<Self, WireError> {
                let bytes = input.bytes(size_of::<$ty>())?;
                Ok(<$ty>::from_le_bytes(bytes.try_into().map_err(|_| WireError::Truncated)?))
            }
            // A list of numbers is its items' bytes end to end. On a little-endian target,
            // which every WebAssembly target is, those are the list's own bytes in memory, so
            // the whole list is one copy.
            fn put_many(items: &[Self], out: &mut Vec<u8>) {
                #[cfg(target_endian = "little")]
                // SAFETY: a number has no padding, so the slice's memory is `size_of_val`
                // initialised bytes, and `u8` has no alignment requirement.
                out.extend_from_slice(unsafe {
                    core::slice::from_raw_parts(items.as_ptr().cast::<u8>(), size_of_val(items))
                });
                #[cfg(not(target_endian = "little"))]
                for item in items {
                    item.put(out);
                }
            }
            fn take_many(input: &mut Reader<'_>, len: usize) -> Result<Vec<Self>, WireError> {
                // The bytes are checked to be there before anything is allocated.
                let size = len.checked_mul(size_of::<$ty>()).ok_or(WireError::Truncated)?;
                let bytes = input.bytes(size)?;
                #[cfg(target_endian = "little")]
                {
                    let mut items = Vec::<$ty>::with_capacity(len);
                    // SAFETY: the vector owns room for `len` numbers, which is `size` bytes;
                    // `bytes` is `size` bytes long and cannot overlap a fresh allocation; and
                    // every bit pattern is a valid number.
                    unsafe {
                        core::ptr::copy_nonoverlapping(
                            bytes.as_ptr(),
                            items.as_mut_ptr().cast::<u8>(),
                            size,
                        );
                        items.set_len(len);
                    }
                    Ok(items)
                }
                #[cfg(not(target_endian = "little"))]
                Ok(bytes
                    .chunks_exact(size_of::<$ty>())
                    .map(|chunk| <$ty>::from_le_bytes(chunk.try_into().unwrap_or_default()))
                    .collect())
            }
        }
        // SAFETY: a primitive number has no padding and every bit pattern is a valid value.
        unsafe impl rt::Number for $ty {}
    )*};
}
number!(u8, u16, u32, u64, i8, i16, i32, i64, f32, f64);

impl Wire for bool {
    fn put(&self, out: &mut Vec<u8>) {
        out.push(u8::from(*self));
    }
    fn take(input: &mut Reader<'_>) -> Result<Self, WireError> {
        match u8::take(input)? {
            0 => Ok(false),
            1 => Ok(true),
            _ => Err(WireError::Invalid("boolean")),
        }
    }
}

fn count(input: &mut Reader<'_>) -> Result<usize, WireError> {
    let len = u32::take(input)? as usize;
    // No message can hold more elements than its size limit, even of a zero-sized record,
    // so a false count cannot make a decoder loop or allocate without bound.
    if len > MAX_MESSAGE_BYTES {
        return Err(WireError::Invalid("length exceeds the message limit"));
    }
    Ok(len)
}

fn put_count(len: usize, out: &mut Vec<u8>) {
    // A message is capped far below u32::MAX bytes, so a longer collection cannot be sent.
    u32::try_from(len).unwrap_or(u32::MAX).put(out);
}

impl Wire for String {
    fn put(&self, out: &mut Vec<u8>) {
        put_count(self.len(), out);
        out.extend_from_slice(self.as_bytes());
    }
    fn take(input: &mut Reader<'_>) -> Result<Self, WireError> {
        let len = count(input)?;
        String::from_utf8(input.bytes(len)?.to_vec()).map_err(|_| WireError::Invalid("UTF-8"))
    }
}

impl<T: Wire> Wire for Vec<T> {
    fn put(&self, out: &mut Vec<u8>) {
        put_count(self.len(), out);
        T::put_many(self, out);
    }
    fn take(input: &mut Reader<'_>) -> Result<Self, WireError> {
        let len = count(input)?;
        T::take_many(input, len)
    }
}

/// A list of numbers that TypeScript sees as the matching typed array (`Buffer<f64>` is a
/// `Float64Array`) instead of a plain array. It is a `Vec` in every other respect, and has the
/// same bytes on the wire. The array is copied in each direction: neither side keeps a view
/// of the other's memory.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct Buffer<T>(pub Vec<T>);

impl<T> core::ops::Deref for Buffer<T> {
    type Target = Vec<T>;
    fn deref(&self) -> &Vec<T> {
        &self.0
    }
}

impl<T> core::ops::DerefMut for Buffer<T> {
    fn deref_mut(&mut self) -> &mut Vec<T> {
        &mut self.0
    }
}

impl<T> From<Vec<T>> for Buffer<T> {
    fn from(items: Vec<T>) -> Self {
        Self(items)
    }
}

impl<T: Wire> Wire for Buffer<T> {
    fn put(&self, out: &mut Vec<u8>) {
        self.0.put(out);
    }
    fn take(input: &mut Reader<'_>) -> Result<Self, WireError> {
        Vec::take(input).map(Self)
    }
}

impl<T: Wire> Wire for Option<T> {
    fn put(&self, out: &mut Vec<u8>) {
        match self {
            None => out.push(0),
            Some(value) => {
                out.push(1);
                value.put(out);
            }
        }
    }
    fn take(input: &mut Reader<'_>) -> Result<Self, WireError> {
        match u8::take(input)? {
            0 => Ok(None),
            1 => Ok(Some(T::take(input)?)),
            _ => Err(WireError::Invalid("option tag")),
        }
    }
}

/// A value with a length that `#[compute(max = N)]` can limit.
pub trait Length {
    /// UTF-8 bytes of a string, items of a list.
    fn length(&self) -> usize;
}
impl Length for String {
    fn length(&self) -> usize {
        self.len()
    }
}
impl<T> Length for Vec<T> {
    fn length(&self) -> usize {
        self.len()
    }
}
impl<T> Length for Buffer<T> {
    fn length(&self) -> usize {
        self.0.len()
    }
}
impl<T: Clone> Length for std::borrow::Cow<'_, [T]> {
    fn length(&self) -> usize {
        self.len()
    }
}

/// Refuse a decoded value longer than its `#[compute(max = N)]`. Generated code calls this;
/// the limit is enforced here as well as in TypeScript, because a JavaScript caller can skip
/// the generated check.
///
/// # Errors
/// [`WireError::Invalid`] carrying `what` when the value is longer than `max`.
pub fn limit<T: Length>(value: T, max: usize, what: &'static str) -> Result<T, WireError> {
    if value.length() > max {
        Err(WireError::Invalid(what))
    } else {
        Ok(value)
    }
}

/// Plumbing for generated wrappers. Not for application code.
pub mod rt {
    use super::{MAX_MESSAGE_BYTES, Reader, Wire, WireError};
    use std::borrow::Cow;

    /// A primitive number: its list on the wire is, on a little-endian target, the bytes of a
    /// slice of it.
    ///
    /// # Safety
    /// The type must have no padding and accept every bit pattern.
    pub unsafe trait Number: Wire + Copy {}

    /// Read the list a `&[T]` parameter points at. The numbers are used where they lie in the
    /// argument buffer, with no copy, when they are aligned there, which the WebAssembly host
    /// arranges; otherwise they are copied out.
    ///
    /// # Errors
    /// A [`WireError`] when the count is invalid or the input ends first.
    pub fn slice<'a, T: Number>(input: &mut Reader<'a>) -> Result<Cow<'a, [T]>, WireError> {
        let len = super::count(input)?;
        #[cfg(target_endian = "little")]
        {
            let size = len
                .checked_mul(size_of::<T>())
                .ok_or(WireError::Truncated)?;
            if size <= input.bytes.len() && input.bytes.as_ptr().align_offset(align_of::<T>()) == 0
            {
                let bytes = input.bytes(size)?;
                // SAFETY: `bytes` is `len` numbers long and aligned for `T`, it lives for
                // `'a`, and a `Number` is valid for any bit pattern.
                return Ok(Cow::Borrowed(unsafe {
                    core::slice::from_raw_parts(bytes.as_ptr().cast::<T>(), len)
                }));
            }
        }
        T::take_many(input, len).map(Cow::Owned)
    }

    /// First byte of a reply: the function returned a value.
    pub const OK: u8 = 0;
    /// First byte of a reply: the function returned its error value.
    pub const DOMAIN: u8 = 1;
    /// First byte of a reply: the arguments could not be read. A message follows.
    pub const INPUT: u8 = 2;
    /// First byte of a reply from a process: it does not serve that export.
    pub const UNKNOWN: u8 = 3;

    /// Allocate a buffer the host fills with arguments.
    pub fn alloc(len: usize) -> *mut u8 {
        // The host asks for up to seven bytes more than its message, to align it.
        if len > MAX_MESSAGE_BYTES + 7 {
            return core::ptr::null_mut();
        }
        Box::into_raw(vec![0u8; len].into_boxed_slice()).cast()
    }

    /// Release a buffer from [`alloc`] or a reply.
    ///
    /// # Safety
    /// `ptr` and `len` must be exactly a pair this module handed out, not yet freed.
    pub unsafe fn free(ptr: *mut u8, len: usize) {
        if !ptr.is_null() {
            // SAFETY: the caller passes back a boxed slice this module leaked.
            drop(unsafe { Box::from_raw(core::ptr::slice_from_raw_parts_mut(ptr, len)) });
        }
    }

    /// A reply carrying a returned value.
    pub fn ok<T: Wire>(value: &T) -> Vec<u8> {
        let mut out = vec![OK];
        value.put(&mut out);
        out
    }

    /// A reply carrying the function's error value.
    pub fn domain<E: Wire>(error: &E) -> Vec<u8> {
        let mut out = vec![DOMAIN];
        error.put(&mut out);
        out
    }

    /// Decode arguments from `input`, run the call and return the reply bytes. Arguments that
    /// cannot be read become an [`INPUT`] reply carrying the reason.
    pub fn reply(
        input: &[u8],
        run: impl FnOnce(&mut Reader<'_>) -> Result<Vec<u8>, WireError>,
    ) -> Vec<u8> {
        let mut reader = Reader::new(input);
        run(&mut reader).unwrap_or_else(|error| {
            let mut out = vec![INPUT];
            error.to_string().put(&mut out);
            out
        })
    }

    /// Run one WebAssembly call: read the arguments, call, and hand back the reply as a
    /// pointer in the high half and a length in the low half. The argument buffer stays the
    /// host's, which releases it after the call.
    ///
    /// # Safety
    /// `ptr` must point at `len` bytes the host has filled, inside a buffer from [`alloc`]
    /// that is not released or written during the call.
    pub unsafe fn call(
        ptr: *mut u8,
        len: usize,
        run: impl FnOnce(&mut Reader<'_>) -> Result<Vec<u8>, WireError>,
    ) -> u64 {
        // SAFETY: the host passes filled bytes that stay in place for the whole call.
        let input = unsafe { core::slice::from_raw_parts(ptr, len) };
        let reply = reply(input, run).into_boxed_slice();
        let len = reply.len() as u64;
        let ptr = Box::into_raw(reply).cast::<u8>() as usize as u64;
        (ptr << 32) | len
    }

    /// Serve calls over standard input and output, for a native server process.
    ///
    /// A request is a `u32` length, then a `u16` length and the export id, then the argument
    /// bytes. A response is the four bytes `JBR1`, a `u32` length and the reply, so the host can
    /// tell a reply from anything else a function prints to standard output. `dispatch` returns `None` for an id
    /// it does not serve. The loop ends when input closes. A panic ends the process: the host
    /// reports it as a trap and starts a new one.
    ///
    /// # Errors
    /// Any I/O error on the pipes, or a malformed request frame.
    #[cfg(not(target_family = "wasm"))]
    pub fn serve(dispatch: impl Fn(&str, &[u8]) -> Option<Vec<u8>>) -> std::io::Result<()> {
        use std::io::{Error, ErrorKind, Read, Write};
        let (mut input, mut output) = (std::io::stdin().lock(), std::io::stdout().lock());
        loop {
            let mut size = [0u8; 4];
            match input.read_exact(&mut size) {
                Err(error) if error.kind() == ErrorKind::UnexpectedEof => return Ok(()),
                other => other?,
            }
            let size = u32::from_le_bytes(size) as usize;
            if !(2..=MAX_MESSAGE_BYTES + 2 + usize::from(u16::MAX)).contains(&size) {
                return Err(Error::new(ErrorKind::InvalidData, "invalid compute frame"));
            }
            let mut frame = vec![0u8; size];
            input.read_exact(&mut frame)?;
            let id_len = usize::from(u16::from_le_bytes([frame[0], frame[1]]));
            let (id, payload) = frame[2..]
                .split_at_checked(id_len)
                .ok_or_else(|| Error::new(ErrorKind::InvalidData, "invalid compute frame"))?;
            let reply = core::str::from_utf8(id)
                .ok()
                .and_then(|id| dispatch(id, payload))
                .unwrap_or_else(|| vec![UNKNOWN]);
            let len = u32::try_from(reply.len())
                .map_err(|_| Error::new(ErrorKind::InvalidData, "compute reply exceeds 4 GiB"))?;
            output.write_all(b"JBR1")?;
            output.write_all(&len.to_le_bytes())?;
            output.write_all(&reply)?;
            output.flush()?;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn round<T: Wire + PartialEq + core::fmt::Debug>(value: T) {
        let mut bytes = Vec::new();
        value.put(&mut bytes);
        let mut reader = Reader::new(&bytes);
        assert_eq!(T::take(&mut reader), Ok(value));
        assert_eq!(reader.finish(), Ok(()));
    }

    #[test]
    fn number_lists_are_copied_whole_and_agree_with_the_item_codec() {
        round(vec![1.5f64, -0.0, f64::MAX]);
        round(vec![i16::MIN, -1, i16::MAX]);
        round(Buffer(vec![u64::MAX, 0, 7]));
        round(Vec::<u32>::new());
        // The block form has the bytes of the items written one at a time.
        let items = [0x0102_0304u32, 0xA0B0_C0D0];
        let (mut whole, mut each) = (Vec::new(), Vec::new());
        u32::put_many(&items, &mut whole);
        items.iter().for_each(|item| item.put(&mut each));
        assert_eq!(whole, each);
        // A count larger than the bytes that follow is refused before any allocation.
        let mut short = Vec::new();
        u32::MAX.put(&mut short);
        short.extend_from_slice(&[0; 12]);
        assert_eq!(
            Vec::<f64>::take(&mut Reader::new(&short)),
            Err(WireError::Invalid("length exceeds the message limit"))
        );
        let mut claimed = Vec::new();
        1000u32.put(&mut claimed);
        claimed.extend_from_slice(&[0; 12]);
        assert_eq!(
            Vec::<f64>::take(&mut Reader::new(&claimed)),
            Err(WireError::Truncated)
        );
    }

    #[test]
    fn a_slice_is_borrowed_when_aligned_and_copied_when_not() {
        use std::borrow::Cow;
        // Eight-aligned storage, so both an aligned and an unaligned start can be chosen.
        let mut words = [0u64; 4];
        // SAFETY: any `u64` array is valid as bytes.
        let room = unsafe { core::slice::from_raw_parts_mut(words.as_mut_ptr().cast::<u8>(), 32) };
        for shift in [4usize, 5] {
            // Count at `shift`, numbers right after: aligned only when `shift` is 4.
            let mut message = Vec::new();
            vec![1.5f64, -2.0].put(&mut message);
            room[shift..shift + 20].copy_from_slice(&message);
            let mut reader = Reader::new(&room[shift..shift + 20]);
            let list = rt::slice::<f64>(&mut reader).unwrap();
            assert_eq!(&*list, &[1.5, -2.0]);
            assert_eq!(matches!(list, Cow::Borrowed(_)), shift == 4);
            assert_eq!(reader.finish(), Ok(()));
        }
        let mut short = Vec::new();
        9u32.put(&mut short);
        assert_eq!(
            rt::slice::<u16>(&mut Reader::new(&short)).map(|_| ()),
            Err(WireError::Truncated)
        );
    }

    #[test]
    fn values_round_trip_exactly() {
        round(true);
        round(u32::MAX);
        round(i64::MIN);
        round(u64::MAX);
        round((-0.0f64).to_bits());
        round(String::from("héllo ✓"));
        round(vec![Some(1i16), None, Some(-3)]);
        round(Some(vec![0u8, 255]));
        let mut bytes = Vec::new();
        f64::NAN.put(&mut bytes);
        assert!(f64::take(&mut Reader::new(&bytes)).unwrap().is_nan());
    }

    #[test]
    fn malformed_input_is_rejected() {
        assert_eq!(
            bool::take(&mut Reader::new(&[2])),
            Err(WireError::Invalid("boolean"))
        );
        assert_eq!(
            u32::take(&mut Reader::new(&[1, 2])),
            Err(WireError::Truncated)
        );
        // A count far beyond the message must fail, not allocate.
        assert_eq!(
            Vec::<u64>::take(&mut Reader::new(&[255, 255, 255, 255])),
            Err(WireError::Invalid("length exceeds the message limit"))
        );
        assert_eq!(
            Vec::<u64>::take(&mut Reader::new(&[0, 0, 0, 1])),
            Err(WireError::Truncated)
        );
        assert_eq!(
            String::take(&mut Reader::new(&[1, 0, 0, 0, 0xff])),
            Err(WireError::Invalid("UTF-8"))
        );
        assert_eq!(Reader::new(&[0]).finish(), Err(WireError::Trailing));
    }
}
