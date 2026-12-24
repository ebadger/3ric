// Run after web/build.ps1: node codegen/tools/port-cm2k.test.mjs
//
// Proves the Chessmaster 2000 glue: the boot image the fast loader leaves at
// JMP $4000, the loader's contiguous-file checks, and the RWTS shim reading
// and writing either disk image. Synthetic disks only, unless CM2K_DISKS
// points at a folder with the original program and games disks - then the
// real game is booted to its first prompt.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { assemble } from "./asm6502.mjs";
import harness from "./harness.cjs";
import { buildSparseFat32 } from "./ultima5/fat32.mjs";
import * as P from "./port-cm2k.mjs";

const rom = P.readRom();
const glue = P.buildGlue(rom);

{
  const dsk = new Uint8Array(P.DSK_BYTES);
  for (let i = 0; i < 35 * 16; i++) dsk[i * 256] = i & 255;
  dsk[(10 * 16) * 256 + 0x9c] = 0x20;
  const mem = P.loadBoot(dsk);
  assert.equal(mem[0x1600], (3 * 16 + 15) & 255, "first page at $1600 is track 3 sector 15");
  assert.equal(mem[0x2000], (15 * 16 + 15) & 255, "first page at $2000 is track 15 sector 15");
  assert.equal(mem[0x4000], (6 * 16 + 15) & 255, "first page at $4000 is track 6 sector 15");
  // 10 pages from track 3: sectors 15..6, so sector 5 is not in the image.
  assert.equal(mem[0x1600 + 9 * 256], (3 * 16 + 6) & 255);
  assert.equal(mem[0x8f00], (10 * 16) & 255, "$8F00 is track 10 sector 0");
  assert.equal(mem[0x8f9c], 0x20, "$8F9C is byte $9C of that sector");
  assert.equal(glue.shim.symbols.SHIM_END <= 0x1fed, true);
  assert.equal(glue.loader.symbols.LOADER_END <= 0x1600, true);
  assert.equal(glue.resident.symbols.RESIDENT_END <= 0xcff0, true);
  console.log(`PASS boot layout, shim $${glue.shim.symbols.SHIM_END.toString(16)}, loader $${glue.loader.symbols.LOADER_END.toString(16)}`);
}

function sector(dsk, t, s) {
  return (t * 16 + s) * 256;
}

/** A program disk the loader will accept, with `prog` as the $4000 image. */
function synthProgram(prog) {
  const dsk = new Uint8Array(P.DSK_BYTES);
  dsk.set([0x01, 0xac, 0x00, 0x08], 0);
  dsk.set(prog, sector(dsk, 6, 15));
  dsk.set(P.PROMPT_BEFORE, sector(dsk, 10, 0) + 0x9c);
  dsk[sector(dsk, 3, 5)] = 0x5a;
  dsk[sector(dsk, 3, 4)] = 0x11;
  dsk[sector(dsk, 3, 4)] = 0x11;
  return dsk;
}

function synthGames() {
  const dsk = new Uint8Array(P.DSK_BYTES);
  dsk.set([0xc3, 0xc7, 0xb1], 0x22000);
  dsk[sector(dsk, 3, 5)] = 0xa5;
  return dsk;
}

function synthProgBytes() {
  const t = glue.shim.symbols.TOGGLE;
  const { bytes } = assemble(`
        .org $4000
        lda #3
        sta $1FF1
        lda #5
        sta $1FF2
        stz $1FF5
        lda #$30
        sta $1FF6
        lda #1
        sta $1FF9
        lda #$1F
        ldy #$ED
        jsr $1C00
        lda $3000
        sta $80
        inc $3000
        lda #2
        sta $1FF9
        lda #$1F
        ldy #$ED
        jsr $1C00
        lda #1
        sta $1FF9
        lda #$1F
        ldy #$ED
        jsr $1C00
        lda $3000
        sta $83
        lda #4
        sta $1FF2
        lda #$1F
        ldy #$ED
        jsr $1C00
        lda $3000
        sta $84
        lda #5
        sta $1FF2
        jsr $${t.toString(16)}
        lda #1
        sta $1FF9
        lda #$1F
        ldy #$ED
        jsr $1C00
        lda $3000
        sta $81
        lda #$AA
        sta $82
hang:   bra hang
`);
  if (bytes.length > 256) throw new Error("synthetic entry exceeds one sector");
  return bytes;
}

