// Run after web/build.ps1: node codegen/tools/port-shamus.test.mjs
//
// Proves the Shamus loader: both files land, the language-card snapshot and
// the monitor copy are in place, and the trampoline enters $8234. Synthetic
// files only, unless SHAMUS_DISK points at the original image - then the
// real game is started through the difficulty menu into the first room.
import assert from "node:assert/strict";
import fs from "node:fs";
import harness from "./harness.cjs";
import { buildSparseFat32 } from "./ultima5/fat32.mjs";
import * as P from "./port-shamus.mjs";

const rom = P.readRom();
const glue = P.buildGlue(rom);

assert.equal(glue.loader.symbols.TAIL_END <= 0x0a00, true);
assert.equal(glue.loader.symbols.BODY, 0x0a00);
assert.equal(glue.resident.symbols.RESIDENT_END <= 0xcff0, true);
console.log(`PASS glue: tail $${glue.loader.symbols.TAIL_END.toString(16)}, resident $${glue.resident.symbols.RESIDENT_END.toString(16)}`);

function syntheticFiles() {
  const snap = new Uint8Array(P.SNAP_LEN);
  snap[0] = 0xad;
  snap.fill(0x11, 0x200, 0xc00);
  snap.fill(0x22, 0xc00, 0x3600);
  snap.set(P.trampolinePage(), 0x3600);
  const game = new Uint8Array(P.GAME_LEN);
  game[0] = 0xff;
  game[P.ENTRY - P.GAME_LOAD] = 0xc6;
  return {
    [P.PRG_NAME]: glue.prg,
    "SNAP.BIN": snap,
    "GAME.BIN": game,
  };
}

async function boot(files, breakpoint) {
  const s = await harness.boot({ sd: buildSparseFat32({ [P.FOLDER]: files }) });
  const vm = s.vm;
  for (const line of [`CD ${P.FOLDER}\r`, `BRUN ${P.PRG_NAME} 0800\r`]) {
    if (breakpoint && line.startsWith("BRUN")) vm.addBreakpoint(breakpoint);
    for (const ch of line) {
      vm.keyDown(ch === "\r" ? 13 : ch.charCodeAt(0));
      for (let i = 0; i < 8; i++) vm.run(20000);
    }
    for (let i = 0; i < 40 && !(breakpoint && vm.breakpointHit()); i++) vm.run(50000);
  }
  return { s, vm };
}

{
  const { s, vm } = await boot(syntheticFiles(), 0xfa00);
  let ready = vm.breakpointHit() && vm.pc() === 0xfa00;
  for (let i = 0; i < 400 && !ready; i++) {
    vm.run(100000);
    ready = vm.breakpointHit() && vm.pc() === 0xfa00;
  }
  const serial = vm.drainOutput();
  const text = s.textScreen().join("\n");
  assert.equal(ready, true, `trampoline not reached (serial ${JSON.stringify(serial.slice(-240))} text ${JSON.stringify(text.slice(-240))})`);
  assert.equal(vm.peek(0x0a00), 0xff, "GAME.BIN is at $0A00");
  assert.equal(vm.peekMapped(0xfa00), 0x20, "trampoline calls the resident to track the bank");
  assert.equal(vm.peekMapped(0xfffa), glue.resident.symbols.NMI_ENTRY & 0xff);
  assert.equal(vm.peekMapped(0xfffb), glue.resident.symbols.NMI_ENTRY >> 8);
  assert.equal(vm.peekMapped(0xfb00), rom[0xfb00], "monitor page $FB00 was copied into language-card RAM");
  assert.equal(vm.peek(0xcf00), 0x48, "resident is at $CF00");
  vm.clearBreakpoints();
  vm.addBreakpoint(P.ENTRY);
  for (let i = 0; i < 200 && !vm.breakpointHit(); i++) vm.run(50000);
  assert.equal(vm.pc(), P.ENTRY, "trampoline entered $8234");
  assert.equal(vm.peek(0x0000), 0x11, "zero page came from the bank-2 snapshot");
  assert.equal(vm.peek(0x9600), 0x22, "the $9600 image came from the bank-1 snapshot");
  console.log("PASS loader: snapshot, game, monitor, vectors, entry");
}

{
  const files = syntheticFiles();
  files["SNAP.BIN"] = new Uint8Array(files["SNAP.BIN"]);
  files["SNAP.BIN"][0] = 0x11;
  const { s, vm } = await boot(files, 0);
  let text = "";
  for (let i = 0; i < 400; i++) {
    vm.run(100000);
    text = s.textScreen().join("\n") + vm.drainOutput();
    if (text.includes("NOT THIS SHAMUS") || text.includes("MISSING")) break;
  }
  assert.match(text, /SNAP\.BIN IS NOT THIS SHAMUS|SNAP\.BIN IS MISSING/);
  console.log("PASS loader refuses a snapshot that is not this Shamus");
}

if (process.env.SHAMUS_DISK) {
  const built = P.buildFolder(fs.readFileSync(process.env.SHAMUS_DISK), rom);
  assert.equal(built.knownRelease, true);
  const { vm } = await boot(built.files);
  let loaded = false;
  for (let i = 0; i < 400 && !loaded; i++) {
    vm.run(100000);
    loaded = vm.peek(0x0a00) === 0xff && vm.peek(0x8234) === 0xc6;
  }
  assert.equal(loaded, true, "real disk never finished loading GAME.BIN");
  vm.addBreakpoint(P.ENTRY);
  for (let i = 0; i < 200 && !(vm.breakpointHit() && vm.pc() === P.ENTRY); i++) vm.run(100000);
  assert.equal(vm.pc(), P.ENTRY, "real disk never resumed at $8234");
  vm.clearBreakpoints();
  vm.addBreakpoint(0x7650);
  let hit = false;
  for (let i = 0; i < 2000 && !hit; i++) {
    if (i % 20 === 0) vm.keyDown("1".charCodeAt(0));
    vm.run(200000);
    hit = vm.breakpointHit() && vm.pc() === 0x7650;
  }
  assert.equal(hit, true, `real disk reached the difficulty menu (pc $${vm.pc().toString(16)})`);
  vm.clearBreakpoints();
  for (let i = 0; i < 250; i++) vm.run(500000);
  let nz = 0;
  for (let a = 0x2000; a < 0x6000; a += 3) if (vm.peek(a)) nz++;
  assert.equal(nz > 600, true, `maze hires stayed empty (${nz})`);
  console.log(`PASS real disk: difficulty menu and a room (hires sample ${nz})`);
}
