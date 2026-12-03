// Run after web/build.ps1: node codegen/tools/port-conan.test.mjs
//
// Proves the Conan glue: the loader's contiguous-file checks and the RWTS
// shim reading and writing either disk image. Synthetic disks only, unless
// CONAN_DISKS points at a folder with the program disk and the other side -
// then the original disks boot through the title's two key waits.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { assemble } from "./asm6502.mjs";
import harness from "./harness.cjs";
import { buildSparseFat32 } from "./ultima5/fat32.mjs";
import * as P from "./port-conan.mjs";

const rom = P.readRom();
const glue = P.buildGlue(rom);

function sector(t, s) {
  return (t * 16 + s) * 256;
}

/** Program disk whose track 0 sector 1 is `stage` (the $B700 first stage). */
function synthProgram(stage) {
  const dsk = new Uint8Array(P.DSK_BYTES);
  dsk[0] = 0x01;
  dsk[1] = 0xa5;
  dsk[2] = 0x27;
  dsk.set(stage, sector(0, 1));
  dsk[sector(3, 5)] = 0x5a;
  dsk[sector(3, 4)] = 0x11;
  return dsk;
}

function synthSide() {
  const dsk = new Uint8Array(P.DSK_BYTES);
  dsk.set([0x01, 0x2c, 0x10, 0xc0], 0);
  dsk[sector(3, 5)] = 0xa5;
  return dsk;
}

function synthStage() {
  // The signature instruction stores X at $B78D, so the code stays below
  // that byte. The IOB is at $0280, out of the sector.
  const { bytes } = assemble(`
        .org $B700
        stx $B78D
        jmp start
        .org $B706
start:
        ldx #0
        stx $0288
        lda #$30
        sta $0289
        lda #3
        sta $0284
        lda #5
        sta $0285
        lda #1
        sta $0282
        sta $028C
        jsr rw
        lda $3000
        sta $80
        inc $3000
        lda #2
        sta $028C
        jsr rw
        lda #1
        sta $028C
        lda #4
        sta $0285
        jsr rw
        lda $3000
        sta $85
        lda #5
        sta $0285
        lda #2
        sta $0282
        jsr rw
        lda $3000
        sta $81
        lda #0
        sta $0282
        jsr rw
        lda $3000
        sta $86
        lda #1
        sta $0282
        jsr rw
        lda $3000
        sta $83
        lda #40
        sta $0284
        jsr rw
        sta $84
        lda #$AA
        sta $82
hang:   bra hang
rw:     lda #$02
        ldy #$80
        jmp $BD00
`);
  if (bytes.length > 0x8d) throw new Error(`synthetic stage is ${bytes.length} bytes and crosses $B78D`);
  if (bytes[0] !== 0x8e || bytes[1] !== 0x8d || bytes[2] !== 0xb7) throw new Error("stage signature");
  return bytes;
}

{
  assert.equal(glue.shim.symbols.SHIM_END <= 0xbe00, true);
  assert.equal(glue.loader.symbols.LOADER_END <= 0xb700, true);
  const dsk = synthProgram(synthStage());
  assert.equal(P.identifyDisk(dsk), "program");
  assert.equal(P.identifyDisk(synthSide()), "side");
  console.log(`PASS shim $${glue.shim.symbols.SHIM_END.toString(16)}, loader $${glue.loader.symbols.LOADER_END.toString(16)}`);
}

async function boot(files, fatOpts = {}, beforeRun) {
  const s = await harness.boot({ sd: buildSparseFat32({ [P.FOLDER]: files }, fatOpts) });
  const vm = s.vm;
  if (beforeRun) beforeRun(vm);
  for (const line of [`CD ${P.FOLDER}\r`, "BRUN CONAN.PRG 0800\r"]) {
    for (const ch of line) {
      vm.keyDown(ch === "\r" ? 13 : ch.charCodeAt(0));
      for (let i = 0; i < 8; i++) vm.run(20000);
    }
    for (let i = 0; i < 80; i++) vm.run(50000);
  }
  return { s, vm };
}

{
  const files = { "CONAN.PRG": glue.prg, "CONAN1.DSK": synthProgram(synthStage()), "CONAN2.DSK": synthSide() };
  const { s, vm } = await boot(files);
  for (let i = 0; i < 400 && vm.peek(0x82) !== 0xaa; i++) vm.run(50000);
  const serial = vm.drainOutput();
  assert.equal(vm.peek(0x82), 0xaa, `synthetic stage ran (serial ${JSON.stringify(serial.slice(-240))})`);
  assert.equal(vm.peek(0x80), 0x5a, "read program disk T3 S5");
  assert.equal(vm.peek(0x83), 0x5b, "the written byte reads back");
  assert.equal(vm.peek(0x85), 0x11, "the other half of that SD sector is intact");
  assert.equal(vm.peek(0x81), 0xa5, "drive 2 reads the other side");
  assert.equal(vm.peek(0x86), 0xa5, "drive 0 is the other side, matching the Disk II bit");
  assert.equal(vm.peek(0x84), 0x40, "track 40 is a drive error");
  assert.equal(vm.peek(0xbd00), 0x84, "shim is the STY $48 at $BD00");
  console.log("PASS loader and shim: both disks, write, on 512-byte clusters");
}

