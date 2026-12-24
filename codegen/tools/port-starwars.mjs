// Build the 3RIC SD-card edition of the Five Star Star Wars disk.
//
//   node codegen/tools/port-starwars.mjs <STARWARS.DSK> <output-dir>
//
// Writes <output-dir>/STARWARS/: STAR0800.PRG and STARWARS.DSK. Copy the
// folder to the card, then at the ROM DOS prompt run:
//
//   CD STARWARS
//   BRUN STAR0800.PRG 0800
//
// The converter accepts only the exact owner-supplied 140 KB DOS-order
// disk. The output image contains small, byte-guarded 3RIC compatibility
// patches; neither the disk nor the generated folder belongs in Git.

import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { assemble } from "./asm6502.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const patchDir = path.join(root, "codegen", "patches", "starwars");

export const FOLDER = "STARWARS";
export const PRG_NAME = "STAR0800.PRG";
export const DSK_NAME = "STARWARS.DSK";
export const DSK_BYTES = 143360;
export const SD_SECTORS = 280;
export const DISK_SHA256 = "94936ed97a4f0667368b3adc4b926dcc082f8bb64c4cd1758dacd241b5a06de3";
export const ENTRY = 0x9c00;
export const RWTS_ORG = 0xcc40;
export const PADS_ORG = 0xde00;
export const PORT_BASE = 0xcff0;
export const BOOT_CHUNKS = [
  [0, 0, 10, 0xb6],
  [0, 7, 44, 0x8a],
];

const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
const source = (name) => fs.readFileSync(path.join(patchDir, name), "utf8");
const lo = (value) => value & 0xff;
const hi = (value) => value >> 8;

export function readDisk(bytes) {
  let image = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (image[0] === 0x1f && image[1] === 0x8b) {
    image = new Uint8Array(zlib.gunzipSync(image));
  }
  if (image.length !== DSK_BYTES) {
    throw new Error(`not a 140 KB DOS-order disk image (${image.length} bytes)`);
  }
  return image;
}

export function sectorOffset(track, sector) {
  return (track * 16 + sector) * 256;
}

function checkBytes(image, at, expected, why) {
  for (let i = 0; i < expected.length; i++) {
    if (image[at + i] !== expected[i]) {
      throw new Error(`unexpected bytes at disk+$${at.toString(16)} (${why})`);
    }
  }
}

export function readRom() {
  return new Uint8Array(fs.readFileSync(
    path.join(root, "emulator", "Data", "badger6502.bin")
  )).subarray(0, 0x10000);
}

export function sdRoutineSum(rom) {
  let sum = 0;
  for (let address = 0xe141; address <= 0xe279; address++) {
    sum = (sum + rom[address]) & 0xffff;
  }
  return sum;
}

function asmBytes(bytes) {
  const lines = [];
  for (let i = 0; i < bytes.length; i += 16) {
    lines.push(
      "        .byte "
      + Array.from(bytes.slice(i, i + 16), (byte) => "$" + byte.toString(16).padStart(2, "0")).join(",")
    );
  }
  return lines.join("\n");
}

/** Reconstruct the game/RWTS memory image the original boot leaves at $9C00. */
export function loadBoot(image) {
  const memory = new Uint8Array(0x10000);
  for (const [track0, sector0, pages, page0] of BOOT_CHUNKS) {
    for (let n = 0; n < pages; n++) {
      const logical = sector0 + n;
      const track = track0 + (logical >> 4);
      const sector = logical & 0x0f;
      const offset = sectorOffset(track, sector);
      memory.set(image.subarray(offset, offset + 256), (page0 + n) * 256);
    }
  }
  return memory;
}

