// Build the 3RIC edition of Battlezone from its packed Apple IIGS PRG.
//
//   node codegen/tools/port-bzone.mjs <bzon0800.prg> <BZON.PRG>
//
// bzon0800.prg is the raw image that BRUNs at $0800 on a IIGS. The first
// page is a 65816 expander: it copies itself into bank 1 and expands a
// one-byte run-length code ($92, count, byte; a count of 0 means 256)
// into bank 0 at $080B-$BFFF. That image is the 48K Apple II game. 3RIC
// has no bank 1, so the expander is applied here and the result is a
// plain 65C02 program:
//
//     BRUN BZON.PRG 0800
//
// The game bytes stay in the PRG you build locally; this repository does
// not contain them.
//
// The stub at $0800 clears the ROM keyboard-NMI nest ($CAFE) and turns the
// BASIC overlay off before the game copies its hi-res page up to $8000,
// which includes RAM under the overlay at $9000. JSR $FB6F is a nop: on
// the Apple II monitor that sets the reset power-up byte, and on this ROM
// $FB6F is in the middle of a multiply. The boot paddle probe is replaced
// with "keyboard". An open 3RIC paddle reads as a mid-scale count, which
// this game treats as a joystick and will steer from. Press J on the
// options screen to run the original probe.
//
// Return starts. Space opens options. A drives forward, Z reverses, Left
// and Right turn, Space fires, Esc pauses. Ctrl-Q leaves the game.

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

export const LOAD_ADDR = 0x0800;
export const IMAGE_SIZE = 0xb800; // $0800-$BFFF
export const INPUT_SHA256 = "6a93de8e55b202e5a9206e45d6250e2f18e048b0ee56b06abab57c36ab5f12d0";
export const IMAGE_SHA256 = "404c1548f50915270e1214537d41fe9e588a36ae8bf18450885509ec4aa7864c";

const sha256 = (b) => crypto.createHash("sha256").update(b).digest("hex");

const byteAt = (file, addr) => {
  const off = addr - LOAD_ADDR;
  return off >= 0 && off < file.length ? file[off] : 0;
};

/**
 * Expand the GS stub's stream. `file` is the PRG as loaded at $0800.
 * Bytes past the file read as 0, which is what a fresh RAM load does.
 * Returns the $0800-$BFFF image, with $0800-$080A still zero.
 */
export function unpack(file) {
  const mem = new Uint8Array(0x10000);
  let x = 0;
  let page = 0x09;
  let destPage = 0x08;
  let y = 0x0b;
  const read = () => byteAt(file, (page << 8) | x);
  const advance = () => {
    x = (x + 1) & 255;
    if (x === 0) page += 1;
  };
  for (;;) {
    let value = read();
    advance();
    let count = 1;
    if (value === 0x92) {
      count = read();
      advance();
      if (count === 0) count = 256;
      value = read();
      advance();
    }
    let done = false;
    for (let i = 0; i < count; i++) {
      mem[(destPage << 8) | y] = value;
      y = (y + 1) & 255;
      if (y === 0) {
        destPage += 1;
        if (destPage === 0xc0) {
          done = true;
          break;
        }
      }
    }
    if (done) break;
  }
  return mem.subarray(LOAD_ADDR, LOAD_ADDR + IMAGE_SIZE);
}

function expect(image, addr, bytes, why) {
  const off = addr - LOAD_ADDR;
  for (let i = 0; i < bytes.length; i++) {
    if (image[off + i] !== bytes[i]) {
      throw new Error(`unexpected bytes at $${addr.toString(16)} (${why})`);
    }
  }
}

/** Stub, power-up nop, and keyboard-at-boot patch. `image` is unpacked. */
export function buildPrg(image) {
  if (image.length !== IMAGE_SIZE) throw new Error("image size");
  if (sha256(image) !== IMAGE_SHA256) {
    throw new Error(`unpacked image SHA-256 ${sha256(image)} is not the Battlezone this port was written against`);
  }
  const prg = new Uint8Array(image);
  expect(prg, 0x080b, [0xa2, 0x20, 0x4c, 0xe0, 0x3f], "entry");
  expect(prg, 0x081a, [0x20, 0x6f, 0xfb], "reset power-up call");
  expect(prg, 0x0846, [0x20, 0x04, 0x68], "boot paddle probe");
  expect(prg, 0x0863, [0x02, 0xbb, 0x5a, 0x30, 0x5f, 0xee], "dead init bytes");
  // STZ $CAFE / BIT $C007 / JMP $080B
  prg.set([0x9c, 0xfe, 0xca, 0x2c, 0x07, 0xc0, 0x4c, 0x0b, 0x08], 0);
  prg.set([0xea, 0xea, 0xea], 0x081a - LOAD_ADDR);
  // JSR $0863, and at $0863: LDA #0 / STA $6803 / RTS
  prg.set([0x20, 0x63, 0x08], 0x0846 - LOAD_ADDR);
  prg.set([0xa9, 0x00, 0x8d, 0x03, 0x68, 0x60], 0x0863 - LOAD_ADDR);
  return prg;
}

export function convert(file) {
  const src = file instanceof Uint8Array ? file : new Uint8Array(file);
  if (sha256(src) !== INPUT_SHA256) {
    throw new Error(`input SHA-256 ${sha256(src)} is not bzon0800.prg`);
  }
  if (src[0] !== 0x4c || src[1] !== 0x86 || src[2] !== 0x08) {
    throw new Error("input does not start with the GS expander");
  }
  return buildPrg(unpack(src));
}

function main() {
  const [, , inPath, outPath] = process.argv;
  if (!inPath || !outPath) {
    console.error("usage: node codegen/tools/port-bzone.mjs <bzon0800.prg> <BZON.PRG>");
    process.exit(2);
  }
  const prg = convert(fs.readFileSync(inPath));
  fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
  fs.writeFileSync(outPath, prg);
  console.log(`wrote ${prg.length} bytes to ${outPath}`);
  console.log("on the machine: BRUN BZON.PRG 0800");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) main();
