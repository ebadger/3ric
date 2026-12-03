// Build the 3RIC SD-card edition of Pitstop II from its Apple II disk.
//
//   node codegen/tools/port-pitstop.mjs <pitstop.dsk> <output-dir>
//
// <pitstop.dsk> is the 140 KB DOS-order image (gzip is accepted) whose
// catalog holds the file-based crack: PITSTOP II, PIT1, and the unused
// TECHNO CAR RACING and CAT. Writes <output-dir>/PITSTOP/: PITSTOP.PRG,
// PITMAIN and PIT1. Copy the folder to the card, then
//     CD PITSTOP
//     BRUN PITSTOP.PRG 0800
//
// PITSTOP II is the loader the crack BRUNs. It copies a language-card
// image, paints the title, and BLOADs PIT1 through a Ctrl-D command.
// The PRG does that BLOAD as an FLOAD, and the resident keeps PS/2 and
// the paddle strobe alive once the game maps language-card RAM over the
// ROM. The disk stays local; this repository holds the converter and glue.

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { assemble } from "./asm6502.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const patchDir = path.join(root, "codegen", "patches", "pitstop");

export const DSK_SIZE = 143360;
export const MAIN_ADDR = 0x0800;
export const MAIN_LEN = 0x6bd3;
export const PIT1_ADDR = 0x3ffd;
export const PIT1_LEN = 0x5603;
export const RES_ORG = 0xb700;
const RES_LIMIT = 0xbd00;
const LOADER_ORG = 0x0800;
const LOADER_MAX = 0x0200;

// Bodies this port was written against (DOS header excluded).
export const MAIN_SHA256 = "cd5ff9f7c318c0211d916d16e0e0cdd757943829c1d68f6b411ebacb11538352";
export const PIT1_SHA256 = "1a0658692d3865308ff816c80f076253c8a7a4271b5cba24164c90ced5ff8307";

const sha256 = (b) => crypto.createHash("sha256").update(b).digest("hex");

const sector = (img, t, s) => img.subarray((t * 16 + s) * 256, (t * 16 + s) * 256 + 256);

export function readCatalog(img) {
  if (img.length !== DSK_SIZE) throw new Error(`not a 140 KB DOS-order image (${img.length} bytes)`);
  const vtoc = sector(img, 17, 0);
  if (vtoc[1] === 0 || vtoc[1] > 34 || vtoc[2] > 15) throw new Error("no DOS 3.3 catalog at track 17");
  const files = [];
  const seen = new Set();
  let t = vtoc[1], s = vtoc[2];
  while (t !== 0) {
    if (t > 34 || s > 15 || seen.has(t * 16 + s)) throw new Error("broken catalog chain");
    seen.add(t * 16 + s);
    const cat = sector(img, t, s);
    for (let i = 0; i < 7; i++) {
      const e = cat.subarray(0x0b + i * 35, 0x0b + i * 35 + 35);
      if (e[0] === 0 || e[0] === 0xff) continue;
      const name = String.fromCharCode(...Array.from(e.subarray(3, 33), (b) => b & 0x7f)).replace(/ +$/, "");
      if (e[0] > 34 || e[1] > 15) throw new Error(`${name}: bad T/S list location`);
      const list = sector(img, e[0], e[1]);
      const sectors = [];
      for (let k = 0; k < 122; k++) {
        const dt = list[0x0c + 2 * k], ds = list[0x0d + 2 * k];
        if (dt === 0) break;
        if (dt > 34 || ds > 15) throw new Error(`${name}: bad data sector ${dt}/${ds}`);
        sectors.push([dt, ds]);
      }
      const raw = new Uint8Array(sectors.length * 256);
      sectors.forEach(([dt, ds], n) => raw.set(sector(img, dt, ds), n * 256));
      files.push({ name, type: e[2] & 0x7f, raw });
    }
    t = cat[1]; s = cat[2];
  }
  return files;
}

export function binary(file) {
  if (file.type !== 4) throw new Error(`${file.name} is not a binary`);
  const addr = file.raw[0] | (file.raw[1] << 8);
  const len = file.raw[2] | (file.raw[3] << 8);
  if (len + 4 > file.raw.length) throw new Error(`${file.name}: length exceeds its sectors`);
  return { addr, len, body: file.raw.slice(4, 4 + len) };
}

