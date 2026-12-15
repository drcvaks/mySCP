// Bundle the real review component and RN Web for an offline component regression test.
const fs=require('node:fs'),path=require('node:path'),ts=require('typescript');
const root=path.resolve(__dirname,'..');
function extract(file,names,variables=[]){const text=fs.readFileSync(file,'utf8'),ast=ts.createSourceFile(file,text,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
 return ast.statements.filter(n=>ts.isFunctionDeclaration(n)&&names.includes(n.name?.text)||ts.isVariableStatement(n)&&n.declarationList.declarations.some(d=>variables.includes(d.name.getText(ast)))).map(n=>n.getText(ast)).join('\n');}
function bundle(options={}){
 const overrides=new Map(),virtual=path.join(root,'tmp/bm-review-test-entry.tsx');
 overrides.set('expo-router','exports.useRouter=()=>({push:()=>{}});');
 overrides.set('@expo/vector-icons',`const R=require('react');exports.Ionicons=({name})=>R.createElement('span',{'aria-hidden':true},name==='checkbox'?'☑':name==='square-outline'?'☐':'•');`);
 overrides.set(path.join(root,'src/state/AuthState.tsx'),`exports.useAuthState=()=>({profile:{role:'global_admin'}});`);
 overrides.set(path.join(root,'src/lib/supabase.ts'),`exports.supabase={rpc:(_,args)=>window.__bmRpc(args.action,args.payload)};`);
 overrides.set(path.join(root,'src/shared/BeisMidrashEditor.tsx'),`exports.confirmBmDiscard=async message=>window.confirm(message);`);
 overrides.set(path.join(root,'src/shared/BeisMidrashControls.tsx'),`import React from 'react';import {View,Text,ScrollView} from 'react-native';import {Button} from './components';
 export function BmBody({text}){return <View><Text style={{whiteSpace:'pre-wrap',lineHeight:24}}>{text}</Text></View>}
 export function BmChoices({options,onChange}){return <ScrollView horizontal><View style={{flexDirection:'row'}}>{options.map(o=><Button key={o.id} label={o.label} onPress={()=>onChange(o.id)}/>)}</View></ScrollView>}
 export function BmChunkPreview({close}){return <Button label="Close Material" onPress={close}/>}`);
 overrides.set(path.join(root,'src/shared/components.tsx'),`import {useState,useRef,useEffect,useCallback,isValidElement} from 'react';import {Text,View,Pressable,TextInput,StyleSheet} from 'react-native';import {Ionicons} from '@expo/vector-icons';import {globalStyles,theme} from './theme';
 ${extract(path.join(root,'src/shared/components.tsx'),['Card','SectionTitle','MetaText','Pill','Button','Row','FilterChip','FormInput','TextArea','StatusBanner'],['localStyles'])}
 export const styles=globalStyles;`);
 overrides.set(virtual,`import React from 'react';import {createRoot} from 'react-dom/client';import {BmArchiveReviewAdmin} from '../src/shared/BmArchiveReviewAdmin';createRoot(document.getElementById('app')).render(<BmArchiveReviewAdmin/>);`);
 for(const [key,value] of options.overrides||[])overrides.set(key,value);
 if(options.entry)overrides.set(virtual,options.entry);
 const modules=new Map();
 function resolve(name,from){if(name==='react-native')return require.resolve('react-native-web');if(overrides.has(name))return name;
  const candidate=name.startsWith('.')?path.resolve(path.dirname(from),name):null;
  if(candidate){for(const ext of ['', '.web.ts','.web.tsx','.ts','.tsx','.js'])if(overrides.has(candidate+ext)||fs.existsSync(candidate+ext)&&fs.statSync(candidate+ext).isFile())return candidate+ext;return require.resolve(candidate);}
  return require.resolve(name,{paths:[path.dirname(from)]});}
 function collect(file){if(modules.has(file))return;let source=overrides.get(file)??fs.readFileSync(file,'utf8');
  if(file.endsWith('.json'))source='module.exports='+source;
  if(/\.tsx?$/.test(file))source=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText;
  const deps={};modules.set(file,{source,deps});for(const m of source.matchAll(/require\(['"]([^'"]+)['"]\)/g)){const dep=resolve(m[1],file);deps[m[1]]=dep;collect(dep);}}
 collect(virtual);
 return `const process={env:{NODE_ENV:'development'}};const global=globalThis;const mods={${[...modules].map(([id,m])=>JSON.stringify(id)+':[function(module,exports,require){'+m.source+'\n},'+JSON.stringify(m.deps)+']').join(',')}};const cache={};function load(id){if(cache[id])return cache[id].exports;const m={exports:{}};cache[id]=m;mods[id][0](m,m.exports,n=>load(mods[id][1][n]));return m.exports;}load(${JSON.stringify(virtual)});`;
}
module.exports={bundle};