export function buildGlue(rom) {
  const rwts = assemble(source("shim.s"));
  const pads = assemble(source("pads.s"));
  const symbols = { ...rwts.symbols, ...pads.symbols };
  const rwtsLength = rwts.symbols.RWTS_END - RWTS_ORG;
  const padsLength = validatePadResident(pads);
  if (rwts.org !== RWTS_ORG || rwts.symbols.RWTS_ENTRY !== RWTS_ORG) {
    throw new Error("Star Wars RWTS org");
  }
  if (rwts.bytes.length !== rwtsLength || rwtsLength <= 0x100 || symbols.RWTS_END > 0xcd6c) {
    throw new Error(`Star Wars RWTS image length $${rwtsLength.toString(16)}`);
  }
  const loader = assemble(
    `SDSUM = $${sdRoutineSum(rom).toString(16)}\n`
    + `RWTS_REST = ${rwtsLength - 0x100}\n`
    + `PADS_LEN = ${padsLength}\n`
    + source("loader.s")
    + `\nrwts_image:\n${asmBytes(rwts.bytes)}\n`
    + `pads_image:\n${asmBytes(pads.bytes)}\n`
    + `loader_end:\n`
  );
  if (loader.org !== 0x0800) throw new Error("Star Wars loader org");
  if (loader.symbols.LOADER_END > 0x2000) {
    throw new Error(`Star Wars loader reaches $${loader.symbols.LOADER_END.toString(16)}`);
  }
  return { rwts, pads, loader, prg: loader.bytes, symbols };
}

export function validatePadResident(pads) {
  const length = pads.symbols.PADS_END - PADS_ORG;
  if (pads.org !== PADS_ORG) throw new Error("Star Wars pad resident org");
  if (!Number.isInteger(length) || length <= 0 || length > 0x100
      || pads.bytes.length !== length) {
    throw new Error(`Star Wars pad resident must occupy one $DE00-$DEFF page (length $${length.toString(16)})`);
  }
  return length;
}

const patch = (track, sector, offset, before, after, why) => ({
  track, sector, offset, before, after, why,
});

/** Every DSK edit is checked against the exact source bytes of this release. */
export function diskPatches(symbols) {
  const jsr = (address) => [0x20, lo(address), hi(address)];
  const pread = (address) => [...jsr(address), 0x98, 0x4a, 0x4a, 0x4a];
  const preadBefore = [0x20, 0x1e, 0xfb, 0x98, 0x4a, 0x4a, 0x4a];
  const combined = [...jsr(symbols.BUTTONS), 0xea, 0xea, 0xea];
  return [
    patch(0, 1, 0xb7, [0x20, 0x00, 0xbd], jsr(symbols.RWTS_ENTRY), "RWTS redirect"),
    patch(28, 2, 0x9e, preadBefore, pread(symbols.PAD_AXIS), "paddle 0/1 page 1"),
    patch(29, 14, 0x9e, preadBefore, pread(symbols.PAD_AXIS), "paddle 0/1 page 2"),
    patch(28, 2, 0xbe, [0xad, 0x61, 0xc0, 0x10, 0x0d], [...jsr(symbols.BUTTON0), 0x10, 0x0d], "button 0 page 1"),
    patch(29, 14, 0xbe, [0xad, 0x61, 0xc0, 0x10, 0x0d], [...jsr(symbols.BUTTON0), 0x10, 0x0d], "button 0 page 2"),
    patch(26, 2, 0xac, [0xad, 0x61, 0xc0, 0x0d, 0x62, 0xc0], combined, "combined buttons first"),
    patch(26, 2, 0xbb, [0xad, 0x61, 0xc0, 0x0d, 0x62, 0xc0], combined, "combined buttons second"),
    patch(28, 3, 0x30, [0xad, 0x62, 0xc0, 0x10, 0xfb], [...jsr(symbols.BUTTON1), 0x10, 0xfb], "button 1 wait"),
    patch(
      28, 5, 0x30,
      [0xad, 0x62, 0xc0, 0xc9, 0x80, 0x30, 0xf9, 0x2c, 0x57, 0xc0,
        0x2c, 0x52, 0xc0, 0xa9, 0x00, 0x8d, 0xff, 0x07],
      [0x2c, 0x8b, 0xc0, ...jsr(symbols.BUTTON1), 0xf0, 0xf8,
        0x2c, 0x57, 0xc0, 0x2c, 0x52, 0xc0, 0x9c, 0xff, 0x07, 0xea],
      "button 1 maps language card",
    ),
  ];
}

