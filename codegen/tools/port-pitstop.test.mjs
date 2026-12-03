// node codegen/tools/port-pitstop.test.mjs
//
// Assembles the Pitstop II glue and checks the patch sites. Set PITSTOP_DSK
// to the original disk (gzip is fine) to boot it: title, then the players,
// skill and laps questions, and one pad read.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import harness from "./harness.cjs";
import { buildSparseFat32 } from "./ultima5/fat32.mjs";
import {
  readCatalog, applyPatches, buildResident, buildPrg, convert, readDisk, writeTree,
  mainPatches, pit1Patches, MAIN_ADDR, PIT1_ADDR, RES_ORG,
} from "./port-pitstop.mjs";

const hex = (n) => n.toString(16);

{
  const img = new Uint8Array(143360);
  const sec = (t, s) => img.subarray((t * 16 + s) * 256, (t * 16 + s) * 256 + 256);
  sec(17, 0).set([4, 17, 15, 3]);
  assert.deepEqual(readCatalog(img), []);
  assert.throws(() => readCatalog(new Uint8Array(100)), /140 KB/);
  assert.throws(() => convert(img), /expected one PITSTOP II/);
  const resident = buildResident();
  const R = resident.symbols;
  for (const name of ["BOOT", "LOAD_PIT1", "ENTER_B1", "PAD_AXIS", "BUTTONS", "BTN0", "BTN1", "QUIT", "NMI_ENTRY", "IRQ_ENTRY", "SETPWRC"]) {
    assert.equal(typeof R[name], "number", name);
  }
  assert.ok(R.RESIDENT_END <= 0xbd00, `resident ends at $${hex(R.RESIDENT_END)}`);
  assert.equal(R.NMI_ENTRY, RES_ORG, "NMI entry is the first byte");
  const prg = buildPrg(resident);
  assert.equal(prg.length, 0x200 + resident.bytes.length);
  assert.equal(prg[0], 0xd8, "loader starts with CLD");
  assert.equal(prg[0x200], 0x48, "resident image is PHA");

  const main = new Uint8Array(0x5000);
  for (const p of mainPatches(R)) main.set(p.before, p.at - MAIN_ADDR);
  assert.equal(applyPatches(main, MAIN_ADDR, mainPatches(R))[0x0843 - MAIN_ADDR], 0x20);
  const pit = new Uint8Array(0x6000);
  for (const p of pit1Patches(R)) pit.set(p.before, p.at - PIT1_ADDR);
  assert.equal(applyPatches(pit, PIT1_ADDR, pit1Patches(R))[0x925a - PIT1_ADDR], 0x4c);
  assert.throws(() => applyPatches(main.subarray(0, 0x100), MAIN_ADDR, mainPatches(R)), /outside|unexpected/);
  console.log("PASS resident, loader and patch sites");
}

const disk = process.env.PITSTOP_DSK;
if (!disk) {
  console.log("skip play (set PITSTOP_DSK to the original disk)");
} else {
  const built = convert(readDisk(disk));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pitstop-"));
  writeTree(dir, built);
  const folder = path.join(dir, "PITSTOP");
  const tree = { PITSTOP: {
    "PITSTOP.PRG": fs.readFileSync(path.join(folder, "PITSTOP.PRG")),
    PITMAIN: fs.readFileSync(path.join(folder, "PITMAIN")),
    PIT1: fs.readFileSync(path.join(folder, "PIT1")),
  } };
  const session = await harness.boot({ sd: buildSparseFat32(tree) });
  const vm = session.vm;
  const typeLine = (line) => {
    for (const ch of line) {
      vm.keyDown(ch === "\r" ? 13 : ch.charCodeAt(0));
      for (let i = 0; i < 8; i++) vm.run(20000);
    }
    for (let i = 0; i < 20; i++) vm.run(50000);
  };
  const until = (addr, budget) => {
    vm.addBreakpoint(addr);
    let n = 0;
    while (n < budget && !(vm.breakpointHit() && vm.pc() === addr)) n += vm.run(200000);
    vm.removeBreakpoint(addr);
    assert.equal(vm.pc(), addr, `did not reach $${hex(addr)} (pc $${hex(vm.pc())})`);
    return n;
  };
  typeLine("CD PITSTOP\r");
  typeLine("BRUN PITSTOP.PRG 0800\r");
  until(0x73ba, 40_000_000);
  let ink = 0;
  for (let i = 0; i < 256; i++) ink += vm.peek(0x2000 + i);
  assert.ok(ink > 0, "title hires page is blank");
  vm.keyDown(32);
  until(0x88aa, 40_000_000);
  assert.ok(vm.sp() > 0xc0, `stack collapsed (S=$${hex(vm.sp())})`);
  assert.equal(vm.peek(RES_ORG), 0x48, "resident was overwritten");
  vm.keyDown(0x31);
  until(0x88c6, 5_000_000);
  vm.keyDown(0x52);
  until(0x88ed, 5_000_000);
  vm.keyDown(0x33);
  until(0x890b, 5_000_000);
  const R = built.resident.symbols;
  const call = (x) => {
    const code = [0xa2, x, 0x20, R.PAD_AXIS & 255, R.PAD_AXIS >> 8, 0x8c, 0xf0, 0x03, 0x4c, 0x00, 0x03];
    const loop = 0x0300 + code.length - 3;
    code[9] = loop & 255; code[10] = loop >> 8;
    vm.loadData(0x0300, Uint8Array.from(code));
    vm.setPC(0x0300);
    vm.addBreakpoint(loop);
    let n = 0;
    while (n < 2_000_000 && !vm.breakpointHit()) n += vm.run(50000);
    vm.removeBreakpoint(loop);
    assert.equal(vm.pc(), loop, "pad_axis did not return");
    return vm.peek(0x03f0);
  };
  vm.setGamepadState(0, 0);
  vm.setGamepadState(1, 0);
  assert.equal(call(0), 0x80, "centred pad");
  vm.setGamepadState(0, 1 << 6);
  assert.equal(call(0), 0x20, "pad 1 left");
  vm.setGamepadState(0, 1 << 7);
  assert.equal(call(0), 0xe0, "pad 1 right");
  vm.setGamepadState(0, 0);
  vm.setGamepadState(1, 1 << 6);
  assert.equal(call(1), 0x20, "pad 2 left");
  console.log("PASS title, setup questions and both pads");
}
