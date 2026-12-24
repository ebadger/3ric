// After web/build.ps1: node codegen/tools/port-221b.test.mjs
// Set BAKER_DISKS to the folder of three owner-supplied disks for gameplay.
import assert from "node:assert/strict";
import { assemble } from "./asm6502.mjs";
import harness from "./harness.cjs";
import { buildSparseFat32 } from "./ultima5/fat32.mjs";
import { FOLDER, PRG_NAME, GAME_BASE, buildLoader, buildFolder, prepareBoard } from "./port-221b.mjs";

const card = (files, options) => buildSparseFat32({ [FOLDER]: files }, options);
async function boot(sd) {
  const s = await harness.boot({ sd });
  for (const line of [`CD ${FOLDER}\r`, `BRUN ${PRG_NAME} 0800\r`]) {
    for (const ch of line) {
      s.vm.keyDown(ch.charCodeAt(0));
      s.vm.run(40000);
    }
    s.vm.run(500000);
  }
  return s;
}

function until(s, stops, budget = 100_000_000) {
  const vm = s.vm;
  if (vm.breakpointHit()) vm.step();
  vm.clearBreakpoints();
  for (const pc of stops) vm.addBreakpoint(pc);
  vm.runCycles(budget);
  if (!vm.breakpointHit()) assert.fail(`timeout at $${vm.pc().toString(16)}\n${s.textScreen().join("\n")}`);
}

// A synthetic caller in the KMA slot exercises the real BRUN, relocation,
// set-specific FAT lookup, cross-cluster stream and the game's EOF contract.
const payload = Uint8Array.from({ length: 5003 }, (_, i) => (i * 13) ^ (i >> 8));
const { prg, game, shim, resident } = buildLoader([
  ["CASE1IDX", "INDEX", 61, 61], ["CASE:TEXT.S", "MENU", 1, payload.length],
]);
const caller = assemble(`
        .org $69C5
        lda #'2'
        sta ${shim.CASE_SET}
        lda #<name
        ldx #>name
        jsr ${shim.OPEN_FILE}
        stz $8A
        lda #$20
        sta $8B
loop:   jsr ${shim.READ_BYTE}
        bcs done
        sta ($8A)
        inc $8A
        bne loop
        inc $8B
        bra loop
done:   bra done
name:   .asciiz "CASE:TEXT.S"
`);
game.set(caller.bytes, caller.org - GAME_BASE);
const synthetic = { [PRG_NAME]: prg, "MENU.1": Uint8Array.of(42), "MENU.2": payload };
const word = (vm, a) => vm.peek(a) | (vm.peek(a + 1) << 8);
const at = (vm, a, data) => data.every((b, i) => vm.peek(a + i) === b);

{
  const raw = Buffer.from(Uint8Array.from({ length: 0x4100 }, (_, i) => i ^ (i >> 8)));
  const tiles = [[0xffe, 12], [0x2fed, 15], [0x2ffc, 11], [0x3ff4, 13], [0x100, 16]];
  const files = {
    BAKER1: Buffer.from(raw.subarray(0, 0x3000)), BAKER2: Buffer.from(raw.subarray(0x3000, 0x4000)),
    BAKER3: raw.subarray(0x4000), BAKERTBL: Buffer.alloc(tiles.length * 2),
  };
  tiles.forEach(([offset], i) => files.BAKERTBL.writeUInt16LE(offset, 2 * i));
  prepareBoard(files);
  const patched = Buffer.concat([files.BAKER1, files.BAKER2, files.BAKER3]);
  tiles.forEach(([offset, size], i) => {
    const dest = files.BAKERTBL.readUInt16LE(2 * i);
    assert.deepEqual(patched.subarray(dest, dest + size), raw.subarray(offset, offset + size));
  });
  assert.equal(files.BAKER1[0xfff], 0x5a);
  assert.equal(files.BAKER2[0xfff], 0xa5);
  assert.equal(files.BAKER1.readUInt16LE(0x2ffa), resident.NMI_ENTRY);
  assert.equal(files.BAKER1.readUInt16LE(0x2ffc), resident.RESET_ENTRY);
  assert.equal(files.BAKER1.readUInt16LE(0x2ffe), resident.IRQ_ENTRY);
}
console.log("PASS 221B: bank signatures and vectors preserve the four compressed tiles");

