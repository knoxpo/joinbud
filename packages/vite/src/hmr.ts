import {relative} from 'node:path';
import {createCompilerHost,type CompilerOptions} from '@joinbud/compiler';
import MagicString from 'magic-string';
import type {Plugin} from 'vite';

/** Attach compiler-derived descriptor IDs to Vite's development-only module data.
 * @param options - Native compiler selection and request limits.
 * @returns A serve-only plugin for explicit .joinbud.ts service definition modules. */
export function joinbudHotDescriptors(options:CompilerOptions={}):Plugin{
  let root='';
  const hosts=new Map<string,ReturnType<typeof createCompilerHost>>();
  const revisions=new Map<string,number>();
  function close(){for(const host of hosts.values())host.close();hosts.clear();}
  return {name:'joinbud-hot-descriptors',apply:'serve',enforce:'pre',configResolved(config){root=config.root;},
    configureServer(server){server.httpServer?.once('close',close);},
    async transform(source,id){
      const file=id.split('?')[0];if(!file.endsWith('.joinbud.ts'))return;
      const sourceId=relative(root,file).replaceAll('\\','/');if(sourceId.startsWith('../'))return;
      const name=this.environment.name;
      let host=hosts.get(name);if(!host){host=createCompilerHost(options);hosts.set(name,host);}
      const revision=(revisions.get(id)??0)+1;revisions.set(id,revision);
      const result=await host.transform({source,sourceId,sourceRevision:revision,buildGeneration:host.beginBuild(),environment:name==='client'?'client':'ssr'});
      const ids=Object.fromEntries(result.providers.map(p=>[p.key.slice(p.key.lastIndexOf('#')+1),p.key]));
      const mapped=new MagicString(source);mapped.prepend(`if(import.meta.hot)import.meta.hot.data.joinbudDescriptors=${JSON.stringify(ids)};\n`);
      return {code:mapped.toString(),map:mapped.generateMap({source:file,includeContent:true,hires:true})};
    },
  };
}
