// Build the 3RIC SD-card edition of Conan from its two Apple II disks.
//
//   node codegen/tools/port-conan.mjs <CONAN1.DSK> <CONAN2.DSK> <output-dir>
//
// Either order. Writes <output-dir>/CONAN/: CONAN.PRG, CONAN1.DSK (the
// program side) and CONAN2.DSK (the other side). Copy the folder to the
// card, then at the ROM DOS prompt: CD CONAN, BRUN CONAN.PRG 0800.
// Gzipped images (.dsk.gz) are accepted. An empty file is rejected.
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
const patchDir = path.join(root, "codegen", "patches", "conan");

export const FOLDER = "CONAN";
export const DSK_BYTES = 143360;
export const SD_SECTORS = 280;
// The cracked program side next to the empty conan1.dsk.gz, and side 2
// (conan2.dsk.gz, identical to Conancracked2.dsk).
export const PROGRAM_SHA256 = "5657a9c589f9ae7e433f1d4bd9c9055e6eae20714f7c6d009d67b999797cd0c8";
export const SIDE_SHA256 = "3a8dc927d397a2a89555bae69bad91bcc8f8ac4338d500ce3b91d513bd34af0e";
// Track 0 sector 1, the first stage the boot leaves at $B700.
export const STAGE_SIG = [0x8e, 0x8d, 0xb7];

const sha256 = (b) => crypto.createHash("sha256").update(b).digest("hex");

export function readDisk(bytes) {
  let b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (b.length === 0) throw new Error("disk image is empty");
  if (b[0] === 0x1f && b[1] === 0x8b) b = new Uint8Array(zlib.gunzipSync(b));
  if (b.length !== DSK_BYTES) throw new Error(`not a 140 KB DOS-order disk image (${b.length} bytes)`);
  return b;
}

