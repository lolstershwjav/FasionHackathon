// `npm start`: the API server and the Vite dev server together (works on Windows, macOS, Linux).
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const vite = fileURLToPath(new URL('../node_modules/vite/bin/vite.js', import.meta.url));
const run = (script) => spawn(process.execPath, [script], { stdio: 'inherit' });
const children = [run('backend/index.mjs'), run(vite)];
const stop = () => children.forEach((c) => c.kill());
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
children.forEach((c) => c.on('exit', (code) => code && (stop(), process.exit(code))));
