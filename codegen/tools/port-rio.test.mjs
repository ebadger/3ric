// node codegen/tools/port-rio.test.mjs
//
// Assembles the loader and checks the patch sites against a synthetic image.
// Set RIO_DSK to the original rio_dos33_7.dsk to build the real PRG and, when
// web/badger6502.js is present, play it to the title, into a game, and move.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  GAME_ORG, GAME_SIZE, GAME_SHA256, IMAGE_SRC, LOAD_ADDR,
  gameImage, applyPatches, rioPatches, buildLoader, buildPrg, convert,
} from "./port-rio.mjs";
import { readCatalog, binary } from "./port-dirtbike.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const hex = (n) => n.toString(16).toUpperCase();

{
  const { bytes, hold, pace, symbols } = buildLoader();
  assert.equal(bytes.length, IMAGE_SRC - 0x0800);
  assert.ok(hold > 0x0800 && hold < IMAGE_SRC);
  assert.ok(pace > 0x0800 && pace < IMAGE_SRC);
  assert.equal(bytes[0], 0xd8, "loader starts with CLD");
  assert.equal(symbols.GAME_ORG, GAME_ORG);
  assert.equal(symbols.INPUT_CONT, 0x6305);
  assert.equal(symbols.FRAME, 0x6098);

  const image = new Uint8Array(GAME_SIZE);
  const patches = rioPatches(hold, pace);
  // Plant the original bytes, patch, and refuse a mismatch.
  for (const p of patches) image.set(p.before, p.at - GAME_ORG);
  applyPatches(image, patches);
  for (const p of patches) {
    for (let i = 0; i < p.after.length; i++) assert.equal(image[p.at - GAME_ORG + i], p.after[i]);
  }
  image[0x624e - GAME_ORG] ^= 0xff;
  assert.throws(() => applyPatches(new Uint8Array(image), patches), /unexpected bytes at \$624e/);

  const planted = new Uint8Array(GAME_SIZE);
  for (const p of rioPatches(hold, pace)) planted.set(p.before, p.at - GAME_ORG);
  const built = buildPrg(planted);
  assert.equal(built.length, (IMAGE_SRC - 0x0800) + GAME_SIZE);
  assert.equal(built[0], 0xd8);
  // The patched no-key jump lands on hold_keys inside the PRG's loader.
  const off = (IMAGE_SRC - 0x0800) + (0x624e - GAME_ORG);
  assert.deepEqual([built[off], built[off + 1], built[off + 2]], [0x4c, hold & 255, hold >> 8]);
  console.log(`PASS loader $${hex(bytes.length)} bytes, hold_keys $${hex(hold)}, patch sites`);
}

const dskPath = process.env.RIO_DSK;
if (!dskPath) {
  console.log("skip disk play (set RIO_DSK to rio_dos33_7.dsk)");
} else {
  const dsk = new Uint8Array(fs.readFileSync(dskPath));
  const files = readCatalog(dsk);
  const rio = files.find((f) => f.name === "RIO");
  assert.ok(rio, "catalog has RIO");
  const b = binary(rio);
  assert.equal(b.addr, LOAD_ADDR);
  const image = gameImage(rio);
  assert.equal(image.length, GAME_SIZE);
  const crypto = await import("node:crypto");
  assert.equal(crypto.createHash("sha256").update(image).digest("hex"), GAME_SHA256);
  const prg = convert(dsk);
  assert.ok(prg.length > GAME_SIZE);

  const wasm = path.join(root, "web", "badger6502.js");
  if (!fs.existsSync(wasm)) {
    console.log("PASS disk image and PRG; skip play (web/badger6502.js not built)");
  } else {
    const harness = (await import("./harness.cjs")).default;
    const s = await harness.boot();
    const vm = s.vm;
    s.load(prg, 0x0800);
    vm.setPC(0x0800);
    let cycles = 0;
    let screen = "";
    while (cycles < 40_000_000) {
      cycles += vm.run(100_000);
      screen = s.textScreen().join("\n");
      if (screen.includes("RIO RAID")) break;
    }
    assert.ok(screen.includes("RIO RAID"), `title text missing after ${cycles} cycles:\n${screen}`);
    assert.equal(vm.textMode(), 0, "hi-res graphics");
    assert.equal(vm.peek(0x0800), 0xd8, "loader still intact");
    assert.equal(vm.peek(0x9e0e), 0, "joystick mode off");
    let drawn = 0;
    for (let a = 0x2000; a < 0x2100; a++) drawn |= vm.peek(a);
    for (let a = 0x4000; a < 0x4100; a++) drawn |= vm.peek(a);
    assert.ok(drawn !== 0, "hi-res pages were drawn");

    // A settled title frame should last about 1.54x the unpaced ~59,000 cycles.
    vm.addBreakpoint(0x6098);
    let watched = 0;
    const marks = [];
    while (marks.length < 5 && watched < 5_000_000) {
      watched += vm.runCycles(5_000_000 - watched);
      if (!(vm.breakpointHit() && vm.pc() === 0x6098)) break;
      marks.push(watched);
      vm.removeBreakpoint(0x6098);
      vm.runCycles(1);
      vm.addBreakpoint(0x6098);
    }
    vm.removeBreakpoint(0x6098);
    const frame = marks[marks.length - 1] - marks[marks.length - 2];
    assert.ok(frame > 80000 && frame < 110000, `paced frame ${frame} cycles`);

    vm.keyDown(0x20);
    for (let i = 0; i < 12; i++) vm.run(120_000);
    assert.equal(vm.peek(0x9e09), 0, "space starts a game");
    const x0 = vm.peek(0x9e08);
    vm.keyDown(0x41);
    for (let i = 0; i < 6; i++) vm.run(120_000);
    assert.notEqual(vm.peek(0x9e08), x0, "A moves the ship");
    console.log(`PASS play: title in ${cycles} cycles, frame ${frame}, space starts, A moves $${hex(x0)} -> $${hex(vm.peek(0x9e08))}`);
  }
}
