// Local preview and Chromium tests share GitHub Pages' service-page routes.
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const types = {
  '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml',
  '.pdf': 'application/pdf', '.ttf': 'font/ttf', '.png': 'image/png', '.xml': 'application/xml',
  '.txt': 'text/plain', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.json': 'application/json',
};

function createServer(fontRoot) {
  return http.createServer(async (request, response) => {
    try {
      let pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
      const font = fontRoot && pathname.startsWith('/__fonts/');
      const base = font ? fontRoot : root;
      if (font) pathname = pathname.slice('/__fonts'.length);
      if (pathname === '/benchmarking/' || pathname === '/benchmarking/index.html') pathname = '/benchmarking.html';
      if (pathname.endsWith('/')) pathname += 'index.html';
      if (/^\/(?:benchmarking\/)?[a-z0-9-]+$/.test(pathname)) pathname += '.html';
      const file = path.resolve(base, `.${pathname}`);
      if (!file.startsWith(base + path.sep)) return response.writeHead(403).end();
      const body = await fs.readFile(file);
      response.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' }).end(body);
    } catch {
      // As GitHub Pages does: a missing path answers 404 with the site's own
      // not-found page, served at the path that was asked for.
      const notFound = await fs.readFile(path.join(root, '404.html')).catch(() => null);
      if (notFound) return response.writeHead(404, { 'Content-Type': 'text/html' }).end(notFound);
      response.writeHead(404).end();
    }
  });
}

module.exports = { createServer };
if (require.main === module) createServer().listen(Number(process.argv[2] || 8001), 'localhost');
