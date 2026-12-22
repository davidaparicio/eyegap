// The browser under test: EYEGAP_BROWSER=chromium (the default), firefox or webkit, the engine of Safari.
const playwright = require('playwright');

const name = process.env.EYEGAP_BROWSER || 'chromium';
if (!['chromium', 'firefox', 'webkit'].includes(name)) throw new Error(`EYEGAP_BROWSER is ${name}; use chromium, firefox or webkit`);

module.exports = {
  name,
  launch: () => playwright[name].launch(),
  // Only Chromium lets a test move several fingers, so the touch tests run there alone.
  canTouch: name === 'chromium',
  // Firefox under automation hears nothing of the mouse outside the window, not even its release,
  // and mixes up the mice of pages that are open side by side.
  hearsOutside: name !== 'firefox',
  sideBySide: name !== 'firefox',
};
