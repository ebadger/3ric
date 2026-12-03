// Run after web/build.ps1: node codegen/tools/port-svs2.test.mjs
//
// Synthetic disk: the loader's sector runs, both language-card banks, and
// one shimmed read of an odd logical sector. The original disk, when
// SVS2_DSK points at it, is booted into the Island Caper.
import assert from "node:assert/strict";
import fs from "node:fs";
import { assemble } from "./asm6502.mjs";
import harness from "./harness.cjs";
import { buildSparseFat32 } from "./ultima5/fat32.mjs";
import * as P from "./port-svs2.mjs";

const rom = P.readRom();
const glue = P.buildGlue(rom);

{
  assert.equal(glue.shim.symbols.PAD_END <= 0x4100, true);
  assert.equal(glue.shim.symbols.SHIM_END <= 0x41d8, true);
  assert.equal(glue.loader.symbols.LOADER_END <= 0x1f00, true);
  assert.equal(glue.resident.symbols.RESIDENT_END <= 0xcff0, true);
  assert.equal(glue.shim.bytes[0x4089 - 0x405a], 0x60, "seek entry is RTS");
  console.log(`PASS layout, shim $${glue.shim.symbols.SHIM_END.toString(16)}, loader $${glue.loader.symbols.LOADER_END.toString(16)}`);
}

const stub = assemble(`
        .org $4000
        lda #0
        ldx #$0B
        ldy #1
        lda #1
        sta $EC
        lda #1
        sta $ED
        stz $13
        lda #$16
        sta $14
        lda #1
        sta $08
        jsr $4100
        lda $1600
        sta $80
        lda $16FF
        sta $87
        lda $DE00
        sta $82
        bit $C083
        bit $C083
        lda $DE00
        sta $83
        bit $C08B
        bit $C08B
        lda $2000
        sta $84
        lda $687A
        sta $85
        lda $8FE7
        sta $86
        lda #$AA
        sta $81
hang:   bra hang
`).bytes;
assert.ok(stub.length <= 0x53, `stub is ${stub.length} bytes and collides with the disk-routine bytes`);

function synthDisk() {
  const dsk = new Uint8Array(P.DSK_BYTES);
  dsk.set(P.BOOT_ID, 0);
  dsk.set(P.HDR_ID, (6 * 16 + 0x0f) * 256);
  dsk[(0 * 16 + 7) * 256] = 0x60;
  const sector0 = (6 * 16 + 0x0e) * 256;
  dsk.set(stub, sector0);
  dsk[sector0 + 0x53] = 0xa6;
  dsk[sector0 + 0x59] = 0xa0;
  dsk[sector0 + 0x89] = 0xa5;
  const sector1 = (6 * 16 + 0x0d) * 256;
  dsk.set([0xa6, 0xed, 0xbd, 0xd8], sector1);
  dsk[sector1 + 0xaf] = 0xa0;
  dsk.fill(0x5a, (1 * 16 + 1) * 256, (1 * 16 + 1) * 256 + 256);
  dsk.fill(0xa5, (1 * 16 + 0) * 256, (1 * 16 + 0) * 256 + 256);
  dsk[(3 * 16 + 0x0f) * 256] = 0x11;
  dsk[(3 * 16 + 1) * 256] = 0x22;
  dsk[(0x13 * 16 + 0x0f) * 256] = 0x33;
  dsk[(9 * 16 + 0x0e) * 256] = 0x44;
  dsk[(0x0c * 16 + 0x0e) * 256] = 0x55;
  return dsk;
}

async function boot(files, fatOpts = {}, beforeRun) {
  const s = await harness.boot({ sd: buildSparseFat32({ [P.FOLDER]: files }, fatOpts) });
  const vm = s.vm;
  if (beforeRun) beforeRun(vm);
  for (const line of [`CD ${P.FOLDER}\r`, "BRUN SVS2.PRG 0800\r"]) {
    for (const ch of line) {
      vm.keyDown(ch === "\r" ? 13 : ch.charCodeAt(0));
      for (let i = 0; i < 8; i++) vm.run(20000);
    }
    for (let i = 0; i < 80; i++) vm.run(50000);
  }
  return { s, vm };
}

async function until(vm, pred, n, label) {
  for (let i = 0; i < n && !pred(); i++) vm.run(50000);
  assert.equal(pred(), true, label + " " + JSON.stringify(vm.drainOutput().slice(-180)));
}

