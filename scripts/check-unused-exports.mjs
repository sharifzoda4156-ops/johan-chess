// Fails when a module in public/ exports a name that no other file imports (dead code).
// Names only used by tests are allowed; listed exceptions are entry points used by the page or Android.
import {readdir,readFile} from 'node:fs/promises';
import {join} from 'node:path';

const ROOTS=['public','lib','scripts','test'],ALLOW=new Set(JSON.parse(await readFile(new URL('./unused-exports-allow.json',import.meta.url),'utf8')));
async function walk(dir){
 const out=[];
 for(const e of await readdir(dir,{withFileTypes:true})){
  const p=join(dir,e.name);
  if(e.isDirectory()){if(!['engine','node_modules','pieces','awards','openings'].includes(e.name))out.push(...await walk(p));}
  else if(/\.(m?js)$/.test(e.name))out.push(p);
 }
 return out;
}
const files=(await Promise.all(ROOTS.map(walk))).flat();
const sources=new Map(await Promise.all([...files,'server.mjs'].map(async f=>[f,await readFile(f,'utf8')])));
const importedNames=new Set();
for(const src of sources.values())for(const m of src.matchAll(/import\s*(?:[\w$]+\s*,\s*)?(?:\{([^}]*)\}|\*\s+as\s+[\w$]+)?\s*from\s*['"][^'"]+['"]/g))
 for(const part of (m[1]||'').split(',')){const n=part.trim().split(/\s+as\s+/)[0];if(n)importedNames.add(n);}
for(const src of sources.values())for(const m of src.matchAll(/\{([^}]*)\}\s*=\s*await\s+import\(/g))for(const part of m[1].split(','))importedNames.add(part.trim().split(/\s*:\s*/)[0]);
for(const src of sources.values())for(const m of src.matchAll(/export\s*\{([^}]*)\}\s*from/g))for(const part of m[1].split(','))importedNames.add(part.trim().split(/\s+as\s+/)[0]);
const bad=[];
for(const [file,src] of sources){
 if(!file.startsWith('public/')||file==='public/chess.js')continue;
 for(const m of src.matchAll(/^export\s+(?:async\s+)?(?:function\*?|const|let|class)\s+([\w$]+)/gm)){
  const name=m[1];
  if(!importedNames.has(name)&&!ALLOW.has(file+':'+name))bad.push(file+': '+name);
 }
}
if(bad.length){console.error('Exports that nothing imports (remove them or drop "export"):\n  '+bad.join('\n  '));process.exit(1);}
console.log('No unused exports.');
