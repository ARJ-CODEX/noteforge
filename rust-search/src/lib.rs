//! NoteForge search prototype by A.R.J.
//!
//! Ranked AND search over a tab-separated corpus, one note per line:
//! `title \t tags \t body \t checklist`. Mirrors `searchNotes` in core.js
//! scoring (title 8/12, tags 6, checklist 3, body 2) so the benchmark in
//! tests/bench-search.mjs is like-for-like, including the cost of copying
//! the corpus across the WASM boundary on every query.

/// Allocate `len` bytes for the host to write into. Leaked intentionally;
/// the benchmark process is short-lived.
#[no_mangle]
pub extern "C" fn alloc(len: usize) -> *mut u8 {
    let mut buf = Vec::with_capacity(len);
    let ptr = buf.as_mut_ptr();
    std::mem::forget(buf);
    ptr
}

/// Returns `(matches << 32) | total_score` for the query over the corpus.
#[no_mangle]
pub extern "C" fn search(
    corpus_ptr: *const u8,
    corpus_len: usize,
    query_ptr: *const u8,
    query_len: usize,
) -> u64 {
    let corpus = unsafe { std::slice::from_raw_parts(corpus_ptr, corpus_len) };
    let query = unsafe { std::slice::from_raw_parts(query_ptr, query_len) };
    let corpus = String::from_utf8_lossy(corpus).to_lowercase();
    let query = String::from_utf8_lossy(query).to_lowercase();
    let tokens: Vec<&str> = query.split_whitespace().take(12).collect();
    if tokens.is_empty() {
        return 0;
    }
    let mut matches: u64 = 0;
    let mut total_score: u64 = 0;
    for line in corpus.lines() {
        let mut fields = line.split('\t');
        let title = fields.next().unwrap_or("");
        let tags = fields.next().unwrap_or("");
        let body = fields.next().unwrap_or("");
        let checks = fields.next().unwrap_or("");
        let mut score: u64 = 0;
        let mut ok = true;
        for token in &tokens {
            if title.contains(token) {
                score += if title.starts_with(token) { 12 } else { 8 };
            } else if tags.contains(token) {
                score += 6;
            } else if checks.contains(token) {
                score += 3;
            } else if body.contains(token) {
                score += 2;
            } else {
                ok = false;
                break;
            }
        }
        if ok {
            matches += 1;
            total_score += score;
        }
    }
    (matches << 32) | total_score
}
