// Run after web/build.ps1: node codegen/tools/port-clue.test.mjs
//
// Proves the Clue glue: CLUE.SYSTEM comes off the fixed blocks, the block
// shim reads and writes either disk image (a write keeps the other half of
// each SD sector), and the loader refuses a missing, fragmented or wrong
// disk. With CLUE_DISKS pointed at a folder holding the original images, the
// real game is booted through its hires intro.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { assemble } from "./asm6502.mjs";
import harness from "./harness.cjs";
import { buildSparseFat32 } from "./ultima5/fat32.mjs";
import * as P from "./port-clue.mjs";

const rom = P.readRom();
const glue = P.buildGlue(rom);

assert.equal(glue.tramp.symbols.READ_CARD, 0xcfa0);
assert.equal(glue.tramp.symbols.WRITE_CARD, 0xcfba);
assert.ok(glue.tramp.symbols.TRAMP_END <= 0xcff0);
assert.ok(glue.shim.symbols.SHIM_END < 0xf000);
assert.ok(glue.resident.symbols.RESIDENT_END <= 0xcff0);
console.log(`PASS glue: shim $${glue.shim.symbols.SHIM_END.toString(16)}, loader $${glue.loader.symbols.LOADER_END.toString(16)}`);

const stub = assemble(`
        .org $2000
        cld
        ldx #$ff
        txs
        bit $C083
        bit $C083
        jsr $BF00
        .byte $80
        .word pread
        sta $80
        lda $3000
        sta $81
        lda #$5A
        sta $3000
        jsr $BF00
        .byte $81
        .word pwrite
        sta $86
        jsr $BF00
        .byte $80
        .word pread7
        sta $87
        lda $3100
        sta $82
        jsr $BF00
        .byte $80
        .word pread
        lda $3000
        sta $83
        jsr $BF00
        .byte $80
        .word pback
        sta $88
        lda $3200
        sta $84
        lda #$A5
        sta $85
        lda $D370
        sta $89
        bit $C08B
        bit $C08B
        lda $D370
        sta $8A
        lda #0
        tay
        sta $00
        ldx #8
        stx $01
wipe:   sta ($00),y
        iny
        bne wipe
        inc $01
        dex
        bne wipe
        jsr $BF00
        .byte $80
        .word pread
        sta $8B
        lda $3000
        sta $8C
hang:   bra hang
pread:  .byte 3,$60
        .word $3000, 0
pwrite: .byte 3,$60
        .word $3000, 0
pread7: .byte 3,$60
        .word $3100, 7
pback:  .byte 3,$B0
        .word $3200, 0
`).bytes;

function systemImage(patch) {
  const body = new Uint8Array(2560);
  body.set(stub);
  body[0x11b] = 0xc3;
  if (patch) patch(body);
  const disk = new Uint8Array(P.DSK_BYTES);
  P.SYS_BLOCKS.forEach((block, i) => P.writeBlock(disk, block, body.subarray(i * 512, i * 512 + 512)));
  return disk;
}

function frontDisk() {
  const disk = systemImage();
  const b0 = new Uint8Array(512);
  b0[0] = 0x22;
  P.writeBlock(disk, 0, b0);
  const b7 = new Uint8Array(512);
  b7[0] = 0x11;
  P.writeBlock(disk, 7, b7);
  return disk;
}

function backDisk() {
  const disk = new Uint8Array(P.DSK_BYTES);
  const b0 = new Uint8Array(512);
  b0[0] = 0xa5;
  P.writeBlock(disk, 0, b0);
  return disk;
}

async function boot(files, fatOpts = {}, beforeRun) {
  const s = await harness.boot({ sd: buildSparseFat32({ [P.FOLDER]: files }, fatOpts) });
  const vm = s.vm;
  if (beforeRun) beforeRun(vm);
  for (const line of [`CD ${P.FOLDER}\r`, "BRUN CLUE.PRG 0800\r"]) {
    for (const ch of line) {
      vm.keyDown(ch === "\r" ? 13 : ch.charCodeAt(0));
      for (let i = 0; i < 8; i++) vm.run(20000);
    }
    for (let i = 0; i < 80; i++) vm.run(50000);
  }
  return { s, vm };
}

{
  const { vm } = await boot({ "CLUE.PRG": glue.prg, "CLUE1.DSK": frontDisk(), "CLUE2.DSK": backDisk() });
  let saw = false;
  for (let i = 0; i < 800 && vm.peek(0x85) !== 0xa5; i++) vm.run(50000);
  saw = vm.peek(0x85) === 0xa5;
  const serial = vm.drainOutput();
  assert.equal(saw, true, `synthetic CLUE.SYSTEM ran (serial ${JSON.stringify(serial.slice(-300))})`);
  assert.equal(vm.peek(0x80), 0, "READ_BLOCK returned 0");
  assert.equal(vm.peek(0x81), 0x22, "block 0 came from the front disk");
  assert.equal(vm.peek(0x86), 0, "WRITE_BLOCK returned 0");
  assert.equal(vm.peek(0x83), 0x5a, "the written byte reads back");
  assert.equal(vm.peek(0x87), 0, "the follow-up read returned 0");
  assert.equal(vm.peek(0x82), 0x11, "the other half of those SD sectors is intact");
  assert.equal(vm.peek(0x88), 0, "drive 2 read returned 0");
  assert.equal(vm.peek(0x84), 0xa5, "block 0 of drive 2 is the back image");
  assert.equal(vm.peek(0x89), 1, "bank 2 $D370 is 1 when the call returns");
  assert.equal(vm.peek(0x8a), 1, "bank 1 $D370 is 1 when the call returns");
  assert.equal(vm.peek(0x8b), 0, "a read still works after $0800-$0FFF is cleared");
  assert.equal(vm.peek(0x8c), 0x5a, "the cleared range was not the trampoline");
  console.log("PASS loader and shim: both disks, read-modify-write");
}