export function patchDisk(image, symbols) {
  const out = Uint8Array.from(image);
  for (const entry of diskPatches(symbols)) {
    const at = sectorOffset(entry.track, entry.sector) + entry.offset;
    checkBytes(out, at, entry.before, entry.why);
    if (entry.after.length !== entry.before.length) {
      throw new Error(`patch for ${entry.why} changes length`);
    }
    out.set(entry.after, at);
  }
  return out;
}

export function assertImage(image) {
  if (image.length !== DSK_BYTES) throw new Error("Star Wars image size");
  checkBytes(image, 0, [0x01, 0xa5, 0x27, 0xc9], "boot ID");
  checkBytes(image, sectorOffset(0, 1) + 0x44, [0x20, 0x89, 0xfe, 0x4c, 0x00, 0x9c], "game entry");
}

export function buildFolder(disk, rom) {
  const image = readDisk(disk);
  const fingerprint = sha256(image);
  if (fingerprint !== DISK_SHA256) {
    throw new Error(`not the supported Star Wars disk: SHA-256 ${fingerprint}`);
  }
  assertImage(image);
  const glue = buildGlue(rom);
  const patched = patchDisk(image, glue.symbols);
  const boot = loadBoot(patched);
  checkBytes(boot, 0x9c00, [0x20, 0x24, 0x9c], "reconstructed entry");
  checkBytes(boot, 0xb7b7, [0x20, lo(glue.symbols.RWTS_ENTRY), hi(glue.symbols.RWTS_ENTRY)], "resident RWTS hook");
  return {
    glue,
    files: {
      [PRG_NAME]: glue.prg,
      [DSK_NAME]: patched,
    },
  };
}

function canonicalPath(filename) {
  const resolved = path.resolve(filename);
  if (fs.existsSync(resolved)) return fs.realpathSync.native(resolved).toLowerCase();
  const parent = path.dirname(resolved);
  const name = path.basename(resolved);
  try {
    return path.join(fs.realpathSync.native(parent), name).toLowerCase();
  } catch {
    return resolved.toLowerCase();
  }
}

export function validateOutputPaths(inputPath, outDir) {
  const directory = path.join(path.resolve(outDir), FOLDER);
  const destination = path.join(directory, DSK_NAME);
  if (canonicalPath(inputPath) === canonicalPath(destination)) {
    throw new Error("refusing to overwrite the input STARWARS.DSK");
  }
  if (fs.existsSync(directory)) {
    throw new Error(`refusing to overwrite existing output folder ${directory}`);
  }
  return directory;
}

export function writeFolder(inputPath, outDir, files) {
  const directory = validateOutputPaths(inputPath, outDir);
  const parent = path.dirname(directory);
  if (!fs.existsSync(parent)) fs.mkdirSync(parent, { recursive: true });
  fs.mkdirSync(directory);
  for (const [name, bytes] of Object.entries(files)) {
    fs.writeFileSync(path.join(directory, name), bytes);
  }
  return directory;
}

function main() {
  const [diskPath, outDir] = process.argv.slice(2);
  if (!diskPath || !outDir) {
    console.error("usage: node codegen/tools/port-starwars.mjs <STARWARS.DSK> <output-dir>");
    process.exit(2);
  }
  const { files } = buildFolder(fs.readFileSync(diskPath), readRom());
  const directory = writeFolder(diskPath, outDir, files);
  console.log(`wrote ${directory}`);
  console.log(`disk SHA-256 matches ${DISK_SHA256}`);
  console.log(`on the machine: CD ${FOLDER}    then    BRUN ${PRG_NAME} 0800`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) main();
