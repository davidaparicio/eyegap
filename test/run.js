// Runs every suite: npm test. The engine goes first, alone, because it also measures speed;
// the browser suites then run side by side. Only failures are printed in full.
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
  const engine = await suite('engine', 'engine.test.js');
  const rest = await Promise.all([
    suite('editor', 'editor.test.js'),
    suite('stage', 'stage.test.js'),
    suite('app', 'app.test.js'),
    suite('app, single file', 'app.test.js', { EYEGAP_URL: single }),
    suite('errors', 'errors.test.js'),
    suite('phone', 'phone.test.js'),
  ]);
  process.exit(engine && rest.every(Boolean) ? 0 : 1);
})();
