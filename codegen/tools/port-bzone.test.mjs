// node codegen/tools/port-bzone.test.mjs
//
// Checks the run-length expander and the patch sites. Set BZON_PRG to
// bzon0800.prg to rebuild the real program and, when web/badger6502.js is
// present, play it to the title and drive forward.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { IMAGE_SHA256, IMAGE_SIZE, INPUT_SHA256, buildPrg, convert, unpack } from "./port-bzone.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

{
  // $11, then three $22s, then $33. A count of 0 is 256.
  const file = new Uint8Array(0x108);
  file.set([0x11, 0x92, 0x03, 0x22, 0x33, 0x92, 0x00, 0x44], 0x100);
  const image = unpack(file);
  assert.equal(image.length, IMAGE_SIZE);
  assert.equal(image[0x0b], 0x11);
  assert.deepEqual([...image.subarray(0x0c, 0x0f)], [0x22, 0x22, 0x22]);
  assert.equal(image[0x0f], 0x33);
  assert.equal(image[0x10], 0x44);
  assert.equal(image[0x10f], 0x44);
  assert.equal(image[0x110], 0);
  console.log("PASS expander");
}

const prgPath = process.env.BZON_PRG;
if (!prgPath) {
  console.log("skip disk play (set BZON_PRG to bzon0800.prg)");
} else {
  const src = new Uint8Array(fs.readFileSync(prgPath));
  assert.equal(crypto.createHash("sha256").update(src).digest("hex"), INPUT_SHA256);
  const image = unpack(src);
  assert.equal(crypto.createHash("sha256").update(image).digest("hex"), IMAGE_SHA256);
  const prg = convert(src);
  assert.equal(prg.length, IMAGE_SIZE);
  assert.deepEqual([...prg.subarray(0, 9)], [0x9c, 0xfe, 0xca, 0x2c, 0x07, 0xc0, 0x4c, 0x0b, 0x08]);
  assert.deepEqual([...prg.subarray(0x1a, 0x1d)], [0xea, 0xea, 0xea]);
  assert.deepEqual([...prg.subarray(0x46, 0x49)], [0x20, 0x63, 0x08]);
  assert.deepEqual([...prg.subarray(0x63, 0x69)], [0xa9, 0x00, 0x8d, 0x03, 0x68, 0x60]);
  // The patched image is not the unpacked hash, and a tampered site is refused.
  const tampered = new Uint8Array(image);
  tampered[0x63] ^= 0xff;
  assert.throws(() => buildPrg(tampered), /not the Battlezone/);
  console.log("PASS image and patches");

  const wasm = path.join(root, "web", "badger6502.js");
  if (!fs.existsSync(wasm)) {
    console.log("skip play (web/badger6502.js not built)");
  } else {
    const harness = (await import("./harness.cjs")).default;
    const s = await harness.boot();
    const vm = s.vm;
    s.load(prg, 0x0800);
    vm.addBreakpoint(0x1623);
    vm.setPC(0x0800);
    vm.runCycles(30_000_000);
    const screen = s.textScreen().join("\n");
    assert.equal(vm.pc(), 0x1623, `title poll not reached:\n${screen}`);
    assert.ok(screen.includes("RETURN TO BEGIN"), screen);
    // The startup copy moved the code that had been sitting on hi-res page 1.
    assert.equal(vm.peek(0x8100), prg[0x1900], "relocated code");

    vm.keyDown(0x0d);
    vm.removeBreakpoint(0x1623);
    vm.addBreakpoint(0x0a67);
    vm.runCycles(40_000_000);
    assert.equal(vm.pc(), 0x0a67, "return did not start a frame");
    assert.equal(vm.peek(0x6803), 0, "boot probe left joystick mode on");
    const x0 = vm.peek(0x6d5f);
    const y0 = vm.peek(0x6d62);
    let pixels = 0;
    for (let a = 0x2000; a < 0x4000; a++) if (vm.peek(a)) pixels++;
    assert.ok(pixels > 0, "hi-res page is blank");

    for (let i = 0; i < 6; i++) {
      vm.keyDown(0x41);
      vm.removeBreakpoint(0x0a67);
      vm.runCycles(1);
      vm.addBreakpoint(0x0a67);
      vm.runCycles(5_000_000);
      assert.equal(vm.pc(), 0x0a67, "left the frame loop");
    }
    const moved = vm.peek(0x6d5f) !== x0 || vm.peek(0x6d62) !== y0;
    assert.ok(moved, `A did not move (${x0},${y0})`);
    console.log(`PASS play: title, return starts, A moves ${x0},${y0} -> ${vm.peek(0x6d5f)},${vm.peek(0x6d62)}`);
  }
}
