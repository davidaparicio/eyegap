// Writes eyegap.html: the whole app in one file. Run it after changing anything: node bundle.js
const fs = require('fs'), path = require('path');
const read = (file) => fs.readFileSync(path.join(__dirname, file), 'utf8');

const html = read('index.html')
  .replace(/<link rel="stylesheet" href="((?:vendor|css)\/[^"]+)">/g, (_, file) => `<style>\n${read(file)}\n</style>`)
  .replace(/<script src="([^"]+)"><\/script>/g, (_, file) => {
    const code = read(file);
    if (/<\/script/i.test(code)) throw new Error(`${file} contains a closing script tag, which would cut the page short`);
    return `<script>\n${code}\n</script>`;
  });

fs.writeFileSync(path.join(__dirname, 'eyegap.html'), html);