{
  const files = { "CLUE.PRG": glue.prg, "CLUE1.DSK": frontDisk(), "CLUE2.DSK": backDisk() };
  const { vm } = await boot(files, { sectorsPerCluster: 8, totalSectors: 600000 });
  for (let i = 0; i < 800 && vm.peek(0x85) !== 0xa5; i++) vm.run(50000);
  assert.equal(vm.peek(0x85), 0xa5, "4 KB clusters");
  assert.equal(vm.peek(0x83), 0x5a);
  assert.equal(vm.peek(0x82), 0x11);
  console.log("PASS 4 KB clusters");
}

async function expectFail(label, mutate, fatOpts, pattern, beforeRun) {
  const files = { "CLUE.PRG": glue.prg, "CLUE1.DSK": frontDisk(), "CLUE2.DSK": backDisk() };
  mutate(files);
  const { s, vm } = await boot(files, fatOpts, beforeRun);
  for (let i = 0; i < 400; i++) vm.run(50000);
  const serial = vm.drainOutput() + "\n" + s.textScreen().join("\n");
  assert.match(serial, pattern, `${label}: ${JSON.stringify(serial.slice(-240))}`);
  assert.notEqual(vm.peek(0x85), 0xa5, `${label}: the entry must not run`);
  console.log(`PASS loader refuses: ${label}`);
}

await expectFail("missing drive 2", (f) => delete f["CLUE2.DSK"], {}, /CLUE2\.DSK IS MISSING/);
await expectFail("fragmented program disk", () => {}, { fragment: ["CLUE1.DSK"] }, /CLUE1\.DSK IS FRAGMENTED/);
await expectFail("unknown ROM SD routines", () => {}, {}, /NEEDS THE 3RIC ROM/, (vm) => vm.poke(0xe20a, vm.peek(0xe20a) ^ 1));
await expectFail("wrong program disk", (f) => {
  const body = P.readBlock(f["CLUE1.DSK"], P.SYS_BLOCKS[0]);
  body[0x11b] ^= 0xff;
  P.writeBlock(f["CLUE1.DSK"], P.SYS_BLOCKS[0], body);
}, {}, /NOT THIS CLUE/);

if (process.env.CLUE_DISKS) {
  const dir = process.env.CLUE_DISKS;
  const images = fs.readdirSync(dir).map((n) => path.join(dir, n)).filter((p) => fs.statSync(p).isFile())
    .map((p) => { try { return P.readDisk(fs.readFileSync(p)); } catch { return null; } }).filter(Boolean);
  const front = images.find((d) => P.identifyDisk(d) === "front");
  const back = images.find((d) => P.identifyDisk(d) === "back");
  assert.ok(front && back, "CLUE_DISKS holds the program disk and the drive-2 disk");
  const built = P.buildFolder(front, back, rom);
  assert.equal(built.knownRelease, true, "the disks are the release this port was written against");
  const { s, vm } = await boot(built.files);
  let text = "";
  for (let i = 0; i < 4000 && vm.peek(0x0800) !== 0xa2; i++) vm.run(50000);
  assert.equal(vm.peek(0x0800), 0xa2, "the intro relocated its main loop to $0800");
  assert.equal(vm.peek(0x0801), 0x40);
  vm.writeBus(0xc083, 0);
  vm.writeBus(0xc083, 0);
  assert.notEqual(vm.peekMapped(0xd000), 0, "bank 2 received the $A000 copy");
  vm.keyDown(0x20);
  for (let i = 0; i < 800; i++) {
    vm.run(50000);
    text = s.textScreen().join("\n");
    if (vm.pc() >= 0x0800 && vm.pc() < 0x0f00) break;
  }
  assert.ok(vm.pc() >= 0x0800 && vm.pc() < 0x0f00, `a key reached the relocated main (pc $${vm.pc().toString(16)})`);
  vm.addBreakpoint(0xa4de);
  for (let i = 0; i < 400 && !vm.breakpointHit(); i++) vm.run(200000);
  assert.equal(vm.pc(), 0xa4de, "the new-game menu is up");
  vm.clearBreakpoints();
  vm.addBreakpoint(0xd8a7);
  vm.step();
  for (let i = 0; i < 40 && !vm.breakpointHit(); i++) vm.run(200000);
  vm.keyDown(13);
  vm.clearBreakpoints();
  vm.addBreakpoint(0xb040);
  vm.step();
  for (let i = 0; i < 80 && !vm.breakpointHit(); i++) vm.run(200000);
  assert.equal(vm.pc(), 0xb040, `Start New Game loaded the next module (pc $${vm.pc().toString(16)})`);
  console.log(`PASS original disks: intro relocated, new game reached $${vm.pc().toString(16)}`);
  if (text.trim()) console.log(text.split("\n").filter((l) => l.trim()).slice(0, 8).join("\n"));
}
