// Build the 3RIC SD-card edition of Chessmaster 2000 from its two Apple II disks.
//
//   node codegen/tools/port-cm2k.mjs <CM2K1.DSK> <CM2K2.DSK> <output-dir>
//
// Either order. Writes <output-dir>/CM2K/: CM2K.PRG, CM2K1.DSK (the program
// disk) and CM2K2.DSK (the games disk). Copy the folder to the card, then
// at the ROM DOS prompt: CD CM2K, BRUN CM2K.PRG 0800.
// Gzipped images (.dsk.gz) are accepted.
//
// The disk images and the generated folder contain the copyrighted game;
// keep them local. This repository holds only the tool and the glue.

import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { assemble } from "./asm6502.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const patchDir = path.join(root, "codegen", "patches", "cm2k");

export const FOLDER = "CM2K";
export const DSK_BYTES = 143360;
export const SD_SECTORS = 280;             // 512-byte sectors in one disk image
export const PROGRAM_SHA256 = "2a986b6d490af7345008e99568c6b8ad76ae8539934acf5827f2ae81223677fd";
export const GAMES_SHA256 = "7214ebd08fd140eef017264460abf740515233d1a2b8fabe7795d02d4cc4aee6";
// The fast loader's three runs, after it subtracts 2 from every track byte:
// 10 pages at $1600, 32 pages at $2000, 115 pages at $4000. Logical sectors
// are stored from 15 down to 0.
export const BOOT_CHUNKS = [[3, 0x0a, 0x16], [0x0f, 0x20, 0x20], [6, 0x73, 0x40]];
export const PROMPT = 0x8f9c;               // JSR $7A08, the insert-disk key wait
export const PROMPT_BEFORE = [0x20, 0x08, 0x7a];
export const ENTRY = 0x4000;

const sha256 = (b) => crypto.createHash("sha256").update(b).digest("hex");

export function readDisk(bytes) {
  let b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (b[0] === 0x1f && b[1] === 0x8b) b = new Uint8Array(zlib.gunzipSync(b));
  if (b.length !== DSK_BYTES) throw new Error(`not a 140 KB DOS-order disk image (${b.length} bytes)`);
  return b;
}

/** "program", "games" or null. */
export function identifyDisk(dsk) {
  if (dsk[0] === 0x01 && dsk[1] === 0xac && dsk[2] === 0x00 && dsk[3] === 0x08) return "program";
  if (dsk[0x22000] === 0xc3 && dsk[0x22001] === 0xc7 && dsk[0x22002] === 0xb1) return "games";
  return null;
}

/** Memory as the program disk's boot leaves it at JMP $4000. */
export function loadBoot(dsk) {
  const mem = new Uint8Array(0x10000);
  for (const [track0, count, page0] of BOOT_CHUNKS) {
    let track = track0, sec = 15, page = page0, left = count;
    while (left > 0) {
      const off = (track * 16 + sec) * 256;
      mem.set(dsk.subarray(off, off + 256), page * 256);
      page += 1;
      left -= 1;
      sec -= 1;
      if (sec < 0) { sec = 15; track += 1; }
    }
  }
  return mem;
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

/** Assemble the shim, the NMI forwarder and the loader. */
export function buildGlue(rom) {
  const shim = assemble(src("shim.s"));
  const s = shim.symbols;
  if (shim.org !== 0x1c00 || s.SHIM_ENTRY !== 0x1c00) throw new Error("shim org");
  if (s.SHIM_END > 0x1fed) throw new Error(`shim ends at $${s.SHIM_END.toString(16)}, on top of the IOB at $1FED`);
  const resident = assemble(src("resident.s"));
  const r = resident.symbols;
  if (resident.org !== 0xcf00 || r.RESIDENT_END > 0xcff0) throw new Error("resident overlaps the disk state at $CFF0");
  const shimLen = s.SHIM_END - 0x1c00;
  const resLen = r.RESIDENT_END - 0xcf00;
  if (shimLen <= 256 || shimLen > 512) throw new Error(`shim length ${shimLen} is outside the loader's two-page copy`);
  if (resLen > 255) throw new Error(`resident length ${resLen} does not fit one page`);
  const loader = assemble(
    `SDSUM = $${sdRoutineSum(rom).toString(16)}\nTOGGLE = $${s.TOGGLE.toString(16)}\n`
    + `NMI_ENTRY = $${r.NMI_ENTRY.toString(16)}\nIRQ_ENTRY = $${r.IRQ_ENTRY.toString(16)}\n`
    + `SHIM_REST = ${shimLen - 256}\nRES_LEN = ${resLen}\n`
    + src("loader.s")
    + `\nshim_image:\n${asmText(shim.bytes.slice(0, shimLen))}\n`
    + `res_image:\n${asmText(resident.bytes.slice(0, resLen))}\nloader_end:\n`);
  if (loader.org !== 0x0800) throw new Error("loader org");
  if (loader.symbols.LOADER_END > 0x1600)
    throw new Error(`loader is ${loader.symbols.LOADER_END - 0x0800} bytes and the boot load writes $1600`);
  return { shim, resident, loader, prg: loader.bytes };
}

/**
 * Program and games images, in either order. Returns the card folder's
 * files. A program disk whose patch site matches is accepted; knownRelease
 * is false when it is not the image this port was written against.
 */
export function buildFolder(diskA, diskB, rom) {
  const a = readDisk(diskA), b = readDisk(diskB);
  const idA = identifyDisk(a), idB = identifyDisk(b);
  if (idA === idB || (idA !== "program" && idB !== "program") || (idA !== "games" && idB !== "games"))
    throw new Error("need the Chessmaster program disk and the games disk");
  const program = idA === "program" ? a : b;
  const games = idA === "games" ? a : b;
  const mem = loadBoot(program);
  for (let i = 0; i < PROMPT_BEFORE.length; i++) {
    if (mem[PROMPT + i] !== PROMPT_BEFORE[i])
      throw new Error(`program disk: unexpected bytes at $${PROMPT.toString(16)} (different release?)`);
  }
  if (mem[ENTRY] !== 0xa2) throw new Error("program disk: $4000 is not the Chessmaster entry");
  const glue = buildGlue(rom);
  return {
    knownRelease: sha256(program) === PROGRAM_SHA256 && sha256(games) === GAMES_SHA256,
    files: {
      "CM2K.PRG": glue.prg,
      "CM2K1.DSK": program,
      "CM2K2.DSK": games,
    },
  };
}

function main() {
  const [p1, p2, outDir] = process.argv.slice(2);
  if (!p1 || !p2 || !outDir) {
    console.error("usage: node codegen/tools/port-cm2k.mjs <CM2K1.DSK> <CM2K2.DSK> <output-dir>");
    process.exit(2);
  }
  const { files, knownRelease } = buildFolder(fs.readFileSync(p1), fs.readFileSync(p2), readRom());
  const dir = path.join(outDir, FOLDER);
  fs.mkdirSync(dir, { recursive: true });
  for (const [name, bytes] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), bytes);
  console.log(`wrote ${dir}`);
  console.log(knownRelease ? "program and games disks match this port" : "warning: not the disks this port was written against; the prompt patch matched");
  console.log("on the machine: CD CM2K    then    BRUN CM2K.PRG 0800");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) main();
