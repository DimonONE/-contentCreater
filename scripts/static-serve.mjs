// Минимальный статический файловый сервер для отдачи тестового источника
// контейнерам docker через http://host.docker.internal:PORT/<file>.
import { createServer } from 'node:http';
import { createReadStream, statSync } from 'node:fs';
import { join, normalize } from 'node:path';

const ROOT = process.argv[2] ?? process.cwd();
const PORT = Number(process.argv[3] ?? 8099);

createServer((req, res) => {
  try {
    const rel = normalize(decodeURIComponent((req.url ?? '/').split('?')[0])).replace(/^(\.\.[/\\])+/, '');
    const path = join(ROOT, rel);
    const st = statSync(path);
    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Content-Length', st.size);
    res.setHeader('Accept-Ranges', 'bytes');
    createReadStream(path).pipe(res);
  } catch {
    res.statusCode = 404;
    res.end('not found');
  }
}).listen(PORT, () => console.log(`serving ${ROOT} on :${PORT}`));
