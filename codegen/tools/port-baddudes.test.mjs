// After web/build.ps1: node codegen/tools/port-baddudes.test.mjs
// BADDUDES_FRONT and BADDUDES_BACK enable the original-disk play test.
import assert from "node:assert/strict";
import fs from "node:fs";
import { assemble } from "./asm6502.mjs";
import harness from "./harness.cjs";
import { buildSparseFat32 } from "./ultima5/fat32.mjs";
import {
  FOLDER, PRG, buildFolder, buildGlue, layout, makeTables, packProgram, spriteBank, titlePage,
} from "./port-baddudes.mjs";

// White pixels 0, 3 (straddles main/aux) and 6, all other pixels black.
const dhr = new Uint8Array(16384);
dhr.set([0x0f, 0x03]);
dhr.set([0x60, 0x78], 8192);
assert.deepEqual([...titlePage(dhr).slice(0, 3)], [0x43, 0x61, 0]);
assert.throws(() => buildFolder(new Uint8Array(143360), dhr), /Front disk/);

function until(vm, pc, cycles = 40_000_000) {
  if (vm.pc() === pc) vm.step();
  vm.addBreakpoint(pc);
  vm.runCycles(cycles);
  vm.clearBreakpoints();
  assert.equal(vm.pc(), pc, `expected $${pc.toString(16)}, got $${vm.pc().toString(16)}`);
}

async function boot(files, options) {
  const s = await harness.boot({ sd: buildSparseFat32({ [FOLDER]: files }, options) });
  const vm = s.vm;
  for (const ch of `CD ${FOLDER}\rBRUN ${PRG} 0800`) {
    vm.keyDown(ch.charCodeAt(0));
    vm.runCycles(ch === "\r" ? 2_000_000 : 50000);
  }
  vm.keyDown(13);
  until(vm, 0x0800);
  return s;
}

// Substitute only two overlay entry points and the caller. Use the shipping
// installer, ROM reads, stage and boss dispatch, sprite packer and renderer.
const files = Object.fromEntries(layout.map(([name, , pages]) => [name + ".BIN", new Uint8Array(pages * 256)]));
files["TITLE.BIN"].set(assemble(`
        .org $DE00
        lda #7
        sta $FF14
        jmp $A827
        .org $E6BD
        rts
`).bytes, 0x2000);
files["GAME.BIN"].set(assemble(".org $DE00\n jmp $A800").bytes);
const level = files["LEVEL7.BIN"];
level[0] = 0x1b;
level[256] = 1;
level.set([0, 0x2a, 0x55, 0x2a], 0xb00);
level.set([0x14, 0x0a, 0x55, 0x2a], 0xb10);
const sprite = new Uint8Array(528);
sprite.set([1, 0, 2, 4, 0, 0]);
for (let x = 0; x < 4; x++) {
  sprite[512 + 2 * x] = 127; // top row opaque white
  sprite[521 + 2 * x] = 127; // bottom row transparent
}
files["BOSS7.BIN"] = spriteBank([sprite]);
const glue = buildGlue(files);
const video = glue.video.symbols;
const test = assemble(`
        .org $A800
        jmp play
        .org $A827
        jmp ${glue.io.symbols.DISPATCH}
play:   jsr ${glue.io.symbols.BOSS}
        lda #$20
        sta $E6
        jsr ${video.ROOM}
        ldx #4
        jsr draw
shift:  jsr ${video.ERASE}
clean:  ldx #$FD
        jsr draw
        ldx #139
        jsr draw
edges:  jsr ${glue.input.org}
        bra edges
draw:   lda #90
        ldy #0
        jmp ${video.ACTOR}
`);
files[PRG] = packProgram(glue, test.bytes, makeTables(new Uint8Array(3840)), new Uint8Array(160));

{
  const { vm } = await boot(files);
  const row = at => Array.from({ length: 4 }, (_, i) => vm.peek(at + i));
  until(vm, test.symbols.SHIFT, 60_000_000);
  assert.equal(vm.peekMapped(0xfffa) + 256 * vm.peekMapped(0xfffb), glue.resident.symbols.NMI_ENTRY);
  assert.deepEqual(row(0x2200), [0x14, 0x7e, 0x7f, 0x2b], "one-dot shift including spill");
  assert.deepEqual(row(0x2600), [0x55, 0x2a, 0x55, 0x2a], "transparent row");
  assert.deepEqual(row(0x4200), [0x14, 0x0a, 0, 0x2a], "other page untouched");
  until(vm, test.symbols.CLEAN);
  assert.deepEqual(row(0x2200), row(0x4200), "dirty rectangle restored");
  const before = [vm.peek(0x21ff), vm.peek(0x2228)];
  until(vm, test.symbols.EDGES);
  assert.deepEqual(row(0x2200), [0x7f, 0x0b, 0, 0x2a], "clipped left edge");
  assert.equal(vm.peek(0x2227), 0x7e, "clipped right edge");
  assert.deepEqual([vm.peek(0x21ff), vm.peek(0x2228)], before);
  until(vm, test.symbols.EDGES); // sample both pads released
  vm.setGamepadState(0, 0x81);
  until(vm, test.symbols.EDGES);
  assert.equal(vm.peekMapped(0xff0a), 1, "right");
  assert.equal(vm.peekMapped(0xff0c), 1, "fresh press");
  until(vm, test.symbols.EDGES);
  assert.equal(vm.peekMapped(0xff0c), 0, "no repeated menu press");
  assert.equal(vm.peekMapped(0xff31), 1, "held attack");
  vm.setGamepadState(0, 0);
  vm.keyDown(88);
  until(vm, test.symbols.EDGES);
  assert.equal(vm.peekMapped(0xff30), 1, "keyboard jump");
  assert.equal(vm.peek(0xc000) & 128, 0, "banked strobe acknowledged");
  vm.readBus(0xc08b);
  assert.equal(vm.peekMapped(0xdf00), level[0], "level 7 spawn list in bank 1");
  assert.equal(vm.peekMapped(0xdfff), 0xa5);
  vm.delete();
  console.log("PASS ROM BRUN, banked overlays, room, boss, clipped sprites, erase, keyboard and pad");
}

