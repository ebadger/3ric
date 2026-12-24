const assert = require("assert");
const fs = require("fs");
const path = require("path");
const {
  KEY_ROWS,
  eventToByte,
  isFocusEscape,
  isPointerActivation,
  keyByte,
  mount,
} = require("./virtual-keyboard.js");

class FakeClassList {
  constructor() {
    this.names = new Set();
  }

  toggle(name, force) {
    if (force) this.names.add(name);
    else this.names.delete(name);
  }

  contains(name) {
    return this.names.has(name);
  }
}

class FakeElement {
  constructor(ownerDocument) {
    this.ownerDocument = ownerDocument;
    this.children = [];
    this.classList = new FakeClassList();
    this.listeners = {};
    this.attributes = {};
    this.style = {};
  }

  append(...children) {
    this.children.push(...children);
  }

  appendChild(child) {
    this.children.push(child);
    return child;
  }

  addEventListener(type, listener) {
    if (!this.listeners[type]) this.listeners[type] = [];
    this.listeners[type].push(listener);
  }

  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }

  getAttribute(name) {
    return this.attributes[name];
  }

  replaceChildren(fragment) {
    this.children = [...fragment.children];
  }

  activate(detail) {
    for (const listener of this.listeners.click || []) listener({ detail });
  }
}

class FakeDocument {
  createDocumentFragment() {
    return new FakeElement(this);
  }

  createElement() {
    return new FakeElement(this);
  }
}

const keys = KEY_ROWS.flat();
const findValue = (value) => keys.find((key) => key.value === value);
const findModifier = (name) => keys.find((key) => key.modifier === name);
const findAriaLabel = (label) => keys.find((key) => key.ariaLabel === label);
const layoutToken = (key) => {
  if (key.spacer) return "<gap>";
  if (key.ariaLabel === "Space") return "SPACE";
  return key.label || key.value;
};

