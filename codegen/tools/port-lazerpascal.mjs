// Local, exact-revision Lazer Pascal/ANIX port. Supplied software is never
// downloaded or committed. Run with the two .dsk[.gz] files and an output root.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { assemble } from "./asm6502.mjs";
import { readDos33Image } from "./ultima2/dos33.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const patchDir = path.join(root, "codegen", "patches", "lazerpascal");
export const FOLDER = "PASCAL";
export const DSK_BYTES = 143360;
export const DISK_HASHES = [
  "b7ee1634d15eb398886f0a14b435647363c275e43aabf526590ccf78f1c73a00",
  "2f15563a385eead019a3989d8b3828c08a2a1238d47712249f34734474f130ed",
];
const sha = b => crypto.createHash("sha256").update(b).digest("hex");
const source = name => fs.readFileSync(path.join(patchDir, name), "utf8");
const bytesSource = b => Array.from({ length: Math.ceil(b.length / 16) }, (_, i) =>
  ".byte " + Array.from(b.subarray(i * 16, i * 16 + 16), n => "$" + n.toString(16).padStart(2, "0")).join(",")).join("\n");
const word = (b, at, n) => { b[at] = n & 255; b[at + 1] = n >> 8; };
const text = s => Uint8Array.from([...s.replace(/\r?\n/g, "\r")].map(c => c.charCodeAt(0) | 128).concat(0));
export const HELLO = `PROGRAM HELLO;
VAR I, TOTAL: INTEGER;
BEGIN
  TOTAL := 0;
  FOR I := 1 TO 6 DO TOTAL := TOTAL + I;
  WRITELN('HELLO FROM 3RIC');
  WRITELN('SUM = ', TOTAL#);
END.
`;
export const GUIDE = `LAZER PASCAL FOR 3RIC

Copy this entire PASCAL folder to a FAT32 micro-SD card.
At 3RIC DOS:
  CD PASCAL
  BRUN LAZR0800.PRG 0800

At the ANIX "1:" prompt:
  DIR
  ED HELLO.P
In ED:
  L                  list source
  I                  append lines; an empty line ends insertion
  I 3                insert before line 3
  D 3                delete line 3 (D 3,5 deletes a range)
  M 3                replace line 3; empty line ends insertion
  S HELLO.P          save source
  Q                  quit editor, then answer Y
At ANIX:
  PC HELLO.P         compile; a successful compile creates P.OUT
  PRUN P.OUT         execute the compiled P-code
  RENAME P.OUT HELLO save a named compiled program before compiling another
  PRUN HELLO         run that saved program
  EXIT               return to 3RIC DOS

To start a new source: ED, then I, type the Pascal program, empty line,
S NEW.P, Q, Y. Then PC NEW.P and PRUN P.OUT.
Compiler errors include a source line number. Fix them in ED and recompile;
do not run an old P.OUT after a failed compilation.
This is Lazer Pascal 1.1, not modern ISO/Free Pascal. Use its original examples
for supported syntax (integers, arrays, procedures, files and P-code).
Lazer uses postfix # for decimal output: WRITELN(TOTAL#).
Without # a numeric expression is written as a character, not a decimal number.

D1 is WORK.DSK (writable tools, examples, source, compiled programs).
D2 is REF.DSK (the supplied second disk, including original assembler sources).
Use DIR D2: to list the reference disk; D1:/D2: prefixes select a file's drive.
Only slot-6 drives D1/D2 are supported; formatting is disabled.

All source and compiled files are INSIDE the disk images, not separate FAT32
files. Back up WORK.DSK. Copy both images as contiguous files; a fragmented,
missing or wrong-sized image is rejected. Re-running the converter refuses
an existing PASCAL destination, so it cannot overwrite your saved programs.
On the board, writes go directly to the SD card. The current browser has no
SD-card export UI: edits there last only for the in-memory card's lifetime,
not across page reloads. Re-entering the workspace in the same powered-on
emulator retains SD writes. Use the native emulator or board for durable work.

This folder contains software from the two locally supplied Lazer disks.
Keep the generated folder private; the repository contains only the converter,
original adapter, original HELLO example, and tests.
No ROM/VM changes. Physical-board verification remains outstanding.
`;

export function readDisk(bytes) {
  const b = bytes[0] === 0x1f && bytes[1] === 0x8b ? zlib.gunzipSync(bytes) : bytes;
  if (b.length !== DSK_BYTES) throw new Error(`expected a 140 KB DOS-order disk, got ${b.length} bytes`);
  return new Uint8Array(b);
}
export function readRom() {
  return new Uint8Array(fs.readFileSync(path.join(root, "emulator", "Data", "badger6502.bin"))).slice(0, 65536);
}