for (const options of [
  {},
  { sectorsPerCluster: 8, totalSectors: 600000, fragment: [PRG_NAME, "MENU.2"] },
  { sectorsPerCluster: 64, totalSectors: 4300000 },
]) {
  const s = await boot(card(synthetic, options));
  until(s, [caller.symbols.DONE]);
  const vm = s.vm;
  assert.equal(vm.regX(), 1, "normal EOF");
  assert.equal(vm.status() & 1, 1);
  assert.equal(word(vm, shim.COUNT), payload.length);
  assert.equal(word(vm, 0x8a), 0x2000 + payload.length);
  assert.ok(at(vm, 0x2000, payload), "all bytes including zeros and the unaligned final sector");
}
console.log("PASS 221B: ROM DOS stream on 512-byte, fragmented 4 KiB and 32 KiB clusters");

// Advertise the right length but end the FAT chain after one sector.
const truncated = Buffer.from(card({ ...synthetic, "MENU.2": payload.subarray(0, 512) }));
const entry = truncated.indexOf("MENU    2  ");
assert.ok(entry > 0);
truncated.writeUInt32LE(payload.length, entry + 28);
for (const [fault, sd, badROM] of [
  ["missing", card({ [PRG_NAME]: prg, "MENU.1": payload })],
  ["short", card({ ...synthetic, "MENU.2": payload.subarray(1) })],
  ["chain", truncated],
  ["directory", card({ ...synthetic, "MENU.2": {} })],
  ["read routine", card(synthetic), shim.READBYTE],
  ["NMI jump", card(synthetic), 0xf1c5],
]) {
  const s = await boot(sd);
  if (badROM) s.vm.poke(badROM, 0);
  s.vm.runCycles(30_000_000);
  assert.match(s.textScreen().join("\n"), badROM ? /221B: WRONG ROM/ : /221B SD ERROR: MENU\s+2/, fault);
  if (fault === "chain") assert.equal(word(s.vm, shim.COUNT), 512);
}
console.log("PASS 221B: wrong ROM, missing/short file, early FAT EOF and directory in place of a file refused");

// The game prints glyphs from ASCII.SET into hires, not into the text page.
function hiresRow(vm, font, row) {
  assert.equal(vm.textMode(), 0);
  const base = (vm.gfxPage() ? 0x4000 : 0x2000) + (row & 7) * 128 + (row >> 3) * 40;
  let text = "";
  for (let x = 0; x < 40; x++) {
    const cell = Array.from({ length: 8 }, (_, y) => vm.peek(base + x + y * 1024) & 127);
    const index = font.findIndex((glyph) => glyph.every((b, i) => (b & 127) === cell[i]));
    text += index < 0 ? "?" : String.fromCharCode(index + 32);
  }
  return text;
}

