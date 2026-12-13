import assert from 'node:assert/strict';

class FakeElement {
  constructor() {
    this.children = [];
    this.listeners = new Map();
    this.value = '';
  }

  setAttribute(name, value) {
    this[name] = value;
  }

  appendChild(child) {
    this.children.push(child);
  }

  replaceChildren(...children) {
    this.children = children;
  }

  addEventListener(name, callback) {
    this.listeners.set(name, callback);
  }

  async change() {
    await this.listeners.get('change')();
  }
}

const container = new FakeElement();
globalThis.document = {
  createElement: () => new FakeElement(),
  getElementById: () => container
};
globalThis.localStorage = {
  getItem: () => null,
  setItem: () => {}
};
globalThis.fetch = async (url) => ({
  ok: true,
  json: async () => ({ version: 8, name: url, sources: {}, layers: [] })
});

class FakeMap {
  constructor() {
    this.listeners = new Map();
    this.restores = 0;
    this.resizes = 0;
    this.styleReady = true;
  }

  on(name, callback) {
    const callbacks = this.listeners.get(name) || new Set();
    callbacks.add(callback);
    this.listeners.set(name, callbacks);
  }

  off(name, callback) {
    this.listeners.get(name)?.delete(callback);
  }

  setStyle(style) {
    this.style = style;
    this.styleReady = false;
    setTimeout(() => { this.styleReady = true; }, 10);
  }

  isStyleLoaded() {
    return this.styleReady;
  }

  resize() {
    this.resizes += 1;
  }
}

const { initBasemapSwitcher } = await import('../basemap-switcher.js');
const map = new FakeMap();
let restoreFailures = 0;
initBasemapSwitcher(map, {
  restoreOverlays: () => {
    map.restores += 1;
    if (restoreFailures) {
      restoreFailures -= 1;
      throw new Error('overlay restore failed');
    }
  }
});

const select = container.children[1];
assert.equal(select.value, '');
select.value = 'bright';
await select.change();

assert.equal(select.disabled, false);
assert.equal(select.value, 'bright');
assert.equal(map.style.name, 'https://tiles.openfreemap.org/styles/bright');
assert.equal(map.restores, 1);
assert.equal(map.resizes, 1);
assert.equal(map.listeners.get('style.load').size, 0);
assert.equal(map.listeners.get('styledata').size, 0);

restoreFailures = 1;
select.value = 'positron';
await select.change();

assert.equal(select.disabled, false);
assert.equal(select.value, 'bright');
assert.equal(map.style.name, 'https://tiles.openfreemap.org/styles/bright');
assert.equal(map.restores, 3);
assert.equal(map.resizes, 2);
console.log('basemap switcher check passed');
