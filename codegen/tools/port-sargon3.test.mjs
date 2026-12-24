// Run after web/build.ps1: node codegen/tools/port-sargon3.test.mjs
//
// Proves the Sargon III glue: the boot image left at JMP $5FFD, the
// loader's contiguous-file check, and the RWTS shim reading and writing
// the disk image. Synthetic disks only, unless SARGON_DSK points at the
// original image - then the real game is booted to its first screen.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { assemble } from "./asm6502.mjs";
import harness from "./harness.cjs";
import { buildSparseFat32 } from "./ultima5/fat32.mjs";
import * as P from "./port-sargon3.mjs";

const rom = P.readRom();
const glue = P.buildGlue(rom);

{
  const dsk = new Uint8Array(P.DSK_BYTES);
  for (let i = 0; i < 35 * 16; i++) dsk[i * 256] = i & 255;
  dsk.set(P.VEC_BYTES, (0 * 16 + 2) * 256 + P.VEC_OFF);
  dsk.set(P.VEC_JMP, (0 * 16 + 2) * 256 + P.VEC_JMP_OFF);
  dsk.set(P.ENTRY_JMP_BYTES, (5 * 16 + 15) * 256 + 0xfd);
  dsk[(9 * 16 + 1) * 256 + 0x15] = P.ENTRY_BYTE;
  const mem = P.loadBoot(dsk);
  assert.equal(mem[0x500], (0 * 16 + 2) & 255, "vector page is logical track 0 sector 2");
  assert.equal(mem[0x5e3], 0xa9);
  assert.equal(mem[0x2000], (2 * 16) & 255, "title is track 2 sector 0");
  assert.equal(mem[0x4000], (4 * 16) & 255, "program is track 4 sector 0");
  assert.equal(mem[0x5ffd], 0x4c, "$5FFD is the last bytes of track 5");
  assert.equal(mem[0x9115], P.ENTRY_BYTE);
  assert.equal(P.isSargonDisk(dsk), true);
  assert.equal(glue.shim.symbols.SHIM_END <= 0xbf00, true);
  assert.equal(glue.loader.symbols.LOADER_END <= 0x2000, true);
  console.log(`PASS boot layout, shim $${glue.shim.symbols.SHIM_END.toString(16)}, loader $${glue.loader.symbols.LOADER_END.toString(16)}`);
}

function sector(t, s) {
  return (t * 16 + s) * 256;
}

function synthDisk(prog) {
  const dsk = new Uint8Array(P.DSK_BYTES);
  dsk.set(P.VEC_BYTES, sector(0, 2) + P.VEC_OFF);
  dsk.set(P.VEC_JMP, sector(0, 2) + P.VEC_JMP_OFF);
  dsk.set(P.ENTRY_JMP_BYTES, sector(5, 15) + 0xfd);
  dsk.set(prog, sector(9, 1) + 0x15);
  dsk[sector(9, 0) + 1] = 0x28;
  dsk[sector(3, 5)] = 0x5a;
  dsk[sector(3, 4)] = 0x11;
  return dsk;
}

function synthProg() {
  const { bytes } = assemble(`
        .org $9115
        cld
        ldy #$E8
        lda #$B7
        sty $48
        sta $49
        lda #3
        ldy #4
        sta ($48),y
        lda #5
        ldy #5
        sta ($48),y
        lda #0
        ldy #8
        sta ($48),y
        lda #$30
        ldy #9
        sta ($48),y
        lda #1
        ldy #$0C
        sta ($48),y
        ldy #$E8
        lda #$B7
        jsr $03D9
        lda $3000
        sta $80
        inc $3000
        lda #2
        ldy #$0C
        sta ($48),y
        ldy #$E8
        lda #$B7
        jsr $03D9
        lda #4
        ldy #5
        sta ($48),y
        lda #1
        ldy #$0C
        sta ($48),y
        ldy #$E8
        lda #$B7
        jsr $03D9
        lda $3000
        sta $84
        lda #5
        ldy #5
        sta ($48),y
        lda #1
        ldy #$0C
        sta ($48),y
        ldy #$E8
        lda #$B7
        jsr $03D9
        lda $3000
        sta $83
        lda #$AA
        sta $82
hang:   bra hang
`);
  if (bytes[0] !== 0xd8) throw new Error("synthetic entry must start with CLD");
  if (bytes.length > 200) throw new Error("synthetic entry spills out of its sector");
  return bytes;
}

