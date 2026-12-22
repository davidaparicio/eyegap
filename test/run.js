// Runs every suite in one browser: npm test, or EYEGAP_BROWSER=firefox npm test. The first two measure speed, so each has the machine to itself;
// the others then run side by side. Only failures are printed in full.
const { spawn } = require('child_process');
const path = require('path');
const { pathToFileURL } = require('url');

const single = pathToFileURL(path.join(__dirname, '../eyegap.html')).href;

function suite(name, file, env = {}) {
  return new Promise((done) => {
    const began = Date.now(), child = spawn(process.execPath, [path.join(__dirname, file)], { env: { ...process.env, ...env } });
    let output = '';
    child.stdout.on('data', (d) => { output += d; });
    child.stderr.on('data', (d) => { output += d; });
    child.on('close', (code) => {
      console.log(`${code ? 'FAIL' : 'ok  '} ${name} (${((Date.now() - began) / 1000).toFixed(1)} s)`);
      if (code) console.log(output);
      done(code === 0);
    });
  });
}

(async () => {
  console.log(`In ${require('./browser').name}`);
  const engine = await suite('engine', 'engine.test.js');
  const speed = await suite('speed', 'speed.test.js');
  const rest = await Promise.all([
    suite('editor', 'editor.test.js'),
    suite('stage', 'stage.test.js'),
    suite('app', 'app.test.js'),
    suite('app, single file', 'app.test.js', { EYEGAP_URL: single }),
    suite('errors', 'errors.test.js'),
    suite('phone', 'phone.test.js'),
    suite('examples', 'examples.test.js'),
    suite('share', 'share.test.js'),
  ]);
  process.exit(engine && speed && rest.every(Boolean) ? 0 : 1);
})();
