// Build the 3RIC SD-card edition of Sargon III from its Apple II disk.
//
//   node codegen/tools/port-sargon3.mjs <sargon_iii.dsk> <output-dir>
//
// Writes <output-dir>/SARGON/: SARGON.PRG and SARGON.DSK (the original
// image, unchanged). Copy the folder to the card, then at the ROM DOS
// prompt: CD SARGON, BRUN SARGON.PRG 0800.
// Gzipped images (.dsk.gz) are accepted. A 3-byte trailer past the
// 143,360-byte DOS image is ignored.
//
// The disk image and the generated folder contain the copyrighted game;
// keep them local. This repository holds only the tool and the glue.

import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { assemble } from "./asm6502.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const patchDir = path.join(root, "codegen", "patches", "sargon3");

export const FOLDER = "SARGON";
export const DSK_BYTES = 143360;
export const SD_SECTORS = 280;
// SHA-256 of the 140 KB image. The copy in the apple-ii disk collection is
// this image plus a 3-byte trailer.
export const DISK_SHA256 = "642d2188938e34bf7294c1ee8e39f22467a37e430571b43726707879d63346af";
// Logical sector 2, copied to $0300 by the boot: JMP $BD00 at $03D9 and
// LDA #$B7 / LDY #$E8 / RTS at $03E3 (the IOB at $B7E8).
export const VEC_OFF = 0xe3;
export const VEC_BYTES = [0xa9, 0xb7, 0xa0, 0xe8, 0x60];
export const VEC_JMP = [0x4c, 0x00, 0xbd];
export const VEC_JMP_OFF = 0xd9;
// Tracks 4-11 land at $4000. $5FFD is JMP $9115; $9115 is CLD.
export const ENTRY_JMP = 0x5ffd;
export const ENTRY_JMP_BYTES = [0x4c, 0x15, 0x91];
export const ENTRY = 0x9115;
export const ENTRY_BYTE = 0xd8;

const sha256 = (b) => crypto.createHash("sha256").update(b).digest("hex");

export function readDisk(bytes) {
  let b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (b[0] === 0x1f && b[1] === 0x8b) b = new Uint8Array(zlib.gunzipSync(b));
  if (b.length === DSK_BYTES + 3) b = b.subarray(0, DSK_BYTES);
  if (b.length !== DSK_BYTES) throw new Error(`not a 140 KB DOS-order disk image (${b.length} bytes)`);
  return b;
}

function sectorOff(track, sector) {
  return (track * 16 + sector) * 256;
}

/** The vector page the boot copies onto $0300. */
export function vectorPage(dsk) {
  return dsk.subarray(sectorOff(0, 2), sectorOff(0, 2) + 256);
}

/**
 * Memory as the boot leaves it at JMP $5FFD: track 0 sector 2 at $0500,
 * tracks 2-3 at $2000, tracks 4-11 at $4000. Logical sector order.
 */
export function loadBoot(dsk) {
  const mem = new Uint8Array(0x10000);
  mem.set(dsk.subarray(sectorOff(0, 2), sectorOff(0, 3)), 0x500);
  for (let s = 0; s < 32; s++) {
    const track = 2 + (s >> 4);
    const sec = s & 15;
    mem.set(dsk.subarray(sectorOff(track, sec), sectorOff(track, sec) + 256), 0x2000 + s * 256);
  }
  for (let s = 0; s < 128; s++) {
    const track = 4 + (s >> 4);
    const sec = s & 15;
    mem.set(dsk.subarray(sectorOff(track, sec), sectorOff(track, sec) + 256), 0x4000 + s * 256);
  }
  return mem;
}

export function isSargonDisk(dsk) {
  const page = vectorPage(dsk);
  for (let i = 0; i < VEC_BYTES.length; i++) if (page[VEC_OFF + i] !== VEC_BYTES[i]) return false;
  for (let i = 0; i < VEC_JMP.length; i++) if (page[VEC_JMP_OFF + i] !== VEC_JMP[i]) return false;
  const mem = loadBoot(dsk);
  for (let i = 0; i < ENTRY_JMP_BYTES.length; i++) if (mem[ENTRY_JMP + i] !== ENTRY_JMP_BYTES[i]) return false;
  return mem[ENTRY] === ENTRY_BYTE;
}

export function readRom() {
  return new Uint8Array(fs.readFileSync(path.join(root, "emulator", "Data", "badger6502.bin"))).subarray(0, 0x10000);
}

/** Sum of the ROM bytes $E141-$E279 (the SD byte and sector routines). */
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

/** Assemble the RWTS shim and the loader. */
export function buildGlue(rom) {
  const shim = assemble(src("shim.s"));
  const s = shim.symbols;
  if (shim.org !== 0xbd00 || s.SHIM_ENTRY !== 0xbd00) throw new Error("shim org");
  const shimLen = s.SHIM_END - 0xbd00;
  if (shimLen <= 256 || shimLen > 512) throw new Error(`shim length ${shimLen} is outside the loader's two-page copy`);
  const loader = assemble(
    `SDSUM = $${sdRoutineSum(rom).toString(16)}\nSHIM_REST = ${shimLen - 256}\n`
    + src("loader.s")
    + `\nshim_image:\n${asmText(shim.bytes.slice(0, shimLen))}\nloader_end:\n`);
  if (loader.org !== 0x0800) throw new Error("loader org");
  if (loader.symbols.LOADER_END > 0x2000)
    throw new Error(`loader is ${loader.symbols.LOADER_END - 0x0800} bytes and the boot load writes $2000`);
  return { shim, loader, prg: loader.bytes };
}

/**
 * The program disk. Returns the card folder's files. knownRelease is
 * false when the signatures match but the image is not the one this
 * port was written against.
 */
export function buildFolder(disk, rom) {
  const image = readDisk(disk);
  if (!isSargonDisk(image)) throw new Error("not the Sargon III disk this port was written against");
  const glue = buildGlue(rom);
  return {
    knownRelease: sha256(image) === DISK_SHA256,
    files: {
      "SARGON.PRG": glue.prg,
      "SARGON.DSK": image,
    },
  };
}

function main() {
  const [diskPath, outDir] = process.argv.slice(2);
  if (!diskPath || !outDir) {
    console.error("usage: node codegen/tools/port-sargon3.mjs <sargon_iii.dsk> <output-dir>");
    process.exit(2);
  }
  const { files, knownRelease } = buildFolder(fs.readFileSync(diskPath), readRom());
  const dir = path.join(outDir, FOLDER);
  fs.mkdirSync(dir, { recursive: true });
  for (const [name, bytes] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), bytes);
  console.log(`wrote ${dir}`);
  console.log(knownRelease ? "disk matches this port" : "warning: signatures matched but the image is not the one this port was written against");
  console.log("on the machine: CD SARGON    then    BRUN SARGON.PRG 0800");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) main();
