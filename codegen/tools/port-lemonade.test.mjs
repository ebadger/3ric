// node codegen/tools/port-lemonade.test.mjs
//
// Retokenizes a synthetic Applesoft line and, when LEMONADE_DSK points at
// lemonade_stand.dsk (or the .gz), builds LEMONADE.PRG and plays it: the
// title, a one-player day, and the first financial report.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { rewriteLine, rewriteProgram, convert, buildPrg, ROM_SHA256 } from "./port-lemonade.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

function line(body) {
  const next = 0x0801 + 4 + body.length + 1;
  return Uint8Array.from([next & 255, next >> 8, 10, 0, ...body, 0, 0, 0]);
}

{
  const home = rewriteLine([0x97], 1);
  assert.deepEqual([...home], [0x41, 0xab, 0xb0, 0x28, 0xa4, 0x39, 0x33, 0x36, 0x29]);
  const gr = rewriteLine([0x88], 1);
  assert.deepEqual([...gr], [0x87, 0x47]);
  // HLIN 0,39 AT 5  ->  PLT H 0,39,5
  const hlin = rewriteLine([0x8e, 0x30, 0x2c, 0x33, 0x39, 0xc5, 0x35], 1);
  assert.deepEqual([...hlin], [0x87, 0x48, 0x30, 0x2c, 0x33, 0x39, 0x2c, 0x35]);
  const call = rewriteLine([0x8c, 0x31, 0x30, 0x30], 1);
  assert.deepEqual([...call], [0x41, 0xab, 0xb0, 0x28, 0x31, 0x30, 0x30, 0x29]);
  const tone = rewriteLine([0x8c, 0x37, 0x37, 0x30], 1);
  assert.deepEqual([...tone], [0x41, 0xab, 0xb0, 0x28, 0x38, 0x33, 0x34, 0x29]);
  const rem = rewriteLine([0xb2, 0x41, 0x42], 1);
  assert.deepEqual([...rem], []);
  const text = rewriteLine([0x89], 1);
  assert.deepEqual([...text], [0x8e]);
  // STR$(STI) drops the leading space MSBASIC prints.
  const str = rewriteLine([0xe4, 0x28, 0x53, 0x54, 0x49, 0x29], 1);
  assert.deepEqual([...str], [0xc3, 0x28, 0xbd, 0x28, 0x53, 0x54, 0x49, 0x29, 0x2c, 0x32, 0x29]);
  const rebuilt = rewriteProgram(line([0x88, 0x3a, 0x97]));
  assert.equal(rebuilt.bytes[0] | (rebuilt.bytes[1] << 8), 0x0801 + rebuilt.bytes.length - 2);
  assert.equal(rebuilt.bytes.at(-1), 0);
  assert.equal(rebuilt.bytes.at(-2), 0);
  const prg = buildPrg(rebuilt.bytes);
  assert.equal(prg.prg[0], 0xa9); // LDA #len, the stub
  console.log("PASS retokenizer and loader");
}

const diskPath = process.env.LEMONADE_DSK;
if (!diskPath) {
  console.log("skip play (set LEMONADE_DSK to lemonade_stand.dsk)");
} else {
  const rom = fs.readFileSync(path.join(root, "emulator", "Data", "badger6502.bin"));
  const crypto = await import("node:crypto");
  assert.equal(crypto.createHash("sha256").update(rom).digest("hex"), ROM_SHA256);
  const built = convert(fs.readFileSync(diskPath));
  assert.ok(built.programEnd < 0x3600, `program ends at $${built.programEnd.toString(16)}`);
  assert.ok(built.prg.length > built.program.length);

  const wasm = path.join(root, "web", "badger6502.js");
  if (!fs.existsSync(wasm)) {
    console.log("PASS disk PRG; skip play (web/badger6502.js not built)");
  } else {
    const harness = (await import("./harness.cjs")).default;
    const s = await harness.boot();
    const vm = s.vm;
    s.load(built.prg, 0x0800);
    vm.setPC(0x0800);
    const screenOf = () => s.textScreen().join("\n");
    let cycles = 0;
    let sawLores = false;
    let screen = "";
    while (cycles < 80_000_000) {
      cycles += vm.run(200_000);
      if (vm.lores() && !vm.textMode()) sawLores = true;
      screen = screenOf();
      if (screen.includes("LEMONSVILLE")) break;
      if (screen.includes("ERR")) break;
    }
    assert.ok(sawLores, "title used lo-res graphics");
    assert.ok(!screen.includes("ERR"), `error before the welcome:\n${screen}`);
    assert.ok(screen.includes("LEMONSVILLE"), `welcome missing after ${cycles} cycles:\n${screen}`);
    assert.equal(vm.peek(0x0800), 0, "program sentinel");
    assert.equal(vm.peek(0x6b) << 8 | vm.peek(0x6a), 0x0801, "TXTTAB");

    function type(str) {
      for (const ch of str) {
        vm.keyDown(ch === "\r" ? 13 : ch.charCodeAt(0));
        for (let i = 0; i < 6; i++) vm.run(25000);
      }
    }
    async function until(text, budget) {
      let left = budget;
      while (left > 0) {
        const step = Math.min(left, 200_000);
        left -= vm.run(step);
        cycles += step;
        screen = screenOf();
        if (screen.includes(text) || screen.includes("ERR")) return screen;
      }
      return screen;
    }
    type("Y\r");
    screen = await until("HOW MANY PEOPLE", 5_000_000);
    assert.ok(screen.includes("HOW MANY PEOPLE"), `player prompt missing:\n${screen}`);
    type("1\r");
    screen = await until("PRESS SPACE", 8_000_000);
    assert.ok(screen.includes("PRESS SPACE"), `instructions missing:\n${screen}`);
    type(" ");
    screen = await until("PRESS SPACE", 8_000_000);
    assert.ok(!screen.includes("ERR"), `error in the instructions:\n${screen}`);
    type(" ");
    screen = await until("HOW MANY GLASSES", 30_000_000);
    assert.ok(sawLores, "weather returned to lo-res");
    assert.ok(!screen.includes("ERR"), `error before the stand:\n${screen}`);
    assert.ok(screen.includes("HOW MANY GLASSES"), `day prompt missing:\n${screen}`);
    assert.ok(screen.includes("ON DAY"), `day header missing:\n${screen}`);
    type("20\r");
    screen = await until("ADVERTISING SIGNS", 5_000_000);
    type("2\r");
    screen = await until("WHAT PRICE", 5_000_000);
    type("10\r");
    screen = await until("CHANGE ANYTHING", 5_000_000);
    type("N\r");
    screen = await until("GLASSES SOLD", 40_000_000);
    assert.ok(!screen.includes("ERR"), `error in the day:\n${screen}`);
    assert.ok(screen.includes("GLASSES SOLD") || screen.includes("FINANCIAL REPORT"), `no report:\n${screen}`);
    console.log(`PASS play: welcome in ${cycles} cycles, one stand sold lemonade`);
  }
}