// A clean DOS 3.3 work volume. ANIX owns subsequent allocation and all writes.
export function makeWorkDisk(files) {
  if (files.length > 105) throw new Error("too many DOS catalog entries");
  const disk = new Uint8Array(DSK_BYTES);
  const sector = (t, s) => disk.subarray((t * 16 + s) * 256, (t * 16 + s + 1) * 256);
  const vtoc = sector(17, 0);
  vtoc[1] = 17; vtoc[2] = 15; vtoc[3] = 3; vtoc[6] = 1;
  vtoc[0x27] = 122; vtoc[0x30] = 18; vtoc[0x31] = 1;
  vtoc[0x34] = 35; vtoc[0x35] = 16; word(vtoc, 0x36, 256);
  const free = [];
  for (const t of [...Array.from({ length: 17 }, (_, i) => 18 + i), ...Array.from({ length: 14 }, (_, i) => 16 - i)]) {
    vtoc[0x38 + t * 4] = 255; vtoc[0x39 + t * 4] = 255;
    for (let s = 15; s >= 0; s--) free.push([t, s]);
  }
  const allocate = () => {
    if (!free.length) throw new Error("work disk is full");
    const [t, s] = free.shift();
    vtoc[0x38 + 4 * t + (s < 8 ? 1 : 0)] &= ~(1 << (s & 7));
    return [t, s];
  };
  const catCount = 15;            // DOS cannot extend the catalog when a new file is created
  for (let i = 0; i < catCount - 1; i++) {
    const cat = sector(17, 15 - i);
    cat[1] = 17; cat[2] = 14 - i;
  }
  const seen = new Set();
  files.forEach((f, index) => {
    if (!/^[A-Z0-9._]{1,30}$/.test(f.name) || seen.has(f.name)) throw new Error(`invalid/duplicate DOS name: ${f.name}`);
    seen.add(f.name);
    let data = f.data;
    if (f.type === 4) {
      data = new Uint8Array(f.data.length + 4);
      word(data, 0, f.addr); word(data, 2, f.data.length); data.set(f.data, 4);
    }
    const count = Math.ceil(data.length / 256);
    if (!count || count > 122) throw new Error(`${f.name}: requires more than one T/S list`);
    const [t, s] = allocate(), list = sector(t, s);
    for (let i = 0; i < count; i++) {
      const [dt, ds] = allocate();
      list[12 + 2 * i] = dt; list[13 + 2 * i] = ds;
      sector(dt, ds).set(data.subarray(i * 256, i * 256 + 256));
    }
    const cat = sector(17, 15 - Math.floor(index / 7));
    const e = cat.subarray(11 + (index % 7) * 35, 46 + (index % 7) * 35);
    e[0] = t; e[1] = s; e[2] = f.type | (f.locked ? 128 : 0);
    e.set(Uint8Array.from(f.name.padEnd(30), c => c.charCodeAt(0) | 128), 3);
    word(e, 33, count + 1);
  });
  return disk;
}

export function buildGlue(rom, anix = new Uint8Array(0x1b00)) {
  const shim = assemble(source("shim.s"));
  if (shim.org !== 0xbd00 || shim.symbols.SHIM_END > 0xc000) throw new Error("RWTS adapter does not fit");
  const shimPages = Math.ceil(shim.bytes.length / 256);
  // Verify precisely the SD routines and FAT/CD variable ABI used by this port.
  const ranges = [[0xe141, 0xe27a], [0xe3eb, 0xe450], [0xe7b4, 0xe819]];
  const sums = ranges.map(([a, end]) => {
    let s1 = 0, s2 = 0;
    for (const n of rom.subarray(a, end)) { s1 = (s1 + n) % 255; s2 = (s2 + s1) % 255; }
    return [a & 255, a >> 8, end & 255, end >> 8, s1, s2];
  });
  const prefix = `BASES = $${shim.symbols.BASES.toString(16)}\nSHIM_PAGES = ${shimPages}\nFP_LENGTH = ${sums.length * 6}\n`;
  // Two passes resolve appended source addresses without inserting runtime data
  // in the loader's instruction stream.
  const tail = `\nfingerprint_ranges:\n${bytesSource(Uint8Array.from(sums.flat()))}\nloader_end:\n`;
  const first = assemble("ANIX_SRC = $3000\nSHIM_SRC = $5000\n" + prefix + source("loader.s") + tail);
  const anixAt = (first.symbols.LOADER_END + 255) & ~255;
  const shimAt = anixAt + 0x1b00;
  const loader = assemble(`ANIX_SRC = $${anixAt.toString(16)}\nSHIM_SRC = $${shimAt.toString(16)}\n` + prefix + source("loader.s") + tail);
  const prg = new Uint8Array(shimAt - 0x800 + shimPages * 256);
  prg.set(loader.bytes);
  prg.set(anix, anixAt - 0x800);
  prg.set(shim.bytes, shimAt - 0x800);
  if (prg.length + 0x800 > 0x4000) throw new Error("loader overlaps FAT scratch");
  return { shim, loader, prg };
}

