class Element extends EventTarget {
  constructor(document, tagName) {
    super();
    this.ownerDocument = document;
    this.tagName = tagName;
    this.children = [];
    this.attributes = new Map();
    this.style = new Map();
    this.style.setProperty = this.style.set.bind(this.style);
  }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children; }
  setAttribute(key, value) { this.attributes.set(key, String(value)); }
  getAttribute(key) { return this.attributes.get(key) ?? null; }
  removeAttribute(key) { this.attributes.delete(key); }
  showModal() { this.open = true; }
  click() { this.dispatchEvent(new Event('click')); }
  close() { this.open = false; }
  getBoundingClientRect() {
    const width = this.ownerDocument.width;
    const column = Number.parseInt(this.style.get('grid-column') ?? '1', 10);
    const row = Number(this.style.get('grid-row') ?? 1);
    if (this.tagName === 'button') {
      const x = (column - 1) * 110;
      const y = (row - 1) * 75;
      return { left: x, top: y, right: x + 90, bottom: y + 42, width: 90, height: 42 };
    }
    return { left: 0, top: 0, right: width, bottom: 410, width, height: 410 };
  }
}

export function fixture(width) {
  const document = {
    width,
    createElement(tag) { return new Element(this, tag); },
    createElementNS(_namespace, tag) { return this.createElement(tag); },
  };
  let resize;
  document.defaultView = {
    matchMedia: () => ({ get matches() { return document.width <= 680; } }),
    ResizeObserver: class {
      constructor(callback) { resize = callback; }
      observe() {}
      disconnect() {}
    },
  };
  const root = document.createElement('main');
  return { root, setWidth(next) { document.width = next; resize(); } };
}

export function descendants(root) { return [root, ...root.children.flatMap(descendants)]; }
