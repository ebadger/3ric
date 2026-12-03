// Run after web/build.ps1: node codegen/tools/port-jungle.test.mjs
//
// Proves the Jungle Hunt glue: the boot sector map, the loader's contiguous
// file checks, and the RWTS shim reading JUNGLE.DSK. Synthetic disks only,
// unless JH_DSK points at the cracked Atarisoft image — then the real game
// is booted to its options screen and started.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { assemble } from "./asm6502.mjs";
import harness from "./harness.cjs";
import { buildSparseFat32 } from "./ultima5/fat32.mjs";
import * as P from "./port-jungle.mjs";

const rom = P.readRom();
const glue = P.buildGlue(rom);
const r = glue.resident.symbols;

{
  assert.equal(P.bootSectors().length, 80);
  const runs = glue.resident.bytes.subarray(r.RUNS - 0xb000, r.RUNS - 0xb000 + 15);
  const expect = [];
  for (const row of P.BOOT_RUNS) expect.push(...row);
  assert.deepEqual([...runs], expect);
  assert.ok(r.RESIDENT_END <= 0xc000);
  assert.ok(r.SHIM > 0xb000 && r.PACE > r.SHIM);
  const dsk = new Uint8Array(P.DSK_BYTES);
  for (let i = 0; i < 35 * 16; i++) dsk[i * 256] = i & 255;
  const mem = P.loadBoot(dsk);
  // Track $21 sector 0 is stored at $2000, then track $1A's last loaded sector replaces it.
  const last = P.bootSectors().filter((s) => s.page === 0x20).at(-1);
  assert.equal(mem[0x2000], (last.track * 16 + last.sector) & 255);
  assert.equal(mem[0x0a00], (0x19 * 16 + 0x0f) & 255);
  assert.equal(mem[0x6000], (0x1b * 16 + 0x0f) & 255);
  assert.equal(mem[0x7800], (0x1c * 16 + 0x07) & 255);
  assert.equal(mem[0x7900], 0, "the following page is not loaded");
  console.log(`PASS boot map, resident $${(r.RESIDENT_END - 0xb000).toString(16)} bytes, shim $${r.SHIM.toString(16)}`);
}

function synthProgram() {
  const { bytes } = assemble(`
        .org $0A00
        lda #3
        sta $0A44
        stz $0A45
        stz $0A48
        lda #$30
        sta $0A49
        lda #1
        sta $0A4C
        lda #$0A
        ldy #$40
        jsr $${r.SHIM.toString(16)}
        lda $3000
        sta $80
        lda #$AA
        sta $81
hang:   bra hang
`);
  if (bytes.length > 0x60) throw new Error("synthetic entry overlaps the signature bytes");
  return bytes;
}

function synthDisk() {
  const mem = new Uint8Array(0x10000);
  mem.set(synthProgram(), 0x0a00);
  const plant = [
    [0x0a67, [0xa6]], [0x0a6c, [0xfa]], [0x0a70, [0x20, 0x6f, 0xfb]],
    [0x0a8e, [0x4c, 0x76, 0x0a]],
    [0x0bd1, [0xad]],
    [0x1d2c, [0x20, 0xb5, 0xb7]],
    [0x2000, [0x11]],
    [0x6000, [0xb9, 0x0e, 0x60]],
    [0x64f9, [0x20, 0x1e, 0xfb]],
    [0x651b, [0x1e]],
    [0x6539, [0xad, 0x61]],
    [0x6544, [0xad]],
    [0x6766, [0xad, 0x00, 0xc0]],
    [0x6769, [0x30]],
    [0x676b, [0x60]],
    [0x69d9, [0xca]],
  ];
  for (const [addr, bytes] of plant) mem.set(bytes, addr);
  const dsk = new Uint8Array(P.DSK_BYTES);
  P.storeBoot(dsk, mem);
  dsk[(3 * 16) * 256] = 0x5a;
  return dsk;
}

async function boot(files, fatOpts = {}, beforeRun) {
  const s = await harness.boot({ sd: buildSparseFat32({ [P.FOLDER]: files }, fatOpts) });
  const vm = s.vm;
  if (beforeRun) beforeRun(vm);
  for (const line of [`CD ${P.FOLDER}\r`, "BRUN JUNGLE.PRG 0800\r"]) {
    for (const ch of line) {
      vm.keyDown(ch === "\r" ? 13 : ch.charCodeAt(0));
      for (let i = 0; i < 8; i++) vm.run(20000);
    }
    for (let i = 0; i < 40; i++) vm.run(50000);
  }
  return { s, vm };
}

