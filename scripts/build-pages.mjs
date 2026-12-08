import {cp,mkdir,readFile,writeFile,rm,access,readdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {join,relative,sep} from 'node:path';
import {fileURLToPath} from 'node:url';

async function listFiles(dir,base=dir,skipTop=new Set(['engine'])){
 const entries=await readdir(dir,{withFileTypes:true});
 const files=[];
 for(const entry of entries){
  const full=join(dir,entry.name);
  const rel=relative(base,full).split(sep).join('/');
  if(entry.isDirectory()){
   if(dir===base&&skipTop.has(entry.name))continue;
   files.push(...await listFiles(full,base,skipTop));
  }else if(entry.isFile()){
   files.push({full,rel});
  }
 }
 return files.sort((a,b)=>a.rel.localeCompare(b.rel));
}

export async function computeAssetHash(publicDir){
 const h=createHash('sha256');
 const files=await listFiles(publicDir);
 for(const f of files){
  h.update(f.rel);
  h.update('\0');
  h.update(await readFile(f.full));
  h.update('\0');
 }
 return h.digest('hex').slice(0,8);
}

export function stampHtml(html,version){
 if(!html.includes('<html lang="ru">'))throw Error('Expected HTML root');
 let out=html.replace('<html lang="ru">','<html lang="ru" data-hosting="pages">');
 const assets=['style.css','mobile-ui.css','app.js','logo.svg','knight-mark.svg','favicon.svg'];
 for(const asset of assets){
  const escaped=asset.replace(/\./g,'\\.');
  out=out.replace(new RegExp(`((?:href|src)=")${escaped}(")`,'g'),`$1${asset}?v=${version}$2`);
 }
 return out;
}

export function stampJsImports(source,version){
 // Append cache-busting query only to top-level relative JS modules, never to ./engine/* worker assets.
 return source.replace(/((?:from\s*|import\(\s*)['"]\.\/(?!engine\/)([A-Za-z0-9._-]+\.js))(['"])/g,`$1?v=${version}$3`);
}

// Files the service worker caches on install so the app opens offline after the first visit.
// Versioned URLs (?v=hash) match what index.html and the stamped imports request; the huge engine files are left out.
export async function precacheList(outDir,version){
 const list=['./'],stamped=/\.(?:js|css|svg)$/;
 const walk=async(dir,prefix)=>{
  for(const entry of await readdir(join(outDir,dir),{withFileTypes:true})){
   const rel=prefix+entry.name;
   if(entry.isDirectory())await walk(join(dir,entry.name),rel+'/');
   else if(/\.(?:md|map)$/i.test(entry.name))continue;
   else list.push('./'+rel+(stamped.test(entry.name)&&prefix===''?'?v='+version:''));
  }
 };
 for(const entry of await readdir(outDir,{withFileTypes:true})){
  if(entry.isDirectory()){if(['pieces','awards','openings'].includes(entry.name))await walk(entry.name,entry.name+'/');continue;}
  if(!entry.isFile()||/^(?:sw\.js|README|SOURCE-AND-LICENSES|\.nojekyll)/.test(entry.name)||/\.(?:md|map)$/i.test(entry.name))continue;
  list.push('./'+entry.name+(stamped.test(entry.name)&&entry.name!=='engine-worker.js'?'?v='+version:''));
 }
 return list.sort();
}

export function stampServiceWorker(source,version,precache){
 if(!source.includes("const VERSION='dev',PRECACHE=[];"))throw Error('Expected service worker placeholders');
 return source.replace("const VERSION='dev',PRECACHE=[];",`const VERSION=${JSON.stringify(version)},PRECACHE=${JSON.stringify(precache)};`);
}

export async function buildPages({root=new URL('../',import.meta.url),out=new URL('dist/',root)}={}){
 const publicDir=fileURLToPath(new URL('public/',root));
 const outDir=fileURLToPath(out);
 await access(new URL('public/engine-path.js',root));
 await access(new URL('public/chess.js',root));
 const version=await computeAssetHash(publicDir);
 await rm(outDir,{recursive:true,force:true});
 await mkdir(outDir,{recursive:true});
 await cp(publicDir,outDir,{recursive:true});
 try{
  const asmSrc=fileURLToPath(new URL('node_modules/stockfish/bin/stockfish-19-asm.js',root));
  await access(asmSrc);
  await cp(asmSrc,join(outDir,'engine','stockfish-19-asm.js'));
 }catch{}

 // Сильный движок для ПК (полная сеть, одно- и многопоточная сборки): только в веб-версии, в Android не попадает.
 await mkdir(join(outDir,'engine-strong'),{recursive:true});
 for(const f of ['stockfish-19-single.js','stockfish-19-single.wasm','stockfish-19.js','stockfish-19.wasm']){
  try{await cp(fileURLToPath(new URL('node_modules/stockfish/bin/'+f,root)),join(outDir,'engine-strong',f));}catch{}
 }

 const htmlFile=join(outDir,'index.html');
 const html=await readFile(htmlFile,'utf8');
 await writeFile(htmlFile,stampHtml(html,version));

 // Stamp top-level ES module imports in dist/*.js without touching engine-path.js or dist/engine/
 const topEntries=await readdir(outDir,{withFileTypes:true});
 for(const entry of topEntries){
  if(!entry.isFile()||!entry.name.endsWith('.js')||entry.name==='engine-path.js')continue;
  const jsPath=join(outDir,entry.name);
  const src=await readFile(jsPath,'utf8');
  const stamped=stampJsImports(src,version);
  if(stamped!==src)await writeFile(jsPath,stamped);
 }

 await writeFile(join(outDir,'sw.js'),stampServiceWorker(await readFile(join(outDir,'sw.js'),'utf8'),version,await precacheList(outDir,version)));

 await writeFile(join(outDir,'.nojekyll'),'');
 await cp(fileURLToPath(new URL('README.md',root)),join(outDir,'SOURCE-AND-LICENSES.md'));
 return {outDir,version};
}

const isMain=process.argv[1]&&fileURLToPath(import.meta.url)===process.argv[1];
if(isMain){
 const {version}=await buildPages();
 console.log(`GitHub Pages build: dist/ (v=${version})`);
}