{
  const files = { "CONAN.PRG": glue.prg, "CONAN1.DSK": synthProgram(synthStage()), "CONAN2.DSK": synthSide() };
  const { vm } = await boot(files, { sectorsPerCluster: 8, totalSectors: 600000 });
  for (let i = 0; i < 800 && vm.peek(0x82) !== 0xaa; i++) vm.run(50000);
  assert.equal(vm.peek(0x82), 0xaa, "4 KB clusters");
  assert.equal(vm.peek(0x80), 0x5a);
  assert.equal(vm.peek(0x83), 0x5b);
  assert.equal(vm.peek(0x85), 0x11);
  assert.equal(vm.peek(0x81), 0xa5);
  assert.equal(vm.peek(0x86), 0xa5);
  console.log("PASS 4 KB clusters");
}

async function expectFail(label, mutate, fatOpts, pattern, beforeRun) {
  const files = { "CONAN.PRG": glue.prg, "CONAN1.DSK": synthProgram(synthStage()), "CONAN2.DSK": synthSide() };
  mutate(files);
  const { s, vm } = await boot(files, fatOpts, beforeRun);
  for (let i = 0; i < 200; i++) vm.run(50000);
  const serial = vm.drainOutput() + "\n" + s.textScreen().join("\n");
  assert.match(serial, pattern, `${label}: ${JSON.stringify(serial.slice(-400))}`);
  assert.notEqual(vm.peek(0x82), 0xaa, `${label}: the stage must not run`);
  console.log(`PASS loader refuses: ${label}`);
}

await expectFail("missing side", (f) => delete f["CONAN2.DSK"], {}, /CONAN2\.DSK IS MISSING/);
await expectFail("fragmented program disk", () => {}, { fragment: ["CONAN1.DSK"] }, /CONAN1\.DSK IS FRAGMENTED/);
await expectFail("unknown ROM SD routines", () => {}, {}, /NEEDS THE 3RIC ROM/, (vm) => vm.poke(0xe20a, vm.peek(0xe20a) ^ 1));
await expectFail("wrong program disk", (f) => { f["CONAN1.DSK"][sector(0, 1)] ^= 0xff; }, {}, /NOT THIS CONAN/);

if (process.env.CONAN_DISKS) {
  const dir = process.env.CONAN_DISKS;
  const images = fs.readdirSync(dir).map((n) => path.join(dir, n)).filter((p) => fs.statSync(p).isFile())
    .map((p) => { try { return P.readDisk(fs.readFileSync(p)); } catch { return null; } }).filter(Boolean);
  const program = images.find((d) => P.identifyDisk(d) === "program");
  const side = images.find((d) => P.identifyDisk(d) === "side");
  assert.ok(program && side, "CONAN_DISKS holds the program disk and the other side");
  const built = P.buildFolder(program, side, rom);
  assert.equal(built.knownRelease, true, "the disks are the release this port was written against");
  const { s, vm } = await boot(built.files);
  // WAIT ($FCA8) has already PHA'd, so the JSR return sits two bytes under S.
  const waitReturn = () => {
    const pc = vm.pc();
    if (pc < 0xfca8 || pc >= 0xfd00) return -1;
    const sp = vm.sp() & 0xff;
    return vm.peek(0x100 + ((sp + 2) & 0xff)) | (vm.peek(0x100 + ((sp + 3) & 0xff)) << 8);
  };
  const until = (label, pred, limit) => {
    for (let i = 0; i < limit && !pred(); i++) {
      vm.run(50000);
      if (i % 4000 === 3999) console.log(`${label} still at $${vm.pc().toString(16)} (wait $${waitReturn().toString(16)})`);
    }
    assert.equal(pred(), true, `${label} not reached, pc=$${vm.pc().toString(16)} wait=$${waitReturn().toString(16)}`);
  };
  // $1D00 scrolls the Datasoft splash until $C000 has a key.
  until("splash", () => { const r = waitReturn(); return r === 0x1d1e || r === 0x1d30; }, 6000);
  vm.keyDown(32);
  // $8883 leaves the title on any key. The intro strobes $C010, so this key is a new one.
  until("title", () => { const r = waitReturn(); return r >= 0x888d && r < 0x8893; }, 12000);
  vm.keyDown(32);
  const spin = glue.shim.symbols.FLIP_SPIN;
  until("prompt", () => { const pc = vm.pc(); return pc >= spin && pc < glue.shim.symbols.FLIP_END; }, 12000);
  vm.keyDown(32);
  for (let i = 0; i < 2000; i++) vm.run(50000);
  const pc = vm.pc();
  let lit = 0;
  for (let a = 0x2000; a < 0x4000; a += 64) if (vm.peek(a)) lit++;
  console.log(`after the title keys: pc=$${pc.toString(16)} hires samples lit ${lit} shim $${vm.peek(0xbd00).toString(16)} $A000 $${vm.peek(0xa000).toString(16)}`);
  assert.equal(vm.peek(0xbd00), 0x84, "the game left the shim at $BD00");
  assert.equal(vm.peek(0xbe00), 0xa9, "the side-2 prompt is at $BE00");
  assert.equal(vm.peek(0xa000), 0x4c, "the flipped disk loaded code at $A000");
  assert.equal(lit > 0, true, "the title painted hires");
  const monitor = s.textScreen().some((l) => l.includes("A="));
  assert.equal(monitor, false, `the game left the monitor (pc=$${pc.toString(16)})`);
  console.log("PASS real disks: title, both key waits, side 2, shim still resident");
}
