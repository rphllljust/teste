import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {resolve,dirname,join} from 'node:path';
import ts from 'typescript';

const root=resolve(import.meta.dirname,'..');
const read=path=>readFileSync(resolve(root,path),'utf8');
const shell=read('app/page.tsx');
const catalog=read('lib/navigation/catalog.ts');
const nav=read('app/components/enterprise/EnterpriseGlobalDomainNav.tsx');
const moduleItems=[...catalog.matchAll(/item\("([^"]+)","([^"]+)","([^"]+)"\)/g)]
 .map(([,id,label,icon])=>({id,label,icon}));

function resolveLocal(from,specifier){
 const base=resolve(dirname(from),specifier);
 const candidates=[base,base+'.ts',base+'.tsx',base+'.mjs',base+'.js',
  join(base,'index.ts'),join(base,'index.tsx')];
 return candidates.find(candidate=>existsSync(candidate))??null;
}
function moduleImports(file){
 const text=readFileSync(file,'utf8');
 const ast=ts.createSourceFile(file,text,ts.ScriptTarget.Latest,true,file.endsWith('.tsx')?ts.ScriptKind.TSX:ts.ScriptKind.TS);
 const specs=[];
 function inspect(node){
  if(ts.isImportDeclaration(node)&&node.moduleSpecifier&&ts.isStringLiteral(node.moduleSpecifier)){
   if(!node.importClause?.isTypeOnly)specs.push(node.moduleSpecifier.text);
  }
  if(ts.isCallExpression(node)&&node.expression.kind===ts.SyntaxKind.ImportKeyword&&
    node.arguments.length===1&&ts.isStringLiteral(node.arguments[0]))specs.push(node.arguments[0].text);
  ts.forEachChild(node,inspect);
 }
 inspect(ast);return specs.filter(value=>value.startsWith('.'));
}
function appReachability(){
 const pending=['app/page.tsx','app/layout.tsx','app/approvals/page.tsx',
  'app/enterprise/page.tsx','app/staging-login/page.tsx','app/production-login/page.tsx'].map(p=>resolve(root,p));
 const visited=new Set();const missing=[];
 while(pending.length){
  const file=pending.pop();
  if(!file||visited.has(file))continue;
  visited.add(file);
  for(const specifier of moduleImports(file)){
   const target=resolveLocal(file,specifier);
   if(!target)missing.push({from:file,import:specifier});
   else if((target.endsWith('.tsx')||target.endsWith('.ts'))&&!target.includes('/app/api/')&&!target.includes('/db/'))pending.push(target);
  }
 }
 return {visited,missing};
}

test('all registered ERP modules remain reachable from the typed catalog and shell',()=>{
 assert.ok(moduleItems.length>=30,'unexpected loss of enterprise module entries');
 assert.equal(new Set(moduleItems.map(x=>x.id)).size,moduleItems.length,'duplicate enterprise modules');
 for(const item of moduleItems){
  assert.ok(shell.includes(item.label),'shell must be able to display '+item.label);
  assert.ok(nav.includes('moduleGroups.map('),'domain navigation must consume the same catalog');
 }
});

test('source graph traverses active frontend entrypoints and all dynamic workspace imports exist',()=>{
 const {visited,missing}=appReachability();
 assert.deepEqual(missing,[],'local imports from active frontend modules must resolve');
 const lazies=[...shell.matchAll(/dynamic\(\(\) => import\("\.\/([^"]+)"\)/g)].map(match=>match[1]);
 assert.ok(lazies.length>=20,'business stations must remain demand loaded');
 for(const imported of lazies){
  const file=resolve(root,'app',imported+'.tsx');
  assert.ok(visited.has(file),'lazy station unreachable: '+imported);
 }
});