{
  const files = { "JUNGLE.PRG": glue.prg, "JUNGLE.DSK": synthDisk() };
  const { vm } = await boot(files);
  for (let i = 0; i < 800 && vm.peek(0x81) !== 0xaa; i++) vm.run(50000);
  const serial = vm.drainOutput();
  assert.equal(vm.peek(0x81), 0xaa, `synthetic entry ran (${JSON.stringify(serial.slice(-300))})`);
  assert.equal(vm.peek(0x80), 0x5a, "shim read track 3 sector 0");
  assert.equal(vm.peek(0x2000), 0x11, "boot sector landed at $2000");
  assert.equal(vm.peek(0x0a70), 0xea, "SETPWRC call was removed");
  assert.equal(vm.peek(0x0a67), 0x00, "reset vector low");
  assert.equal(vm.peek(0x0a6c), 0x0a, "reset vector high");
  assert.equal(vm.peek(0x0a8f), r.PACE & 255, "frame pace patched");
  assert.equal(vm.peek(0x1d2d), r.SHIM & 255, "RWTS call patched");
  assert.equal(vm.peek(0xb000), 0xd8, "resident is in place");
  console.log("PASS loader and shim on 512-byte clusters");
}

{
  const files = { "JUNGLE.PRG": glue.prg, "JUNGLE.DSK": synthDisk() };
  const { vm } = await boot(files, { sectorsPerCluster: 8, totalSectors: 600000 });
  for (let i = 0; i < 800 && vm.peek(0x81) !== 0xaa; i++) vm.run(50000);
  assert.equal(vm.peek(0x81), 0xaa, "4 KB clusters");
  assert.equal(vm.peek(0x80), 0x5a);
  console.log("PASS 4 KB clusters");
}

async function expectFail(label, mutate, fatOpts, pattern, beforeRun) {
  const files = { "JUNGLE.PRG": glue.prg, "JUNGLE.DSK": synthDisk() };
  mutate(files);
  const { s, vm } = await boot(files, fatOpts, beforeRun);
  for (let i = 0; i < 400; i++) vm.run(50000);
  const serial = vm.drainOutput() + "\n" + s.textScreen().join("\n");
  assert.match(serial, pattern, `${label}: ${JSON.stringify(serial.slice(-300))}`);
  assert.notEqual(vm.peek(0x81), 0xaa, `${label}: the entry must not run`);
  console.log(`PASS loader refuses: ${label}`);
}

await expectFail("missing disk", (f) => delete f["JUNGLE.DSK"], {}, /NOFIND/);
await expectFail("fragmented disk", () => {}, { fragment: ["JUNGLE.DSK"] }, /FRAGMENTED/);
await expectFail("unknown ROM SD routines", () => {}, {}, /NEEDS THE 3RIC ROM/, (vm) => vm.poke(0xe20a, vm.peek(0xe20a) ^ 1));
await expectFail("wrong disk", (f) => { f["JUNGLE.DSK"][(0x1b * 16 + 0x0f) * 256] ^= 0xff; }, {}, /NOT THIS JUNGLE HUNT/);

const dskPath = process.env.JH_DSK;
if (!dskPath) {
  console.log("skip real disk (set JH_DSK)");
} else {
  const dsk = P.readDisk(fs.readFileSync(dskPath));
  const built = P.buildFolder(dsk, rom);
  assert.equal(built.knownRelease, true);
  assert.equal(crypto.createHash("sha256").update(P.gameImage(P.loadBoot(dsk))).digest("hex"), P.GAME_SHA256);
  const { s, vm } = await boot(built.files);
  // Graphics mode comes on while the title is still being cleared, and the
  // top rows stay black, so wait until some hi-res byte is actually drawn.
  let drawn = 0;
  for (let i = 0; i < 1200 && drawn === 0; i++) {
    vm.run(50000);
    if (vm.textMode() !== 0) continue;
    for (let a = 0x2000; a < 0x4000; a += 3) drawn |= vm.peek(a);
  }
  assert.ok(drawn !== 0, "hi-res page was drawn");
  let text = "";
  for (let n = 0; n < 40 && !text.includes("OPTIONS"); n++) {
    vm.keyDown(0x20);
    for (let i = 0; i < 20; i++) vm.run(80000);
    text = s.textScreen().join("\n");
  }
  assert.match(text, /JUNGLE HUNT OPTIONS/, `options screen:\n${text}`);
  vm.keyDown(0x20);
  for (let i = 0; i < 80; i++) {
    vm.run(80000);
    if (vm.textMode() === 0) break;
  }
  assert.equal(vm.textMode(), 0, "space starts the game");
  vm.addBreakpoint(0x0a76);
  const marks = [];
  let watched = 0;
  while (marks.length < 4 && watched < 8_000_000) {
    watched += vm.runCycles(8_000_000 - watched);
    if (!(vm.breakpointHit() && vm.pc() === 0x0a76)) break;
    marks.push(watched);
    vm.removeBreakpoint(0x0a76);
    vm.runCycles(1);
    vm.addBreakpoint(0x0a76);
  }
  vm.removeBreakpoint(0x0a76);
  const frame = marks[marks.length - 1] - marks[marks.length - 2];
  assert.ok(frame > 20000 && frame < 400000, `paced frame ${frame} cycles`);
  console.log(`PASS play: options, start, frame ${frame}`);
}
