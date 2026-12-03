import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { ROM_SHA256 } from "./patch-adventure.mjs";
import { INPUT_DSK_SHA256, patchApshai, retokenizeApplesoft } from "./patch-apshai.mjs";
import { sha256 } from "./wozedit.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const require = createRequire(import.meta.url);
const rom = fs.readFileSync(path.join(root, "emulator", "Data", "badger6502.bin"));
const dbgText = fs.readFileSync(path.join(root, "emulator", "Data", "badger6502.dbg"), "utf8");

const SCREEN_ROWS = [
  0x0400, 0x0480, 0x0500, 0x0580, 0x0600, 0x0680, 0x0700, 0x0780,
  0x0428, 0x04a8, 0x0528, 0x05a8, 0x0628, 0x06a8, 0x0728, 0x07a8,
  0x0450, 0x04d0, 0x0550, 0x05d0, 0x0650, 0x06d0, 0x0750, 0x07d0,
];

function dumpScreen(vm) {
  return SCREEN_ROWS.map(base => {
    let s = "";
    for (let c = 0; c < 40; c++) {
      const ch = vm.peek(base + c) & 0x7f;
      s += ch >= 0x20 && ch < 0x7f ? String.fromCharCode(ch) : " ";
    }
    return s.trimEnd();
  }).filter(Boolean).join("\n");
}

function type(vm, text) {
  for (const ch of text) {
    for (let i = 0; i < 400 && (vm.peek(0xc000) & 0x80); i++) vm.runCycles(20000);
    vm.keyDown(ch.charCodeAt(0));
    vm.runCycles(400000);
  }
}

function sendLine(vm, str) {
  type(vm, `${str}\r`);
}

function waitUntil(vm, predicate, maxSteps = 200) {
  let last = "";
  for (let i = 0; i < maxSteps; i++) {
    vm.runCycles(2000000);
    const pc = vm.pc();
    const atKeyin = pc === 0xfd1b || pc === 0xfd1d || pc === 0xfd21 || pc === 0xfd24;
    last = dumpScreen(vm);
    if (predicate({ pc, atKeyin, screen: last })) return { pc, atKeyin, screen: last };
  }
  assert.fail(`Timed out; last screen:\n${last}`);
}

function testRetokenizer() {
  const prog = Buffer.from([
    0x10, 0x08, 0x0a, 0x00,
    0x83, 0x31, 0x3a, 0x81, 0x49, 0x00,
    0x00, 0x00,
  ]);
  const out = retokenizeApplesoft(prog);
  assert.equal(out[4], 0x83, "DATA itself stays a DATA token");
  assert.equal(out[5], 0x31, "A DATA payload byte stays literal");
  assert.equal(out[7], 0x81, "A statement after the DATA colon is still retokenized");
  const rem = Buffer.from([0x0c, 0x00, 0x05, 0x00, 0xb2, 0x41, 0x3a, 0x81, 0x00, 0x00, 0x00]);
  const remarked = retokenizeApplesoft(rem);
  assert.equal(remarked[4], 0x80, "REM uses the unused END slot so READ will not parse it");
  assert.equal(remarked[6], 0x3a, "A colon inside a remark stays a colon");
  assert.equal(remarked[7], 0x81, "A token inside a remark is not translated");
  assert.throws(() => retokenizeApplesoft(Buffer.from([0x08, 0x08, 0x0a, 0x00, 0x85, 0x00, 0x00, 0x00])), /Unmapped/);
  console.log("PASS DATA colon does not hide the next statement");
}

async function bootDisk(woz) {
  const create = require(path.join(root, "web", "badger6502.js"));
  const module = await create();
  const vm = new module.WebVM();
  vm.loadData(0, rom.subarray(0, 65536));
  vm.seedBasicRom();
  vm.loadFont(fs.readFileSync(path.join(root, "emulator", "Data", "fontrom.dat")));
  vm.reset();
  vm.runCycles(5000000);
  assert(vm.insertDisk(0, woz), "Disk was not inserted");
  sendLine(vm, "MON");
  assert.match(vm.drainOutput(), /\*/, "MON did not enter the monitor");
  sendLine(vm, "C600G");
  return vm;
}

async function testImage(dsk) {
  assert.equal(sha256(dsk), INPUT_DSK_SHA256);
  assert.equal(sha256(rom), ROM_SHA256);
  const wrong = Buffer.from(dsk);
  wrong[0] ^= 1;
  assert.throws(() => patchApshai(wrong, rom, dbgText), /Unsupported Temple of Apshai/);
  const result = patchApshai(dsk, rom, dbgText);
  const vm = await bootDisk(result.woz);
  try {
    const title = waitUntil(vm, ({ screen }) => screen.includes("TEMPLE OF APSHAI"));
    assert.match(title.screen, /DUNJONQUEST/);
    assert.match(title.screen, /HIT ANY KEY/);
    console.log("PASS cold boot reaches the inn title");
    type(vm, " ");
    const hail = waitUntil(vm, ({ screen }) => screen.includes("INNKEEPER") || screen.includes("GOODLY CHARACTER"));
    assert.match(hail.screen, /GOODLY CHARACTER|INNKEEPER/);
    console.log("PASS a keypress reaches the innkeeper");
    const answer = (keys, needle) => {
      type(vm, keys);
      return waitUntil(vm, ({ screen }) => screen.includes(needle));
    };
    answer("Y\r", "CHARACTER NAME");
    answer("RIO\r", "SWORD");
    answer("N\r", "SHIELD");
    answer("N\r", "ARMOR");
    answer("N\r", "BOW");
    answer("N\r", "SALVE");
    answer("0\r", "SPEED");
    answer("M\r", "RETURN");
    type(vm, "\r");
    waitUntil(vm, ({ screen }) => screen.includes("WHICH LEVEL"));
    type(vm, "1\r");
    const dungeon = waitUntil(vm, () => vm.textMode() === 0 && vm.lores() === 0);
    assert.equal(dungeon.screen.includes("SYNTAX"), false);
    let drawn = 0;
    for (let a = 0x2000; a < 0x4000; a++) if (vm.peek(a) !== 0) drawn++;
    assert.ok(drawn > 100, `hi-res page stayed blank (${drawn} pixels)`);
    console.log("PASS a generated character enters the hi-res dungeon");
  } finally {
    vm.delete();
  }
}

const args = process.argv.slice(2);
testRetokenizer();
if (args.length === 0) {
  console.log("SKIP owner disk (pass --dsk <APSHAI.DSK>)");
} else if (args.length === 2 && args[0] === "--dsk") {
  await testImage(fs.readFileSync(args[1]));
} else {
  throw new Error("Usage: node codegen\\tools\\patch-apshai.test.mjs [--dsk <APSHAI.DSK>]");
}