/** "program", "side" or null. */
export function identifyDisk(dsk) {
  if (dsk[0] === 0x01 && dsk[1] === 0xa5 && dsk[2] === 0x27
      && dsk[0x100] === STAGE_SIG[0] && dsk[0x101] === STAGE_SIG[1] && dsk[0x102] === STAGE_SIG[2])
    return "program";
  if (dsk[0] === 0x01 && dsk[1] === 0x2c && dsk[2] === 0x10 && dsk[3] === 0xc0) return "side";
  return null;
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

/** Assemble the shim and the loader. */
export function buildGlue(rom) {
  const shim = assemble(src("shim.s"));
  const s = shim.symbols;
  if (shim.org !== 0xbd00 || s.SHIM_ENTRY !== 0xbd00) throw new Error("shim org");
  const shimLen = s.SHIM_END - 0xbd00;
  if (shimLen < 16 || shimLen > 255) throw new Error(`shim is ${shimLen} bytes; it has to fit in $BD00-$BDFF`);
  if (s.FLIP_WAIT !== 0xbe00) throw new Error("flip wait is not at $BE00");
  const flipOff = s.FLIP_WAIT - 0xbd00;
  const flipLen = s.FLIP_END - s.FLIP_WAIT;
  if (flipLen < 8 || flipLen > 64) throw new Error(`flip wait is ${flipLen} bytes`);
  const loader = assemble(
    `SDSUM = $${sdRoutineSum(rom).toString(16)}\nSHIM_LEN = ${shimLen}\nFLIP_LEN = ${flipLen}\n`
    + src("loader.s")
    + `\nshim_image:\n${asmText(shim.bytes.slice(0, shimLen))}\n`
    + `flip_image:\n${asmText(shim.bytes.slice(flipOff, flipOff + flipLen))}\nloader_end:\n`);
  if (loader.org !== 0x0800) throw new Error("loader org");
  if (loader.symbols.LOADER_END > 0xb700)
    throw new Error(`loader reaches $${loader.symbols.LOADER_END.toString(16)}, into the first stage`);
  return { shim, loader, prg: loader.bytes };
}

/**
 * Program and side images, in either order. Returns the card folder's
 * files. knownRelease is false when the bytes are not the images this
 * port was written against; a program disk is still accepted when track 0
 * sector 1 starts with the first-stage signature.
 */
export function buildFolder(diskA, diskB, rom) {
  const a = readDisk(diskA), b = readDisk(diskB);
  const idA = identifyDisk(a), idB = identifyDisk(b);
  if (idA === idB || (idA !== "program" && idB !== "program") || (idA !== "side" && idB !== "side"))
    throw new Error("need the Conan program disk and the other side");
  const program = idA === "program" ? a : b;
  const side = idA === "side" ? a : b;
  const glue = buildGlue(rom);
  // $89E7 is the picture prompt after the title. On a real Apple the player
  // flips the disk there; the same drive number then reads the other side.
  const prompt = (0x0d * 16 + 9) * 256 + 0xe7;
  const wait = [0xad, 0x00, 0xc0, 0x10, 0xfb, 0xad, 0x10, 0xc0];
  const knownRelease = sha256(program) === PROGRAM_SHA256 && sha256(side) === SIDE_SHA256;
  const patched = Buffer.from(program);
  if (wait.every((b, i) => patched[prompt + i] === b)) {
    patched[prompt] = 0x20;
    patched[prompt + 1] = 0x00;
    patched[prompt + 2] = 0xbe;
    for (let i = 3; i < wait.length; i++) patched[prompt + i] = 0xea;
  }
  // $037B starts positive, and $1CC0 then returns without reading the stick.
  // The page copied to $0300 is track 4 sector 0; $7B of it is that flag.
  const joyFlag = (4 * 16) * 256 + 0x7b;
  if (patched[joyFlag] === 0x01) patched[joyFlag] = 0xff;
  const s = glue.shim.symbols;
  const jsr = (addr) => [0x20, addr & 0xff, addr >> 8];
  // Drop the keyboard-mode bypass and strobe $C070 on the way into the reader.
  const gateN = replaceAll(patched, [0xae, 0x7b, 0x03, 0x10, 0xfa], [0x2c, 0x70, 0xc0, 0xea, 0xea]);
  // Every button-0 load strobes $C070 first. The adapter updates both buttons
  // on that read, so the $C062 load a few bytes later sees the new latch.
  const xN = replaceAll(patched, [0xae, 0x61, 0xc0, 0x30], [...jsr(s.JOY_X), 0x30]);
  const aN = replaceAll(patched, [0xad, 0x61, 0xc0, 0x10], [...jsr(s.JOY_A), 0x10]);
  const yN = replaceAll(patched, [0xac, 0x61, 0xc0, 0x10], [...jsr(s.JOY_Y), 0x10]);
  const sidePatched = Buffer.from(side);
  const sideN = replaceAll(sidePatched, [0xac, 0x61, 0xc0, 0x10], [...jsr(s.JOY_Y), 0x10]);
  if (knownRelease && (gateN !== 1 || xN !== 2 || aN !== 3 || yN !== 2 || sideN !== 1 || patched[joyFlag] !== 0xff))
    throw new Error(`joystick patch counts gate=${gateN} x=${xN} a=${aN} y=${yN} side=${sideN}`);
  return {
    knownRelease,
    files: {
      "CONAN.PRG": glue.prg,
      "CONAN1.DSK": patched,
      "CONAN2.DSK": sidePatched,
    },
  };
}

function replaceAll(buf, from, to) {
  if (from.length !== to.length) throw new Error("patch length");
  let n = 0;
  for (let i = 0; i <= buf.length - from.length; i++) {
    if (from.every((b, k) => buf[i + k] === b)) {
      for (let k = 0; k < to.length; k++) buf[i + k] = to[k];
      n++;
      i += from.length - 1;
    }
  }
  return n;
}

function main() {
  const [p1, p2, outDir] = process.argv.slice(2);
  if (!p1 || !p2 || !outDir) {
    console.error("usage: node codegen/tools/port-conan.mjs <CONAN1.DSK> <CONAN2.DSK> <output-dir>");
    process.exit(2);
  }
  const { files, knownRelease } = buildFolder(fs.readFileSync(p1), fs.readFileSync(p2), readRom());
  const dir = path.join(outDir, FOLDER);
  fs.mkdirSync(dir, { recursive: true });
  for (const [name, bytes] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), bytes);
  console.log(`wrote ${dir}`);
  console.log(knownRelease ? "both disks match this port" : "warning: not the disks this port was written against; the first stage matched");
  console.log("on the machine: CD CONAN    then    BRUN CONAN.PRG 0800");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) main();