if (process.env.BAKER_DISKS) {
  const files = buildFolder(process.env.BAKER_DISKS);
  for (const set of [1, 2]) {
    const index = Buffer.from(files[`INDEX.${set}`]);
    assert.equal(index[0], 30);
    for (let i = 0; i < index[0]; i++) {
      const id = index.readUInt16LE(1 + 2 * i);
      const suffix = `${1 + (i >> 2)}.${set}`;
      for (const [key, tag] of [["CASES", "C"], ["QUIZ", "Q"]]) {
        assert.ok(Buffer.from(files[key + suffix]).includes(`[${id}${tag}]`), `${key} set ${set} case ${i + 1}`);
      }
    }
  }
  const s = await boot(card(files, { fragment: ["BAKER1", "QUIZ1.1", "CASES8.2"] }));
  const vm = s.vm;
  const font = Array.from({ length: 95 }, (_, i) => files.ASCII.subarray(8 * i, 8 * i + 8));
  const row = (n) => hiresRow(vm, font, n);
  const waits = [0xa753, 0xa737, 0xa767, 0xa74a]; // setup, board, joystick/map, quiz
  function type(keys) {
    for (const ch of keys) {
      vm.keyDown(ch.charCodeAt(0));
      until(s, waits);
    }
  }
  function walk(directions) {
    for (const ch of directions) {
      assert.ok(vm.pc() === 0xa737 || vm.pc() === 0xa767, "on the board");
      if (vm.peek(0x6983) === vm.peek(0x78ed)) type("  "); // start and stop the die
      type(ch);
    }
  }

  function takeQuiz() {
    walk("JJJ" + "I".repeat(10) + "LLLI");
    assert.match(row(11), /Scotland Yard/);
    type("B\r");
    assert.notEqual(vm.peek(0x64d2), 0, "badge collected");
    walk("JJJ" + "K".repeat(10) + "LLLKKKKKJJI");
    assert.match(row(14), /solve the case/);
    type("Y\r");
    assert.match(row(23), /Enter Number/);
  }

  until(s, [0x7147]);
  assert.equal(vm.gfxPage(), 1);
  assert.ok(at(vm, 0x4000, files.TITLE), "whole title loaded at the game's override address");
  until(s, waits);
  const setupSP = vm.sp();
  assert.match(row(5), /How many players/);
  type("1E\rNNY1\r3");
  assert.match(row(7), /Choose case set/);
  type("\r1");
  assert.ok(at(vm, 0x1400, files["INDEX.1"]));
  vm.keyDown(13);
  until(s, [0x89ef]); // decompressing a tile with ROM vectors hidden
  assert.equal(vm.romVisible(0xfffa), false);
  vm.clearBreakpoints();
  vm.readBus(0xc010);
  until(s, [0xcf00, 0xcf01], 1000);
  until(s, waits);
  assert.match(row(22), /HIT SPACE BAR/);
  assert.equal(word(vm, 0x96d0), 1);
  walk("LLILLLI");
  assert.match(row(11), /Apothecary/);
  assert.ok(at(vm, 0x2000, files.IPIC1.subarray(0, 40)), "interior picture streamed into scanline 0");
  type("\r");
  assert.equal(vm.peek(0x64da), 1, "clue collected");
  walk("JJJIIII");
  takeQuiz();
  const answers = Buffer.from(files["QUIZ1.1"]).toString("ascii").match(/\[1Q\]>\d(\d+)>/)[1];
  type(answers);
  assert.match(row(14), /absolutely correct/);
  type("\r\r\r\r");
  assert.match(row(5), /RATING SCREEN/);
  type("\r");
  assert.equal(vm.sp(), setupSP, "replay starts with the original stack depth");
  assert.match(row(5), /How many players/);

  type("1E\rYNY2\r2\r30");
  assert.ok(at(vm, 0x1400, files["INDEX.2"]));
  type("\r");
  assert.equal(word(vm, 0x96d0), 156, "second set, last case");
  assert.equal(vm.pc(), 0xa767);
  function pad(port, mask) {
    vm.setGamepadState(port, mask);
    until(s, waits);
    vm.setGamepadState(port, 0);
    until(s, waits);
  }
  vm.setGamepadState(0, 1);
  until(s, waits);
  pad(1, 1);                    // stop while the other pad still holds B
  vm.setGamepadState(0, 0);
  assert.ok(vm.peek(0x78ed) > 0, "independent button edges");
  pad(1, 1 << 7);
  assert.equal(vm.peek(0x6974), 2, "D-pad moved right");
  pad(1, 1 << 8);
  assert.match(row(21), /Sherlock Holmes/);
  type("\r");
  assert.match(row(21), /MOVES MADE:1/);
  walk("LIIIII");
  takeQuiz();
  const caseData = Buffer.from(files["CASES8.2"]);
  const first = caseData.indexOf("[156T]");
  assert.ok(first > 0);
  type("1111");
  assert.match(row(14), /incorrect answer/);
  assert.ok(at(vm, 0x1400, caseData.subarray(first, first + 64)), "wrong answer restored set 2 case 30");
  type("\r");
  assert.match(row(22), /HIT SPACE BAR/);

  // Unlike the strobe, a CB2 interrupt must visit the ROM and restore the
  // bank from the signature actually installed in the running game.
  for (const [bank, signature] of [[0xc088, 0xa5], [0xc080, 0x5a]]) {
    vm.clearBreakpoints();
    vm.readBus(bank);
    vm.readBus(0xc070);
    until(s, [0xf1bb], 5000);
    until(s, [0xa767], 100000);
    assert.equal(vm.peekMapped(0xdfff), signature);
  }
  console.log("PASS 221B: 60 case/quiz pairs, title, both banks, clue, badge, rating, replay, both pads and set 2 retry");
} else {
  console.log("SKIP original game (set BAKER_DISKS to the directory of all three disks)");
}