assert.deepStrictEqual(KEY_ROWS.map((row) => row.map(layoutToken)), [
  ["ESC", "1", "2", "3", "4", "5", "6", "7", "8", "9", "0", "-", "=", "DELETE"],
  ["TAB", "Q", "W", "E", "R", "T", "Y", "U", "I", "O", "P", "[", "]", "\\"],
  ["CONTROL", "A", "S", "D", "F", "G", "H", "J", "K", "L", ";", "'", "RETURN"],
  ["SHIFT", "Z", "X", "C", "V", "B", "N", "M", ",", ".", "/", "SHIFT"],
  ["CAPS LOCK", "`", "<gap>", "<gap>", "SPACE", "<gap>", "\u2190", "\u2192", "\u2193", "\u2191"],
]);
assert.deepStrictEqual(KEY_ROWS.map((row) => row.map((key) => key.units)), [
  [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1.58],
  [1.58, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
  [1.86, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1.87],
  [2.48, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 2.38],
  [1, 1, 1, 1, 5.86, 1, 1, 1, 1, 1],
]);

const emitted = new Set();
for (const key of keys) {
  const plain = keyByte(key, false, false);
  const shifted = keyByte(key, true, false);
  if (plain !== null) emitted.add(plain);
  if (shifted !== null) emitted.add(shifted);
}

const expectedPrintable = [];
for (let code = 0x20; code <= 0x60; code++) expectedPrintable.push(code);
for (let code = 0x7b; code <= 0x7e; code++) expectedPrintable.push(code);
assert.deepStrictEqual(
  expectedPrintable.filter((code) => !emitted.has(code)),
  [],
  "layout must expose every printable byte supported by the uppercase emulator keyboard",
);

assert.strictEqual(keyByte(findValue("A"), false, true), 0x01);
assert.strictEqual(keyByte(findValue("A"), false, false, true), 0x61);
assert.strictEqual(keyByte(findValue("A"), true, false, true), 0x41);
assert.strictEqual(keyByte(findValue("A"), false, true, true), 0x01);
assert.strictEqual(keyByte(findValue("["), true, false, true), 0x7b);
assert.strictEqual(keyByte(findValue("2"), true, true), 0x00);
assert.strictEqual(keyByte(findValue("["), false, true), 0x1b);
assert.strictEqual(keyByte(findValue("/"), true, true), 0x7f);
assert.strictEqual(keyByte(findModifier("shift"), false, false), null);
assert.strictEqual(keyByte(findAriaLabel("Escape"), false, false), 0x1b);
assert.strictEqual(keyByte(findAriaLabel("Tab"), false, false), 0x09);
assert.strictEqual(keyByte(findAriaLabel("Delete"), false, false), 0x7f);
assert.strictEqual(keyByte(findAriaLabel("Return"), false, false), 0x0d);
assert.strictEqual(keyByte(findAriaLabel("Caps Lock"), false, false), null);
assert.strictEqual(keyByte(findAriaLabel("Up arrow"), false, false), 0x0b);
assert.strictEqual(keyByte(findAriaLabel("Down arrow"), false, false), 0x0a);
assert.strictEqual(keyByte(findAriaLabel("Right arrow"), false, false), 0x15);

assert.strictEqual(eventToByte({ key: "Enter" }), 0x0d);
assert.strictEqual(eventToByte({ key: "Delete" }), 0x7f);
assert.strictEqual(eventToByte({ key: "ArrowRight" }), 0x15);
assert.strictEqual(eventToByte({ key: "a" }), 0x61);
assert.strictEqual(eventToByte({ key: "F1" }), null);
assert.strictEqual(isPointerActivation({ detail: 1 }), true);
assert.strictEqual(isPointerActivation({ detail: 0 }), false);
assert.strictEqual(isFocusEscape({ key: "Tab", shiftKey: true }), true);
assert.strictEqual(isFocusEscape({ key: "Tab", shiftKey: false }), false);
assert.strictEqual(isFocusEscape({ key: "Enter", shiftKey: true }), false);

const pageHtml = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
const skipControlIndex = pageHtml.indexOf('id="skip-emulator-input"');
const canvasIndex = pageHtml.indexOf('id="screen"');
const keyboardSummaryIndex = pageHtml.indexOf('id="virtual-keyboard-summary"');
assert(skipControlIndex >= 0, "page must include a focusable emulator skip control");
assert(
  skipControlIndex < canvasIndex && canvasIndex < keyboardSummaryIndex,
  "skip control, emulator canvas, and virtual-keyboard summary must remain in focus order",
);
const phoneStylesIndex = pageHtml.indexOf("@media (max-width: 480px)");
assert(phoneStylesIndex >= 0, "page must include phone-width styles");
const phoneStyles = pageHtml.slice(phoneStylesIndex, pageHtml.indexOf("</style>", phoneStylesIndex));
assert.match(
  phoneStyles,
  /#virtual-keyboard-keys\s*\{[^}]*overflow-x:\s*hidden;/s,
  "phone keyboard must not scroll horizontally",
);
assert.match(
  phoneStyles,
  /\.vk-row\s*\{[^}]*min-width:\s*0;/s,
  "phone keyboard rows must fit their container",
);
assert.match(
  phoneStyles,
  /#virtual-keyboard \.vk-key,\s*#virtual-keyboard \.vk-spacer\s*\{[^}]*min-width:\s*0;/s,
  "phone key and spacer minimums must collapse so flex units can scale",
);

const document = new FakeDocument();
const mountPoint = new FakeElement(document);
const emittedBytes = [];
let focusCount = 0;
mount(mountPoint, (byte) => emittedBytes.push(byte), {
  focus(options) {
    assert.deepStrictEqual(options, { preventScroll: true });
    focusCount++;
  },
});

const mountedButtons = mountPoint.children.flatMap((row) => row.children);
const buttons = (label) =>
  mountedButtons.filter((candidate) => candidate.getAttribute("aria-label") === label);
const button = (label) => buttons(label)[0];

button("SHIFT").activate(1);
assert.strictEqual(focusCount, 1, "pointer modifier activation should restore canvas focus");
assert(buttons("SHIFT").every((key) => key.getAttribute("aria-pressed") === "true"));
button("A").activate(0);
button("S").activate(0);
assert.deepStrictEqual(emittedBytes, [0x41, 0x53]);
assert.strictEqual(focusCount, 1, "keyboard activation should retain virtual-key focus");
assert(buttons("SHIFT").every((key) => key.getAttribute("aria-pressed") === "false"));
assert.strictEqual(button("Caps Lock").getAttribute("aria-disabled"), "true");
assert.strictEqual(
  button("Caps Lock").getAttribute("aria-describedby"),
  "virtual-keyboard-caps-note",
);
assert.strictEqual(button("Delete").style.flexGrow, "1.58");
assert.strictEqual(button("Space").style.flexGrow, "5.86");
button("Caps Lock").activate(1);
assert.deepStrictEqual(emittedBytes, [0x41, 0x53]);
assert.strictEqual(focusCount, 2, "pointer Caps Lock activation should restore canvas focus");
button("D").activate(1);
assert.strictEqual(focusCount, 3, "pointer character activation should restore canvas focus");

let caseSensitive = false;
const cBytes = [];
mount(mountPoint, (byte) => cBytes.push(byte), null, { caseSensitive: () => caseSensitive });
const cButton = (label) => mountPoint.children.flatMap((row) => row.children)
  .find((candidate) => candidate.getAttribute("aria-label") === label);
cButton("A").activate(0);
caseSensitive = true;
cButton("A").activate(0);
cButton("SHIFT").activate(0);
cButton("A").activate(0);
cButton("CONTROL").activate(0);
cButton("A").activate(0);
assert.deepStrictEqual(cBytes, [0x41, 0x61, 0x41, 0x01]);

console.log("PASS (virtual keyboard layout and byte mappings)");