for (const fault of ["missing", "short", "corrupt", "ROM"]) {
  const broken = { ...files };
  if (fault === "missing") delete broken["TITLE.BIN"];
  if (fault === "short") broken["TITLE.BIN"] = broken["TITLE.BIN"].slice(1);
  if (fault === "corrupt") {
    broken["TITLE.BIN"] = broken["TITLE.BIN"].slice();
    broken["TITLE.BIN"][0x1fff] ^= 1;
  }
  const s = await boot(broken);
  if (fault === "ROM") s.vm.poke(0xe9a0, 0);
  until(s.vm, fault === "ROM" ? glue.loader.symbols.STOPPED : glue.io.symbols.STOPPED);
  assert.match(s.textScreen().join("\n"), fault === "ROM" ? /NEEDS THE 3RIC DOS ROM/ : /CHECK SD FILE\nTITLE +BIN/);
  s.vm.delete();
}
console.log("PASS visible refusals: missing, short, corrupt and wrong ROM");

const { BADDUDES_FRONT: front, BADDUDES_BACK: back } = process.env;
if (front || back) {
  assert.ok(front && back, "set both BADDUDES_FRONT and BADDUDES_BACK");
  const a = fs.readFileSync(front), b = fs.readFileSync(back);
  assert.throws(() => buildFolder(a, a), /Back disk/);
  const card = buildFolder(a, b);
  const { vm } = await boot(card, { sectorsPerCluster: 8, totalSectors: 1048576, fragment: Object.keys(card) });
  until(vm, 0xe0de); // L, attract loop
  assert.ok(!vm.textMode() && !vm.lores() && !vm.mixed());
  const page = at => Uint8Array.from({ length: 8192 }, (_, i) => vm.peek(at + i));
  assert.deepEqual(page(0x2000), card["TITLE.BIN"].subarray(0, 8192));
  vm.keyDown(32);
  until(vm, 0xe1e4); // story drawn
  assert.ok(page(0x2000).filter(Boolean).length > 600);
  const frame = 0xde39, read = addr => vm.peekMapped(addr);
  const right = 128, left = 64, jump = 256, attack = 1;
  const approach = dx => dx >= 14 ? right : dx <= -14 ? left : 0;
  until(vm, frame);
  assert.equal(read(0xff14), 1);
  assert.ok(page(0x2000).filter(Boolean).length > 2500);
  // Play using only controller 2. Jump past enemies, then close the
  // distance to the boss and release B repeatedly until the stage changes.
  let boss = false, jumped = false;
  for (let i = 0; i < 550 && read(0xff14) === 1; i++) {
    let pad = right | (i % 12 === 1 ? jump : 0);
    if (read(0xff0d) === 5) {
      boss = true;
      pad = approach(read(0xff39) - read(0xff3a)) | (i % 2 ? attack : 0);
    }
    vm.setGamepadState(1, pad);
    until(vm, frame, 12_000_000);
    if (read(0xff42) < 72) jumped = true;
  }
  assert.ok(boss && jumped, "first boss and airborne player");
  assert.equal(read(0xff14), 2, "automatic transition to Back");
  assert.equal(read(0xff0d), 0);
  assert.ok(read(0x302) > 0, "score carried over");
  assert.deepEqual(Uint8Array.from({ length: 320 }, (_, i) => vm.peek(0x9e00 + i)),
    card["LEVEL2.BIN"].subarray(256, 576), "Back room map");
  vm.delete();
  console.log("PASS original disks: title, story, first boss defeated and stage 2 on fragmented FAT32");

  // A separate cold boot via L's own stage selector. The last room has
  // different tiles on the two pages. Jump up, then follow the boss down.
  const { vm: last } = await boot(card);
  until(last, 0xe0de);
  last.keyDown(55); // 7
  until(last, frame);
  const peek = a => last.peekMapped(a);
  const play = (buttons, frames = 1) => {
    last.setGamepadState(0, buttons);
    for (let i = 0; i < frames; i++) until(last, frame, 12_000_000);
  };
  for (let i = 0; i < 500 && peek(0xff0d) !== 7; i++) play(right | (i % 11 === 3 ? jump : 0));
  assert.equal(peek(0xff0d), 7);
  play(0, 12);
  for (let i = 0; i < 30 && peek(0xff3a) < 70; i++) play(right);
  play(0);
  play(16 | jump);
  play(0, 23);
  assert.equal(peek(0xff42), 64, "on the helicopter");
  for (let i = 0; i < 500 && peek(0xffd7); i++) {
    const drop = peek(0xff41) - peek(0xff42) > 20;
    play(drop ? 32 | jump : approach(peek(0xff39) - peek(0xff3a)) | (peek(0xe726) ? 0 : attack));
  }
  assert.equal(peek(0xffd7), 0, "final boss defeated");
  last.setGamepadState(0, 0);
  until(last, 0xed94); // ending's press/release loop
  last.runCycles(10000);
  last.keyDown(32);
  until(last, 0xa827);
  until(last, 0xe0de);
  last.delete();
  console.log("PASS stage 7 selection, final boss, ending and return to attract mode");
} else {
  console.log("Skip original disks (set BADDUDES_FRONT and BADDUDES_BACK)");
}