async function boot(files, fatOpts = {}, beforeRun) {
  const s = await harness.boot({ sd: buildSparseFat32({ [P.FOLDER]: files }, fatOpts) });
  const vm = s.vm;
  if (beforeRun) beforeRun(vm);
  for (const line of [`CD ${P.FOLDER}\r`, "BRUN SARGON.PRG 0800\r"]) {
    for (const ch of line) {
      vm.keyDown(ch === "\r" ? 13 : ch.charCodeAt(0));
      for (let i = 0; i < 8; i++) vm.run(20000);
    }
    for (let i = 0; i < 80; i++) vm.run(50000);
  }
  return { s, vm };
}

function files() {
  return { "SARGON.PRG": glue.prg, "SARGON.DSK": synthDisk(synthProg()) };
}

{
  const { vm } = await boot(files());
  for (let i = 0; i < 800 && vm.peek(0x82) !== 0xaa; i++) vm.run(50000);
  const serial = vm.drainOutput();
  assert.equal(vm.peek(0x82), 0xaa, `synthetic entry ran (serial ${JSON.stringify(serial.slice(-240))})`);
  assert.equal(vm.peek(0x80), 0x5a, "read T3 S5");
  assert.equal(vm.peek(0x83), 0x5b, "the written byte reads back");
  assert.equal(vm.peek(0x84), 0x11, "the other half of that SD sector is intact");
  assert.equal(vm.peek(0xbd00), 0x08, "shim is the PHP at $BD00");
  assert.equal(vm.peek(0x3d9), 0x4c, "$03D9 is JMP $BD00");
  assert.equal(vm.peek(0x3e3), 0xa9, "$03E3 returns the IOB");
  console.log("PASS loader and shim: read, write, other half, on 512-byte clusters");
}

{
  const { vm } = await boot(files(), { sectorsPerCluster: 8, totalSectors: 600000 });
  for (let i = 0; i < 1200 && vm.peek(0x82) !== 0xaa; i++) vm.run(50000);
  assert.equal(vm.peek(0x82), 0xaa, "4 KB clusters");
  assert.equal(vm.peek(0x80), 0x5a);
  assert.equal(vm.peek(0x83), 0x5b);
  assert.equal(vm.peek(0x84), 0x11);
  console.log("PASS 4 KB clusters");
}

async function expectFail(label, mutate, fatOpts, pattern, beforeRun) {
  const f = files();
  mutate(f);
  const { s, vm } = await boot(f, fatOpts, beforeRun);
  for (let i = 0; i < 400; i++) vm.run(50000);
  const serial = vm.drainOutput() + "\n" + s.textScreen().join("\n");
  assert.match(serial, pattern, `${label}: ${JSON.stringify(serial.slice(-300))}`);
  assert.notEqual(vm.peek(0x82), 0xaa, `${label}: the entry must not run`);
  console.log(`PASS loader refuses: ${label}`);
}

await expectFail("missing disk", (f) => delete f["SARGON.DSK"], {}, /SARGON\.DSK IS MISSING/);
await expectFail("fragmented disk", () => {}, { fragment: ["SARGON.DSK"] }, /SARGON\.DSK IS FRAGMENTED/);
await expectFail("unknown ROM SD routines", () => {}, {}, /NEEDS THE 3RIC ROM/, (vm) => vm.poke(0xe20a, vm.peek(0xe20a) ^ 1));
await expectFail("wrong disk", (f) => { f["SARGON.DSK"][sector(0, 2) + P.VEC_OFF] ^= 0xff; }, {}, /NOT THIS SARGON III/);

if (process.env.SARGON_DSK) {
  const image = P.readDisk(fs.readFileSync(process.env.SARGON_DSK));
  const built = P.buildFolder(image, rom);
  assert.equal(built.knownRelease, true);
  const { s, vm } = await boot(built.files);
  let screen = "";
  for (let i = 0; i < 1500; i++) {
    vm.run(50000);
    screen = s.textScreen().join("\n");
    if (screen.includes("SPRACKLEN")) break;
  }
  assert.match(screen, /SARGON III/, "the title is up");
  assert.match(screen, /SPRACKLEN/);
  assert.doesNotMatch(screen, /A=.*X=.*Y=/, "the game must not drop into the monitor");
  vm.keyDown(0x0e);
  for (let i = 0; i < 200; i++) vm.run(50000);
  screen = s.textScreen().join("\n");
  assert.match(screen, /NEW GAME\?/);
  console.log("PASS original disk: title, then Ctrl-N asks NEW GAME?");
} else {
  console.log("skip original-disk boot (set SARGON_DSK)");
}
