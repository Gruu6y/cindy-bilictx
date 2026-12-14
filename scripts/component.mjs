// Build a self-contained component from verified upstream source; no runtime
// compiler, npm install, CLI self-modification or change to the source tree.
import {build} from 'esbuild';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {copyFileSync,mkdirSync,readFileSync,writeFileSync,realpathSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

export const project=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
export async function buildComponent({upstream,out,commit,tag}) {
  // esbuild plugin resolutions are not realpath-normalized automatically.
  // A /var -> /private/var alias would instantiate Bili's session singleton
  // twice, so tools could not see the context prepared by the other copy.
  upstream=realpathSync(upstream);
  const version=JSON.parse(readFileSync(path.join(upstream,'package.json'),'utf8')).version;
  const kernelVersion=JSON.parse(readFileSync(path.join(upstream,'kernel/package.json'),'utf8')).version;
  if(tag!=='v'+version||!/^[a-f0-9]{40}$/.test(commit))throw Error('Component source/version mismatch');
  const source={repository:'ranxianglei/billion-context',tag,commit};
  const info={apiVersion:1,stateSchema:1,adapterVersion:7,version,kernelVersion,source};
  const kernel=path.join(upstream,'kernel/src');
  mkdirSync(path.join(out,'licenses'),{recursive:true});
  await build({bundle:true,platform:'node',format:'cjs',target:'node22',legalComments:'inline',logLevel:'warning',
    entryPoints:[path.join(project,'src/native/engine.mjs')],outfile:path.join(out,'engine.cjs'),mainFields:['module','main'],
    // Redirect only this adapter's source imports; upstream stays unmodified.
    plugins:[{name:'component-source',setup(builder){builder.onResolve({filter:/^\.\.\/\.\.\/upstream\/billion-context\//},({path:p})=>({path:path.join(upstream,p.replace('../../upstream/billion-context/',''))}));}}],
    alias:{'acp-kernel':path.join(kernel,'index.ts'),'acp-kernel/wire':path.join(kernel,'wire/index.ts'),'acp-kernel/persist':path.join(kernel,'persist/index.ts'),'acp-kernel/panel':path.join(kernel,'panel/index.ts')},
    nodePaths:[path.join(project,'node_modules')],external:['mysql2','mysql2/promise','jimp'],
    define:{'import.meta.url':'__candy_import_meta_url',__BILI_COMPONENT_INFO__:JSON.stringify(info)},
    banner:{js:"const __candy_import_meta_url = require('node:url').pathToFileURL(__filename).href;"},
  });
  writeFileSync(path.join(out,'package.json'),JSON.stringify({name:'billion-context',version,private:true})+'\n');
  copyFileSync(path.join(upstream,'LICENSE'),path.join(out,'licenses/billion-context-LICENSE.txt'));
  copyFileSync(path.join(upstream,'kernel/LICENSE'),path.join(out,'licenses/acp-kernel-LICENSE.txt'));
  const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
  const files=Object.fromEntries(['engine.cjs','package.json','licenses/billion-context-LICENSE.txt','licenses/acp-kernel-LICENSE.txt'].map(name=>{
    const bytes=readFileSync(path.join(out,name));return [name,{bytes:bytes.length,sha256:hash(bytes)}];
  }));
  const manifest={schemaVersion:1,kind:'billion-candy-bili',...info,minNodeVersion:'22.13.0',files};
  const text=JSON.stringify(manifest,null,2)+'\n';
  writeFileSync(path.join(out,'component.json'),text);
  return {version,manifestSha256:hash(text),directory:out};
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const args=process.argv.slice(2),option=name=>args.includes(name)?args[args.indexOf(name)+1]:undefined;
  const upstream=path.resolve(option('--upstream')??path.join(project,'upstream/billion-context'));
  const git=(...a)=>execFileSync('git',['-C',upstream,...a],{encoding:'utf8'}).trim();
  if(git('status','--porcelain'))throw Error('Upstream has local changes');
  const commit=git('rev-parse','HEAD');
  const version=JSON.parse(readFileSync(path.join(upstream,'package.json'),'utf8')).version;
  const tag='v'+version;
  if(git('rev-parse',tag+'^{commit}')!==commit)throw Error('Source is not the exact release tag');
  const out=path.resolve(option('--out')??path.join(project,'dist/components','bili-'+tag));
  console.log(JSON.stringify(await buildComponent({upstream,out,commit,tag})));
}