export function readDisk(file) {
  let b = fs.readFileSync(file);
  if (b[0] === 0x1f && b[1] === 0x8b) b = zlib.gunzipSync(b);
  return new Uint8Array(b);
}

export function checkSymbols(src) {
  const seen = new Map();
  for (const line of src.split(/\r?\n/)) {
    const m = line.match(/^([A-Za-z_.][A-Za-z0-9_.]*)\s*(:|=)/) || line.match(/^([A-Za-z_.][A-Za-z0-9_.]*)\s+\./);
    if (!m) continue;
    const key = m[1].toUpperCase();
    if (seen.has(key)) throw new Error(`symbol ${m[1]} collides with ${seen.get(key)} (asm6502 ignores case)`);
    seen.set(key, m[1]);
  }
  return src;
}

const lo = (v) => v & 255;
const hi = (v) => (v >> 8) & 255;
const jsr = (v) => [0x20, lo(v), hi(v)];
const jmp = (v) => [0x4c, lo(v), hi(v)];
const ldaAbs = (v) => [0xad, lo(v), hi(v)];

export function mainPatches(r) {
  return [
    { at: 0x0843, before: [0xbd, 0x8e, 0x08, 0xf0, 0x06, 0x20], after: [...jsr(r.LOAD_PIT1), ...jmp(0x084e)], why: "BLOAD PIT1" },
    { at: 0x0a82, before: [0x20, 0x6f, 0xfb], after: jsr(r.SETPWRC), why: "SETPWRC on the quit path" },
    { at: 0x0ac0, before: [0x4c, 0xa6, 0xfa], after: jmp(r.QUIT), why: "cold reboot" },
    { at: 0x0b10, before: [0xa9, 0xa6], after: [0xa9, lo(r.QUIT)], why: "reset vector low" },
    { at: 0x0b15, before: [0xa9, 0xfa], after: [0xa9, hi(r.QUIT)], why: "reset vector high" },
    { at: 0x0b1a, before: [0x20, 0x6f, 0xfb], after: jsr(r.SETPWRC), why: "SETPWRC" },
    { at: 0x4ffa, before: [0xfb, 0x03], after: [lo(r.NMI_ENTRY), hi(r.NMI_ENTRY)], why: "language-card NMI" },
    { at: 0x4ffc, before: [0x62, 0xfa], after: [lo(r.QUIT), hi(r.QUIT)], why: "language-card reset" },
    { at: 0x4ffe, before: [0x40, 0xfa], after: [lo(r.IRQ_ENTRY), hi(r.IRQ_ENTRY)], why: "language-card IRQ" },
  ];
}

export function pit1Patches(r) {
  return [
    { at: 0x5242, before: [0x2c, 0x8b, 0xc0, 0x2c, 0x8b, 0xc0], after: [...jsr(r.ENTER_B1), 0xea, 0xea, 0xea], why: "bank 1 window" },
    { at: 0x836d, before: [0xad, 0x70, 0xc0], after: jmp(r.PAD_AXIS), why: "paddle read" },
    { at: 0x8326, before: [0xad, 0x61, 0xc0, 0x0d, 0x62, 0xc0], after: [...jsr(r.BUTTONS), 0xea, 0xea, 0xea], why: "both buttons" },
    { at: 0x9238, before: [0xad, 0x61, 0xc0], after: ldaAbs(r.BTN0), why: "button 0" },
    { at: 0x9243, before: [0xad, 0x62, 0xc0], after: ldaAbs(r.BTN1), why: "button 1" },
    { at: 0x925a, before: [0xad, 0x70, 0xc0], after: jmp(r.PAD_AXIS), why: "paddle read" },
  ];
}

export function applyPatches(body, base, patches) {
  const out = new Uint8Array(body);
  for (const p of patches) {
    const off = p.at - base;
    if (off < 0 || off + p.before.length > out.length) throw new Error(`patch $${p.at.toString(16)} is outside the image`);
    for (let i = 0; i < p.before.length; i++) {
      if (out[off + i] !== p.before[i]) {
        throw new Error(`unexpected bytes at $${p.at.toString(16)} (${p.why})`);
      }
    }
    if (p.after.length > p.before.length) throw new Error(`patch $${p.at.toString(16)} grows`);
    out.set(p.after, off);
  }
  return out;
}

