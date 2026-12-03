// Build the 3RIC SD-card edition of Spy vs Spy II from its Apple II disk.
//
//   node codegen/tools/port-svs2.mjs <spy_vs_spy2.dsk> <output-dir>
//
// Writes <output-dir>/SVS2/: SVS2.PRG and SVS2.DSK. Copy the folder to the
// card, then at the ROM DOS prompt: CD SVS2, BRUN SVS2.PRG 0800.
// Gzipped images (.dsk.gz) are accepted.
//
// The disk image and the generated folder contain the copyrighted game;
// keep them local. This repository holds only the tool and the glue.
//
// The image this port was written against is the cracked "Spy vs Spy 1 & 2"
// disk (boot sector 01 2C 17 08, Island Caper chosen by the "2" key). The
// loader always takes that path: keyboard only, no copy-protection nibble
// check, no splash wait.

import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { assemble } from "./asm6502.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const patchDir = path.join(root, "codegen", "patches", "svs2");

export const FOLDER = "SVS2";
export const DSK_BYTES = 143360;
export const SD_SECTORS = 280;
export const DISK_SHA256 = "13ac3d113299459ffc139616cec18f10499e5b6ae50b5166d705e71470462b80";
export const BOOT_ID = [0x01, 0x2c, 0x17, 0x08];
export const HDR_ID = [0x00, 0x40, 0x76, 0x29];
// track, sector, address, pages, bank (0 main, 1 bank 1, 2 bank 2, 0x80 = JSR $1F00 after)
export const RUNS = [
  [0x00, 0x07, 0x1f00, 0x01, 0x80],
  [0x03, 0x01, 0xde00, 0x02, 0x02],
  [0x03, 0x0f, 0xde00, 0x0e, 0x01],
  [0x06, 0x0e, 0x4000, 0x29, 0x00],
  [0x09, 0x0e, 0x687a, 0x28, 0x00],
  [0x0c, 0x0e, 0x8fe7, 0x2d, 0x00],
  [0x13, 0x0f, 0x2000, 0x20, 0x00],
];
export const ENTRY = 0x4000;
export const READER = 0x4100;

const sha256 = (b) => crypto.createHash("sha256").update(b).digest("hex");

export function readDisk(bytes) {
  let b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (b[0] === 0x1f && b[1] === 0x8b) b = new Uint8Array(zlib.gunzipSync(b));
  if (b.length !== DSK_BYTES) throw new Error(`not a 140 KB DOS-order disk image (${b.length} bytes)`);
  return b;
}

export function isSvs2Disk(dsk) {
  return BOOT_ID.every((v, i) => dsk[i] === v)
    && HDR_ID.every((v, i) => dsk[(6 * 16 + 0x0f) * 256 + i] === v);
}

/** One logical sector, as the game's reader walks a run (sector 15 wraps). */
export function sectorOffset(track, sector) {
  return (track * 16 + sector) * 256;
}

export function readRom() {
  return new Uint8Array(fs.readFileSync(path.join(root, "emulator", "Data", "badger6502.bin"))).subarray(0, 0x10000);
}

export function sdRoutineSum(rom) {
  let sum = 0;
  for (let a = 0xe141; a <= 0xe279; a++) sum = (sum + rom[a]) & 0xffff;
  return sum;
}

function asmText(bytes) {
  const lines = [];
  for (let i = 0; i < bytes.length; i += 16)
    lines.push("        .byte " + Array.from(bytes.slice(i, i + 16), (b) => "$" + b.toString(16).padStart(2, "0")).join(","));
  return lines.join("\n");
}

const src = (name) => fs.readFileSync(path.join(patchDir, name), "utf8");

export function buildGlue(rom) {
  const shim = assemble(src("shim.s"));
  const s = shim.symbols;
  if (shim.org !== 0x405a) throw new Error("shim org");
  if (s.PAD_END > 0x4100) throw new Error(`pad ends at $${s.PAD_END.toString(16)}, on top of the reader`);
  if (s.READ_PAGES !== 0x4100) throw new Error("reader is not at $4100");
  if (s.SHIM_END > 0x41d8) throw new Error(`shim ends at $${s.SHIM_END.toString(16)}, on top of the sector table`);
  const resident = assemble(src("resident.s"));
  const r = resident.symbols;
  if (resident.org !== 0xcf00 || r.RESIDENT_END > 0xcff0) throw new Error("resident overlaps the disk base at $CFF0");
  const shimLen = s.SHIM_END - shim.org;
  const resLen = r.RESIDENT_END - 0xcf00;
  const loader = assemble(
    `SDSUM = $${sdRoutineSum(rom).toString(16)}\n`
    + `SHIM_LEN = ${shimLen}\nRES_LEN = ${resLen}\n`
    + `PAD_ACTION = $${s.PAD_ACTION.toString(16)}\n`
    + `PAD_ESC = $${s.PAD_ESC.toString(16)}\n`
    + `PAD_DIR = $${s.PAD_DIR.toString(16)}\n`
    + `NMI_ENTRY = $${r.NMI_ENTRY.toString(16)}\n`
    + `IRQ_ENTRY = $${r.IRQ_ENTRY.toString(16)}\n`
    + src("loader.s")
    + `\nshim_image:\n${asmText(shim.bytes.slice(0, shimLen))}\n`
    + `res_image:\n${asmText(resident.bytes.slice(0, resLen))}\n`);
  if (loader.org !== 0x0800) throw new Error("loader org");
  if (loader.symbols.LOADER_END > 0x1f00)
    throw new Error(`loader is ${loader.symbols.LOADER_END - 0x0800} bytes and the $1F00 table builder is loaded there`);
  // FLOAD and the id check use $1E00. The appended images sit in the program.
  if (0x0800 + loader.bytes.length > 0x1e00)
    throw new Error("loader image reaches the $1E00 scratch page");
  return { shim, resident, loader, prg: loader.bytes };
}

export function buildFolder(disk, rom) {
  const dsk = readDisk(disk);
  if (!isSvs2Disk(dsk)) throw new Error("not the Spy vs Spy II disk (boot sector or chunk header differs)");
  const glue = buildGlue(rom);
  return {
    knownRelease: sha256(dsk) === DISK_SHA256,
    files: {
      "SVS2.PRG": glue.prg,
      "SVS2.DSK": dsk,
    },
  };
}

function main() {
  const [image, outDir] = process.argv.slice(2);
  if (!image || !outDir) {
    console.error("usage: node codegen/tools/port-svs2.mjs <spy_vs_spy2.dsk> <output-dir>");
    process.exit(2);
  }
  const { files, knownRelease } = buildFolder(fs.readFileSync(image), readRom());
  const dir = path.join(outDir, FOLDER);
  fs.mkdirSync(dir, { recursive: true });
  for (const [name, bytes] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), bytes);
  console.log(`wrote ${dir}`);
  console.log(knownRelease ? "disk matches this port" : "warning: not the disk this port was written against; the boot sector and chunk header matched");
  console.log("on the machine: CD SVS2    then    BRUN SVS2.PRG 0800");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) main();
