import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {objectHash,parseObjectHash} from '../lib/navigation/object-routes.ts';

test('CRM-to-client links carry the authoritative client ID to the ERP object route',()=>{
 const id='5f2d1ec1-1234-4b01-a250-d3f72e091fb8';
 const destination=objectHash('Clientes e propostas',id);
 assert.deepEqual(parseObjectHash(destination),{module:'Clientes e propostas',objectId:id});
});
test('lead, opportunity and commercial drawer all dispatch the client object, not a generic module',()=>{
 const source=readFileSync(new URL('../app/CRMWorkspace.tsx',import.meta.url),'utf8');
 const shell=readFileSync(new URL('../app/page.tsx',import.meta.url),'utf8');
 assert.ok(source.includes('onClients(l.clientId!)'));
 assert.ok(source.includes('onClients(o.clientId!)'));
 assert.ok(source.includes('onClients(selectedOpportunity.client!.id)'));
 assert.ok(shell.includes('onClients={(id) => navigate("Clientes e propostas", id ?? "")}'));
 assert.ok(shell.includes('initialClientId={clientDeepLink}'));
});
