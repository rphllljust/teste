import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('Cadastro ERP gravado não é repetido em uma falha temporária de NextCRM',()=>{
 const ui=read('app/ClientsWorkspace.tsx');
 assert.match(ui,/pendingCrmSave\?\.formKey===dialog\.key/);
 assert.match(ui,/if\(!continuation\)\{/);
 assert.match(ui,/setPendingCrmSave\(\{formKey:dialog\.key,clientId:id,changes:crmChanges,hadMapping\}\)/);
 assert.match(ui,/method:'POST'[\s\S]*?method:'PATCH'/);
 assert.match(ui,/Concluir integração NextCRM/);
 assert.match(ui,/value!==previous\)crmChanges\[name\]=value/);
 assert.match(ui,/Object\.keys\(crmChanges\)\.length>0/);
 assert.doesNotMatch(ui,/Object\.values\(crmChanges\)\.some\(value=>value!==null\)/);
 assert.match(ui,/disabled=\{!!pendingCrmSave\}/);
});
test('Faturamento preserva uma única cobrança por medição e reinicia comando ao trocar a origem',()=>{
 const ui=read('app/BillingPreparation.tsx');
 const page=read('app/page.tsx');
 assert.match(page,/<BillingPreparation\s+key=\{action\.record\.id\}/);
 assert.doesNotMatch(ui,/useEffect\(\(\)=>\{key\.current=null;intent\.current=null;setStep/);
 assert.match(ui,/source\?\.relations\.invoiceId&&/);
 assert.match(ui,/Abrir cobrança existente/);
 assert.match(ui,/onCreated\(source\.relations\.invoiceId!,source\.relations\.orderId\)/);
});
