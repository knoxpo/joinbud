//! A C ABI for `packages/decorators`, so the npm package needs no wasm-bindgen glue.
//! ponytail: one global output buffer; JS calls are synchronous and single-threaded.
use std::path::Path;

static mut OUT: Vec<u8> = Vec::new();

#[unsafe(no_mangle)]
pub extern "C" fn jb_alloc(len: usize) -> *mut u8 {
    let mut buf = Vec::<u8>::with_capacity(len);
    let ptr = buf.as_mut_ptr();
    std::mem::forget(buf);
    ptr
}

/// # Safety
/// `ptr` and `len` must come from one `jb_alloc` call.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn jb_free(ptr: *mut u8, len: usize) {
    drop(unsafe { Vec::from_raw_parts(ptr, 0, len) });
}

/// Lowers UTF-8 `source` and returns a pointer to JSON `{edits, diagnostics}` with byte offsets.
/// Its length is `jb_out_len()`; it stays valid until the next call.
///
/// # Safety
/// Both ranges must be valid UTF-8 written into memory from `jb_alloc`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn jb_lower(
    file: *const u8,
    file_len: usize,
    src: *const u8,
    src_len: usize,
    check: u32,
) -> *const u8 {
    let (file, src) = unsafe {
        (
            std::str::from_utf8_unchecked(std::slice::from_raw_parts(file, file_len)),
            std::str::from_utf8_unchecked(std::slice::from_raw_parts(src, src_len)),
        )
    };
    let json = crate::lower_json(
        Path::new(file),
        src,
        if check == 1 {
            crate::Mode::Check
        } else {
            crate::Mode::Runtime
        },
    );
    // SAFETY: single-threaded wasm; the previous result is no longer read.
    unsafe {
        let out = &mut *std::ptr::addr_of_mut!(OUT);
        *out = json.into_bytes();
        out.as_ptr()
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn jb_out_len() -> usize {
    // SAFETY: see `jb_lower`.
    unsafe { (*std::ptr::addr_of!(OUT)).len() }
}
