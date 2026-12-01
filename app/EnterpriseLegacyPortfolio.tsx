'use client';
import {useEffect,useState} from 'react';
type Tenant={id:string;name:string;role:string};
type Link={state:'pending'|'approved';requestedBySelf:boolean;approvedBySelf:boolean;createdAt:string;approvedAt:string|null};
type Portfolio={link:Link|null;totals:{clients:number;opportunities:number;orders:number;invoices:number;payables:number;journals:number}|null;readOnly:boolean;error?:string};
const reasonDefault='Vinculação do acervo histórico anterior à autenticação individual para conferência documental na homologação.';
export default function EnterpriseLegacyPortfolio(){
 const [tenants,setTenants]=useState<Tenant[]>([]),[tenantId,setTenantId]=useState('');
 const [portfolio,setPortfolio]=useState<Portfolio|null>(null);
 const [reason,setReason]=useState(reasonDefault),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const [busy,setBusy]=useState(false),[refresh,setRefresh]=useState(0);
 useEffect(()=>{
  const controller=new AbortController();
  void fetch('/api/enterprise/tenants',{credentials:'same-origin',signal:controller.signal,cache:'no-store'})
   .then(async r=>{if(!r.ok)throw Error('Sem acesso ao cadastro empresarial.');return r.json() as Promise<{items:Tenant[]}>;})
   .then(r=>{if(controller.signal.aborted)return;setTenants(r.items.filter(t=>t.role==='owner'));
      setTenantId(v=>r.items.some(t=>t.id===v&&t.role==='owner')?v:r.items.find(t=>t.role==='owner')?.id??'');})
   .catch(e=>{if(!controller.signal.aborted)setError(e instanceof Error?e.message:'Empresas indisponíveis.');});
  return()=>controller.abort();
 },[]);
 useEffect(()=>{
  if(!tenantId)return;
  const controller=new AbortController();
  void fetch('/api/enterprise/tenants/'+encodeURIComponent(tenantId)+'/legacy-owners',
     {credentials:'same-origin',signal:controller.signal,cache:'no-store'})
   .then(async r=>{const d=await r.json() as Portfolio;if(!r.ok)throw Error(d.error??'Acervo indisponível.');return d;})
   .then(d=>{if(!controller.signal.aborted){setPortfolio(d);setError('');}})
   .catch(e=>{if(!controller.signal.aborted){setPortfolio(null);setError(e instanceof Error?e.message:'Acervo indisponível.');}});
  return()=>controller.abort();
 },[tenantId,refresh]);
 async function run(action:'propose'|'approve'){
  if(!tenantId||busy)return;setBusy(true);setNotice('');setError('');
  try{
   const response=await fetch('/api/enterprise/tenants/'+encodeURIComponent(tenantId)+'/legacy-owners',{
     method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},
     body:JSON.stringify({action,key:crypto.randomUUID(),...(action==='propose'?{reason}:{})}),
   });
   const out=await response.json() as {error?:string};
   if(!response.ok)throw Error(out.error??'Comando não autorizado.');
   setNotice(action==='propose'?'Solicitação registrada. Outro proprietário deverá aprovar.':'Acervo histórico liberado exclusivamente para leitura.');
   setRefresh(v=>v+1);
  }catch(e){setError(e instanceof Error?e.message:'Não foi possível executar a ação.');}
  finally{setBusy(false);}
 }
 if(!tenants.length&&!error)return null;
 return <section className="linked-info" aria-label="Acervo histórico e titularidade individual">
   <div className="list-title"><div><h3>Acervo histórico e identificação empresarial</h3>
     <p>Os registros anteriores aos logins individuais não são transferidos nem alterados. Dois proprietários distintos devem aprovar a consulta.</p>
    </div></div>
   <label>Empresa <select value={tenantId} onChange={e=>{setTenantId(e.target.value);setPortfolio(null);}}>
     {tenants.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}
    </select></label>
   {error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
   {portfolio?.link?.state==='approved'&&portfolio.totals?<>
    <p role="status">Acesso histórico de leitura aprovado por dois proprietários. Nenhum documento teve autoria modificada.</p>
    <div className="table-wrap"><table aria-label="Totais documentais do acervo aprovado">
     <thead><tr><th>Clientes</th><th>CRM</th><th>Ordens</th><th>Faturas</th><th>Obrigações</th><th>Diários</th></tr></thead>
     <tbody><tr><td>{portfolio.totals.clients}</td><td>{portfolio.totals.opportunities}</td>
      <td>{portfolio.totals.orders}</td><td>{portfolio.totals.invoices}</td>
      <td>{portfolio.totals.payables}</td><td>{portfolio.totals.journals}</td></tr></tbody>
    </table></div>
   </>:portfolio?.link?.state==='pending'?<>
      <p>Associação solicitada e pendente de aprovação por outro proprietário.</p>
      {!portfolio.link.requestedBySelf&&<button type="button" className="primary" disabled={busy}
       onClick={()=>void run('approve')}>Aprovar consulta histórica</button>}
    </>:portfolio&&<>
      <label>Motivo técnico obrigatório
       <textarea value={reason} minLength={15} maxLength={500}
        onChange={e=>setReason(e.target.value)}/></label>
      <button className="secondary" type="button" disabled={busy||reason.trim().length<15}
       onClick={()=>void run('propose')}>Solicitar vínculo histórico somente leitura</button>
    </>}
 </section>;
}
