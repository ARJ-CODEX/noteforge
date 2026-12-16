# Rust assessment — NoteForge

Standing law: assess Rust first; use it where it clearly improves speed,
security, memory, or reliability, with measured benefit and safe fallback.

## Candidate assessed (2026-12-16)

**Full-text search** over a large note library — the only hot path in a
local notes app. A Rust prototype (`rust-search/`, `cdylib` for
`wasm32-unknown-unknown`) implements the same ranked AND search and scoring
as `searchNotes` in `core.js` (title 8/12, tags 6, checklist 3, body 2), so
the benchmark is like-for-like. Reproduce with:

```sh
(cd rust-search && cargo build --release --target wasm32-unknown-unknown)
node tests/bench-search.mjs
```

## Measurement

Synthetic libraries of realistic notes (title, ~90-word body, 2 tags,
checklist), two-token query, 50 runs after warm-up, Node 24 on the build
machine. The WASM numbers include copying the corpus across the boundary on
every query (what the app would pay per keystroke) and, as a best case, a
resident corpus copied once.

| Library | Corpus | JS `searchNotes` (shipped) | Rust/WASM + boundary copy | Rust/WASM resident |
| --- | --- | --- | --- | --- |
| 500 notes | 288 KB | 0.83 ms | 2.22 ms | 1.84 ms |
| 2,000 notes | 1.15 MB | 6.96 ms | 12.48 ms | 5.87 ms |
| 5,000 notes (app maximum) | 2.88 MB | 5.92 ms | 20.54 ms | 12.75 ms |

Match counts agreed exactly between JS and Rust at every size, so the
prototype is functionally equivalent. The prototype lowercases the whole
corpus per query, which costs it dearly; a hand-optimized ASCII scanner
would do better, but that does not change the decision below.

## Decision: defer Rust, JavaScript stays authoritative

- At the app's maximum library (5,000 notes) the shipped JS search takes
  about 6 ms — well under one 16 ms frame — and search input is debounced,
  so it cannot cause visible jank. Typical libraries (hundreds of notes)
  answer in under 1 ms.
- WASM in an Android WebView would require relaxing the CSP with
  `wasm-unsafe-eval`, ship a second implementation to keep in parity, add
  ~51 KB to the APK, and either copy megabytes across the boundary per
  keystroke or keep a duplicate resident copy of every note in WASM memory.
  That is cost and attack surface without a measured user-visible benefit.
- The Rust prototype and benchmark stay in the repository so the question
  can be re-measured if NoteForge gains heavier local work (for example
  on-device attachment text extraction or semantic search), with the JS
  path kept as fallback.