export function buildResident() {
  const res = assemble(checkSymbols(fs.readFileSync(path.join(patchDir, "resident.s"), "utf8")));
  if (res.org !== RES_ORG) throw new Error(`resident org is $${res.org.toString(16)}`);
  if (res.symbols.RESIDENT_END > RES_LIMIT) {
    throw new Error(`resident ends at $${res.symbols.RESIDENT_END.toString(16)}, past $${RES_LIMIT.toString(16)}`);
  }
  const main = res.symbols.CMD_MAIN;
  const pit = res.symbols.CMD_PIT1;
  if ((main >> 8) !== ((main + 28) >> 8) || (pit >> 8) !== ((pit + 26) >> 8)) {
    throw new Error("an FLOAD command crosses a page");
  }
  return res;
}

export function buildPrg(resident) {
  const resImage = LOADER_ORG + LOADER_MAX;
  const src = `RES_IMAGE = $${resImage.toString(16)}\nRES_SIZE = ${resident.bytes.length}\nBOOT = $${resident.symbols.BOOT.toString(16)}\n`
    + fs.readFileSync(path.join(patchDir, "loader.s"), "utf8");
  const loader = assemble(checkSymbols(src));
  if (loader.org !== LOADER_ORG || loader.bytes.length > LOADER_MAX) {
    throw new Error(`loader is ${loader.bytes.length} bytes (limit ${LOADER_MAX})`);
  }
  const prg = new Uint8Array(LOADER_MAX + resident.bytes.length);
  prg.set(loader.bytes, 0);
  prg.set(resident.bytes, LOADER_MAX);
  return prg;
}

function find(files, name) {
  const hits = files.filter((f) => f.name === name);
  if (hits.length !== 1) throw new Error(`expected one ${name}, found ${hits.length}`);
  return hits[0];
}

export function convert(img) {
  const files = readCatalog(img);
  const main = binary(find(files, "PITSTOP II"));
  const pit1 = binary(find(files, "PIT1"));
  if (main.addr !== MAIN_ADDR || main.len !== MAIN_LEN) {
    throw new Error(`PITSTOP II is $${main.addr.toString(16)}/$${main.len.toString(16)}, not the image this port knows`);
  }
  if (pit1.addr !== PIT1_ADDR || pit1.len !== PIT1_LEN) {
    throw new Error(`PIT1 is $${pit1.addr.toString(16)}/$${pit1.len.toString(16)}, not the image this port knows`);
  }
  const mainSha = sha256(main.body);
  const pitSha = sha256(pit1.body);
  if (mainSha !== MAIN_SHA256 || pitSha !== PIT1_SHA256) {
    throw new Error(`disk is not the Pitstop II image this port was written against (${mainSha} ${pitSha})`);
  }
  const resident = buildResident();
  return {
    resident,
    prg: buildPrg(resident),
    main: applyPatches(main.body, MAIN_ADDR, mainPatches(resident.symbols)),
    pit1: applyPatches(pit1.body, PIT1_ADDR, pit1Patches(resident.symbols)),
    mainSha,
    pitSha,
  };
}

export function writeTree(dir, built) {
  const folder = path.join(dir, "PITSTOP");
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, "PITSTOP.PRG"), built.prg);
  fs.writeFileSync(path.join(folder, "PITMAIN"), built.main);
  fs.writeFileSync(path.join(folder, "PIT1"), built.pit1);
  return folder;
}

function main() {
  const [disk, out] = process.argv.slice(2);
  if (!disk || !out) {
    console.error("usage: node port-pitstop.mjs <pitstop.dsk> <output-dir>");
    process.exit(2);
  }
  const built = convert(readDisk(disk));
  const folder = writeTree(out, built);
  console.log(`${folder}`);
  console.log(`PITMAIN ${built.mainSha}`);
  console.log(`PIT1    ${built.pitSha}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
