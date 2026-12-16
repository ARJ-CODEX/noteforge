/* NoteForge search benchmark by A.R.J: shipped JS vs Rust/WASM prototype.
   Build first: (cd rust-search && cargo build --release --target wasm32-unknown-unknown)
   Corpus copy across the WASM boundary is included in the Rust timing,
   because the app would pay it on every keystroke unless it kept a second
   resident copy of every note inside WASM memory. */
import fs from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const Core = require("../core.js");

const words = ("gold forge note idea work home travel recipe budget meeting " +
  "design build test ship coffee garden book music code plan review").split(" ");
function makeNotes(count) {
  let seed = 42;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const pick = () => words[Math.floor(rnd() * words.length)];
  const notes = [];
  for (let i = 0; i < count; i++) {
    notes.push(Core.normalizeNote({
      id: "note_" + i,
      title: pick() + " " + pick() + " " + i,
      body: Array.from({ length: 90 }, pick).join(" "),
      tags: [pick(), pick()],
      checklist: [{ id: "i" + i, text: pick() + " " + pick(), done: false }],
      pinned: i % 97 === 0, createdAt: 1000 + i, updatedAt: 2000 + i
    }, new Set(), null));
  }
  return notes;
}
function timeIt(label, runs, fn) {
  fn(); // warm up
  const start = process.hrtime.bigint();
  let result;
  for (let i = 0; i < runs; i++) result = fn();
  const ms = Number(process.hrtime.bigint() - start) / 1e6 / runs;
  console.log(label + ": " + ms.toFixed(3) + " ms/query -> " + result);
  return ms;
}

const wasmPath = new URL(
  "../rust-search/target/wasm32-unknown-unknown/release/noteforge_search.wasm",
  import.meta.url);
let wasm = null;
if (fs.existsSync(wasmPath)) {
  const { instance } = await WebAssembly.instantiate(fs.readFileSync(wasmPath), {});
  wasm = instance.exports;
} else {
  console.log("Rust/WASM prototype not built; JS numbers only.");
}

for (const count of [500, 2000, 5000]) {
  const notes = makeNotes(count);
  const query = "gold plan";
  console.log("\n" + count + " notes, query " + JSON.stringify(query));
  timeIt("  JS searchNotes (shipped)", 50,
    () => Core.searchNotes(notes, query).length + " matches");
  if (wasm) {
    const corpus = notes.map((n) => [n.title, n.tags.join(" "),
      n.body.replace(/[\t\n]/g, " "),
      n.checklist.map((i) => i.text).join(" ")].join("\t")).join("\n");
    const corpusBytes = new TextEncoder().encode(corpus);
    const queryBytes = new TextEncoder().encode(query);
    console.log("  corpus bytes: " + corpusBytes.length);
    timeIt("  Rust/WASM incl. boundary copy", 50, () => {
      const cp = wasm.alloc(corpusBytes.length);
      new Uint8Array(wasm.memory.buffer, cp, corpusBytes.length).set(corpusBytes);
      const qp = wasm.alloc(queryBytes.length);
      new Uint8Array(wasm.memory.buffer, qp, queryBytes.length).set(queryBytes);
      const packed = wasm.search(cp, corpusBytes.length, qp, queryBytes.length);
      return Number(packed >> 32n) + " matches";
    });
    /* Resident-corpus variant: copy once, query many times (best case for
       WASM; costs a second copy of all notes in WASM memory). */
    const cp = wasm.alloc(corpusBytes.length);
    new Uint8Array(wasm.memory.buffer, cp, corpusBytes.length).set(corpusBytes);
    const qp = wasm.alloc(queryBytes.length);
    new Uint8Array(wasm.memory.buffer, qp, queryBytes.length).set(queryBytes);
    timeIt("  Rust/WASM resident corpus", 50, () => {
      const packed = wasm.search(cp, corpusBytes.length, qp, queryBytes.length);
      return Number(packed >> 32n) + " matches";
    });
  }
}