async function boot(files, fatOpts = {}, beforeRun) {
  const s = await harness.boot({ sd: buildSparseFat32({ [P.FOLDER]: files }, fatOpts) });
  const vm = s.vm;
  if (beforeRun) beforeRun(vm);
  for (const line of [`CD ${P.FOLDER}\r`, "BRUN CM2K.PRG 0800\r"]) {
    for (const ch of line) {
      vm.keyDown(ch === "\r" ? 13 : ch.charCodeAt(0));
      for (let i = 0; i < 8; i++) vm.run(20000);
    }
    for (let i = 0; i < 80; i++) vm.run(50000);
  }
  return { s, vm };
}

{
  const files = { "CM2K.PRG": glue.prg, "CM2K1.DSK": synthProgram(synthProgBytes()), "CM2K2.DSK": synthGames() };
  const { s, vm } = await boot(files);
  let saw = false;
  for (let i = 0; i < 400 && vm.peek(0x82) !== 0xaa; i++) vm.run(50000);
  saw = vm.peek(0x82) === 0xaa;
  const serial = vm.drainOutput();
  assert.equal(saw, true, `synthetic entry ran (serial ${JSON.stringify(serial.slice(-240))})`);
  assert.equal(vm.peek(0x80), 0x5a, "read program disk T3 S5");
  assert.equal(vm.peek(0x83), 0x5b, "the written byte reads back");
  assert.equal(vm.peek(0x84), 0x11, "the other half of that SD sector is intact");
  assert.equal(vm.peek(0x81), 0xa5, "after the swap, the same sector comes from the games disk");
  assert.equal(vm.peek(0xcff8), 1, "the games disk stays inserted");
  assert.equal(vm.peek(0x1c00), 0x08, "shim is the PHP at $1C00");
  console.log("PASS loader and shim: both disks, swap, on 512-byte clusters");
}

{
  const files = { "CM2K.PRG": glue.prg, "CM2K1.DSK": synthProgram(synthProgBytes()), "CM2K2.DSK": synthGames() };
  const { vm } = await boot(files, { sectorsPerCluster: 8, totalSectors: 600000 });
  for (let i = 0; i < 800 && vm.peek(0x82) !== 0xaa; i++) vm.run(50000);
  assert.equal(vm.peek(0x82), 0xaa, "4 KB clusters");
  assert.equal(vm.peek(0x80), 0x5a);
  assert.equal(vm.peek(0x83), 0x5b);
  assert.equal(vm.peek(0x84), 0x11);
  assert.equal(vm.peek(0x81), 0xa5);
  console.log("PASS 4 KB clusters");
}

async function expectFail(label, mutate, fatOpts, pattern, beforeRun) {
  const files = { "CM2K.PRG": glue.prg, "CM2K1.DSK": synthProgram(synthProgBytes()), "CM2K2.DSK": synthGames() };
  mutate(files);
  const { s, vm } = await boot(files, fatOpts, beforeRun);
  for (let i = 0; i < 200; i++) vm.run(50000);
  const serial = vm.drainOutput() + "\n" + s.textScreen().join("\n");
  assert.match(serial, pattern, `${label}: ${JSON.stringify(serial.slice(-240))}`);
  assert.notEqual(vm.peek(0x82), 0xaa, `${label}: the entry must not run`);
  console.log(`PASS loader refuses: ${label}`);
}