{
  const files = { "SVS2.PRG": glue.prg, "SVS2.DSK": synthDisk() };
  const { vm } = await boot(files);
  await until(vm, () => vm.peek(0x81) === 0xaa, 800, "synthetic entry");
  assert.equal(vm.peek(0x80), 0x5a, "odd logical sector");
  assert.equal(vm.peek(0x87), 0x5a, "the whole page was copied");
  assert.equal(vm.peek(0x82), 0x11, "bank 1");
  assert.equal(vm.peek(0x83), 0x22, "bank 2");
  assert.equal(vm.peek(0x84), 0x33, "picture");
  assert.equal(vm.peek(0x85), 0x44, "unaligned chunk");
  assert.equal(vm.peek(0x86), 0x55, "third chunk");
  assert.equal(vm.peek(0x4053), 0x60, "motor off is RTS");
  assert.equal(vm.peek(0x4100), glue.shim.bytes[0x4100 - 0x405a], "reader was installed");
  assert.equal(vm.peek(0x020a), 0xff, "keyboard only");
  assert.equal(vm.peekMapped(0xfffa), glue.resident.symbols.NMI_ENTRY & 0xff);
  assert.equal(vm.peekMapped(0xfffb), glue.resident.symbols.NMI_ENTRY >> 8);
  console.log("PASS loader and shim on 512-byte clusters");
}

{
  const files = { "SVS2.PRG": glue.prg, "SVS2.DSK": synthDisk() };
  const { vm } = await boot(files, { sectorsPerCluster: 8, totalSectors: 600000 });
  await until(vm, () => vm.peek(0x81) === 0xaa, 1200, "4 KB clusters");
  assert.equal(vm.peek(0x80), 0x5a);
  assert.equal(vm.peek(0x83), 0x22);
  console.log("PASS 4 KB clusters");
}

async function expectFail(label, mutate, fatOpts, pattern, beforeRun) {
  const files = { "SVS2.PRG": glue.prg, "SVS2.DSK": synthDisk() };
  mutate(files);
  const { s, vm } = await boot(files, fatOpts, beforeRun);
  for (let i = 0; i < 200; i++) vm.run(50000);
  const serial = vm.drainOutput() + "\n" + s.textScreen().join("\n");
  assert.match(serial, pattern, `${label}: ${JSON.stringify(serial.slice(-240))}`);
  assert.notEqual(vm.peek(0x81), 0xaa, `${label}: the entry must not run`);
  console.log(`PASS loader refuses: ${label}`);
}

await expectFail("missing disk", (f) => delete f["SVS2.DSK"], {}, /SVS2\.DSK IS MISSING/);
await expectFail("fragmented disk", () => {}, { fragment: ["SVS2.DSK"] }, /SVS2\.DSK IS FRAGMENTED/);
await expectFail("unknown ROM SD routines", () => {}, {}, /NEEDS THE 3RIC ROM/, (vm) => vm.poke(0xe20a, vm.peek(0xe20a) ^ 1));
await expectFail("wrong disk", (f) => { f["SVS2.DSK"][0] ^= 0xff; }, {}, /NOT THIS SPY VS SPY/);

if (process.env.SVS2_DSK) {
  const disk = P.readDisk(fs.readFileSync(process.env.SVS2_DSK));
  const { files } = P.buildFolder(disk, rom);
  const { vm } = await boot({ "SVS2.PRG": files["SVS2.PRG"], "SVS2.DSK": files["SVS2.DSK"] });
  let saw = false;
  for (let i = 0; i < 2000 && !saw; i++) {
    vm.run(50000);
    saw = vm.peek(0x0b00) === 0x4c && vm.peek(0x1fa0) === 0xff;
  }
  assert.equal(saw, true, `Island Caper did not start (pc $${vm.pc().toString(16)}, $0B00=${vm.peek(0x0b00).toString(16)}, $1FA0=${vm.peek(0x1fa0).toString(16)})`);
  const pc = vm.pc();
  vm.run(50000);
  const later = vm.pc();
  // The overlay is loaded at $0B00 and overwrites the loader from there down.
  assert.ok(pc < 0x0800 || pc >= 0x0b00, `still in the loader at $${pc.toString(16)}`);
  assert.notEqual(later, pc, `game pc stuck at $${pc.toString(16)}`);
  console.log(`PASS original disk reached the game at $${pc.toString(16)}`);
}