export function buildRuntime(prun, interpreter) {
  if (prun.length !== 351 || interpreter.length !== 4088) throw new Error("unexpected 48K runtime sizes");
  const bootstrap = assemble("INTERPRETER_SRC = $8300\n" + source("runtime.s"));
  const out = new Uint8Array(0x300 + 4096);
  out.set(prun);
  out.set([0x4c, 0x00, 0x82]);
  out.set(bootstrap.bytes, 0x200);
  out.set(interpreter, 0x300);
  return out;
}

export function buildFolder(diskA, diskB, rom = readRom()) {
  const disks = [readDisk(diskA), readDisk(diskB)];
  const ordered = DISK_HASHES.map(hash => disks.find(b => sha(b) === hash));
  if (ordered.some(b => !b)) throw new Error("need the two exact Lazer Pascal 1.1 disks this port supports");
  const catalog = readDos33Image(ordered[0]).files;
  const find = name => {
    const f = catalog.find(f => f.name === name);
    if (!f) throw new Error(`missing ${name}`);
    return f;
  };
  const anix = find("ANIX").data.slice(50, 50 + 0x1b00);
  const glue = buildGlue(rom);
  const patchWord = (addr, before, value) => {
    const o = addr - 0x9d00;
    if ((anix[o] | anix[o + 1] << 8) !== before) throw new Error(`unexpected ANIX operand at $${addr.toString(16)}`);
    word(anix, o, value);
  };
  patchWord(0xb7b8, 0xbd00, glue.shim.symbols.RWTS);
  patchWord(0xb378, 0xbfed, glue.shim.symbols.DISK_FULL);
  patchWord(0xa2ac, 0xff59, glue.shim.symbols.QUIT);
  const built = buildGlue(rom, anix);
  const editor = find("ED").data.slice();
  if (editor[0x1e8] !== 0xc9 || editor[0x1e9] !== 0) throw new Error("unexpected ED insertion terminator");
  editor[0x1e9] = 0x8d;          // empty Return ends insertion; original ED expects a NUL line
  const workFiles = [
    { ...find("ED"), data: editor, locked: true },
    { ...find("PC.48K"), name: "PC", locked: true },
    { ...find("PRUN.48K"), name: "PRUN", data: buildRuntime(find("PRUN.48K").data, find("PCI.48K").data), locked: true },
    { name: "MA", type: 0, data: text("ECHO LAZER PASCAL: ED HELLO.P / PC HELLO.P / PRUN P.OUT\r") },
    { name: "HELLO.P", type: 0, data: text(HELLO) },
    ...catalog.filter(f => f.type === 0 && f.name.endsWith(".P")).map(f => {
      const end = f.data.indexOf(0);
      return { ...f, locked: false, data: f.data.slice(0, end < 0 ? f.data.length : end + 1) };
    }),
  ];
  return { ...built, files: {
    "LAZR0800.PRG": built.prg,
    "WORK.DSK": makeWorkDisk(workFiles),
    "REF.DSK": ordered[1],
    "README.TXT": Buffer.from(GUIDE, "ascii"),
  } };
}

export function writeFolder(out, files) {
  const dir = path.join(out, FOLDER);
  fs.mkdirSync(dir);             // deliberately nonrecursive: never overwrite a workspace
  for (const [name, bytes] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), bytes, { flag: "wx" });
  return dir;
}

function main() {
  const [a, b, out] = process.argv.slice(2);
  if (!a || !b || !out || process.argv.length !== 5) throw new Error("usage: node codegen\\tools\\port-lazerpascal.mjs <disk1.dsk[.gz]> <disk2.dsk[.gz]> <existing-output-directory>");
  const built = buildFolder(fs.readFileSync(a), fs.readFileSync(b));
  console.log(`Wrote ${writeFolder(out, built.files)}`);
  console.log("CD PASCAL    then    BRUN LAZR0800.PRG 0800");
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(); } catch (e) { console.error(e.message); process.exitCode = 1; }
}