await expectFail("missing games disk", (f) => delete f["CM2K2.DSK"], {}, /CM2K2\.DSK IS MISSING/);
await expectFail("fragmented program disk", () => {}, { fragment: ["CM2K1.DSK"] }, /CM2K1\.DSK IS FRAGMENTED/);
await expectFail("unknown ROM SD routines", () => {}, {}, /NEEDS THE 3RIC ROM/, (vm) => vm.poke(0xe20a, vm.peek(0xe20a) ^ 1));
await expectFail("wrong program disk", (f) => { f["CM2K1.DSK"][sector(f["CM2K1.DSK"], 10, 0) + 0x9c] ^= 0xff; }, {}, /NOT THIS CHESSMASTER/);

if (process.env.CM2K_DISKS) {
  const dir = process.env.CM2K_DISKS;
  const images = fs.readdirSync(dir).map((n) => path.join(dir, n)).filter((p) => fs.statSync(p).isFile())
    .map((p) => { try { return P.readDisk(fs.readFileSync(p)); } catch { return null; } }).filter(Boolean);
  const program = images.find((d) => P.identifyDisk(d) === "program");
  const games = images.find((d) => P.identifyDisk(d) === "games");
  assert.ok(program && games, "CM2K_DISKS holds the program disk and the games disk");
  const built = P.buildFolder(program, games, rom);
  assert.equal(built.knownRelease, true, "the disks are the release this port was written against");
  const mem = P.loadBoot(program);
  assert.equal(mem[0x4000], 0xa2);
  const { s, vm } = await boot(built.files);
  let text = "";
  for (let i = 0; i < 2500; i++) {
    vm.run(50000);
    if (vm.pc() === 0x7997) break;
    text = s.textScreen().join("\n");
    if (/USE JOYSTICK/i.test(text)) break;
  }
  assert.notEqual(vm.pc(), 0x7997, "the 64K test hung: language-card RAM did not answer");
  assert.match(text, /USE JOYSTICK/i, "the opening question is on screen");
  vm.keyDown("N".charCodeAt(0));
  for (let i = 0; i < 400; i++) {
    vm.run(50000);
    text = s.textScreen().join("\n");
    if (!/USE JOYSTICK/i.test(text)) break;
  }
  assert.doesNotMatch(text, /USE JOYSTICK/i, "N declined the joystick");
  assert.match(text, /PLAYING/i, "the menu stayed up");
  vm.keyDown(0x02); // Ctrl-B, the menu's NEW GAME
  for (let i = 0; i < 400; i++) {
    vm.run(50000);
    text = s.textScreen().join("\n");
    if (/NEW GAME/i.test(text)) break;
  }
  assert.match(text, /NEW GAME/i, "Ctrl-B asked to start a game");
  vm.keyDown("Y".charCodeAt(0));
  for (let i = 0; i < 200; i++) {
    vm.run(50000);
    text = s.textScreen().join("\n");
    if (!/NEW GAME Y/i.test(text)) break;
  }
  assert.doesNotMatch(text, /NEW GAME Y/i, "Y confirmed the new game");
  for (const ch of "E2E4") {
    vm.keyDown(ch.charCodeAt(0));
    for (let i = 0; i < 30; i++) vm.run(50000);
  }
  vm.keyDown(13);
  for (let i = 0; i < 2000; i++) {
    vm.run(50000);
    text = s.textScreen().join("\n");
    const moves = text.match(/[A-H][1-8]-[A-H][1-8]/g) || [];
    if (moves.length >= 2) break;
  }
  console.log(text);
  const moves = text.match(/[A-H][1-8]-[A-H][1-8]/g) || [];
  assert.deepEqual(moves.slice(0, 1), ["E2-E4"], "white's move was entered");
  assert.equal(moves.length >= 2, true, `black replied (${moves.join(" ")})`);
  console.log("PASS real disks: menu, no joystick, a move and a reply");
}
