//! Fixed synthetic-only source and result contract. No product tool.
#![forbid(unsafe_code)]
pub const INPUT: &[u8] = "Held command QA: café\nOne 🔵 sample.\n".as_bytes();
pub const MAX_INPUT_BYTES: usize = 4096;
pub const HELPER_PATH: &str = "/runtime/count-bytes";
pub const INPUT_PATH: &str = "/input/selected.txt";
pub const HELPER_ARG: &str = "--count-fixed-staged-text";
