// Build estático para Vercel: copia el cliente, el código compartido y solo los módulos de three/cannon que usa el juego.
// La URL del servidor del juego (Render) sale de la variable TDN_SERVER o del valor por defecto.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'dist');
const SERVER = process.env.TDN_SERVER || 'wss://turno-de-noche-3klo.onrender.com';

fs.rmSync(OUT, { recursive: true, force: true });
const copy = (from, to) => fs.cpSync(path.join(ROOT, from), path.join(OUT, to), { recursive: true });
copy('client', '');
copy('shared', 'shared');
copy('node_modules/three/build', 'vendor/three/build');
copy('node_modules/cannon-es/dist', 'vendor/cannon-es/dist');

// addons de three: los que importa el cliente y sus dependencias relativas
const JSM = path.join(ROOT, 'node_modules/three/examples/jsm');
const todo = new Set();
for (const f of fs.readdirSync(path.join(ROOT, 'client/js'))) {
  const src = fs.readFileSync(path.join(ROOT, 'client/js', f), 'utf8');
  for (const m of src.matchAll(/['"]three\/addons\/([^'"]+)['"]/g)) todo.add(path.join(JSM, m[1]));
}
const done = new Set();
while (todo.size) {
  const file = todo.values().next().value; todo.delete(file);
  if (done.has(file)) continue; done.add(file);
  const src = fs.readFileSync(file, 'utf8');
  for (const m of src.matchAll(/(?:from|import)\s*\(?\s*['"](\.{1,2}\/[^'"]+)['"]/g)) todo.add(path.resolve(path.dirname(file), m[1]));
  const dst = path.join(OUT, 'vendor/three/examples/jsm', path.relative(JSM, file));
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(file, dst);
}

fs.writeFileSync(path.join(OUT, 'config.js'), `window.TDN_SERVER = ${JSON.stringify(SERVER)};\n`);
console.log(`dist listo: ${done.size} addons de three, servidor ${SERVER}`);
