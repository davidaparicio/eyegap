/*
 * share.js - a link that holds a program: <this page>#code=<example>.<the code, compressed>.
 * There is no server; whoever has the link has the code.
 *
 * Opening such a link runs somebody else's code. The names the engine refuses are there to help, not to protect,
 * so the page opens a shared program in a sandboxed frame. In there it has an origin of its own, and can't
 * touch cookies, storage or pages that belong to this address.
 */
(function () {
  'use strict';

  const IOP = (globalThis.IOP = globalThis.IOP || {});
  const PUBLIC = 'https://davidaparicio.github.io/eyegap/';
  const HASH = /^#code=(\w+)\.([\w-]+)$/;

  const isShared = () => location.hash.startsWith('#code=');
  const isSealed = () => self.origin === 'null' || location.protocol === 'file:';

  const through = (data, stream) => new Response(new Blob([data]).stream().pipeThrough(stream));

  async function link(name, code) {
    const bytes = new Uint8Array(await through(code, new CompressionStream('deflate-raw')).arrayBuffer());
    let text = '';
    for (const byte of bytes) text += String.fromCharCode(byte);
    const packed = btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    // A file on this computer, or a page inside another, has no address that would work for somebody else.
    const here = /^https?:$/.test(location.protocol) && (self === top || isShared());
    return `${here ? location.href.split('#')[0] : PUBLIC}#code=${name}.${packed}`;
  }

  /** The program in the address: {name, code}. Fails if part of the link is missing. */
  async function read() {
    const [, name, packed] = HASH.exec(location.hash) || [];
    if (!packed || !Object.hasOwn(IOP.demos, name)) throw new Error('This link is not complete');
    const bytes = Uint8Array.from(atob(packed.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
    return { name, code: await through(bytes, new DecompressionStream('deflate-raw')).text() };
  }

  /** Puts this same page, address and all, in a sandboxed frame. */
  function seal() {
    const frame = document.createElement('iframe');
    frame.title = 'Eyegap, with shared code';
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.allow = 'clipboard-write';
    frame.style.cssText = 'position: fixed; inset: 0; width: 100%; height: 100%; border: 0';
    frame.src = location.href;
    frame.onload = () => frame.focus();       // so that the arrow keys work straight away
    document.body.replaceChildren(frame);
  }

  // A link pasted over the address of an open page changes only the hash, which doesn't load anything by itself.
  addEventListener('hashchange', () => { if (isShared()) location.reload(); });

  IOP.share = { link, read, seal, isShared, isSealed };
})();
