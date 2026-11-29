'use client';
import {useState,type FormEvent} from 'react';

type Finding={code:string;count:number};
type EvidenceSnapshot={
 hash:string;advisoryOnly:boolean;checkedAt:string;
 snapshot:{periodStart:string;periodEnd:string;closedInLedger:boolean;
  control:{status:'BLOCKED'|'INTERNAL_CHECKS_CLEAR';blockers:Finding[];productionGo:false;externalBankVerified:false};
  source:string};
 history:Array<{id:string;eventStatus:string;snapshotHash:string;reason:string;recordedBy:string;recordedAt:string}>;
 error?:string;code?:string;
};
const style={padding:'8px 10px',border:'1px solid #64748b66',borderRadius:7,background:'transparent',color:'inherit'};
export default function EnterpriseCloseEvidence({periodStart,periodEnd}:{
 periodStart:string;periodEnd:string;
}){
 const [data,setData]=useState<EvidenceSnapshot|null>(null);
 const [reason,setReason]=useState(''),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const [loading,setLoading]=useState(false),[saving,setSaving]=useState(false);
 async function load(){
  setLoading(true);setError('');setNotice('');setData(null);
  try{
   const p=new URLSearchParams({periodStart,periodEnd});
   const response=await fetch('/api/finance/periods/evidence?'+p,{credentials:'same-origin',cache:'no-store'});
   const result=await response.json() as EvidenceSnapshot;
   if(!response.ok)throw Error(result.error||'Histórico de evidência indisponível.');
   setData(result);
  }catch(e){setError(e instanceof Error?e.message:'Não foi possível consultar.');}
  finally{setLoading(false);}
 }
 async function submit(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!data)return;
  setSaving(true);setError('');setNotice('');
  try{
   const response=await fetch('/api/finance/periods/evidence',{
    method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({commandKey:crypto.randomUUID(),periodStart,periodEnd,
     expectedSnapshotHash:data.hash,reason:reason.trim()}),
   });
   const body=await response.json() as {error?:string;code?:string;result?:{eventStatus:string}};
   if(!response.ok)throw Error(body.code==='INDIVIDUAL_AUTH_REQUIRED'?
    'É necessária uma sessão individual autenticada; a sessão compartilhada de homologação não registra assinatura.':
    body.code==='EVIDENCE_STALE'?'Dados alterados: revalide os livros antes de registrar.':
    body.error||'Falha ao registrar evidência.');
   setNotice('Snapshot persistido imutavelmente. Esta ação não encerra a competência nem autoriza produção.');
   setReason('');await load();
  }catch(e){setError(e instanceof Error?e.message:'Registro indisponível.');}
  finally{setSaving(false);}
 }
 return <section aria-label="Registro de prova documental do fechamento" style={{marginBlock:16,border:'1px solid #64748b55',padding:14,borderRadius:10}}>
  <h3>Prova documental de pré-fechamento</h3>
  <p>Preserve o estado dos livros nesta competência com hash e histórico imutável. É uma prova interna, <strong>não uma aprovação fiscal, bancária ou contábil externa</strong>.</p>
  <button type="button" className="secondary" onClick={()=>void load()} disabled={loading||saving}>
   {loading?'Conferindo evidências…':'Conferir snapshot e registros anteriores'}</button>
  {error&&<p role="alert" className="form-error">{error}</p>}
  {notice&&<p role="status">{notice}</p>}
  {data&&<>
   <p role="status"><strong>{data.snapshot.control.status==='BLOCKED'?'Impedimentos ainda abertos':'Sem bloqueios nos controles internos desta competência'}</strong>
    {' '}· {data.snapshot.control.blockers.length} tipos de pendência · {data.snapshot.closedInLedger?'Período encerrado no livro':'Período sem registro de encerramento'}</p>
   <p style={{fontSize:12,overflowWrap:'anywhere'}}>Identificador SHA-256 do estado consultado: <code>{data.hash}</code></p>
   <p><strong>GO para produção: não emitido.</strong> Banco externo, SEFAZ, aceite e segregação requerem verificações separadas.</p>
   {data.snapshot.control.blockers.length>0&&<ul>{data.snapshot.control.blockers.map(b=>
    <li key={b.code}>{b.code}: {b.count} registro(s)</li>)}</ul>}
   <form onSubmit={e=>void submit(e)}>
    <label>Justificativa para registrar uma observação auditável
     <textarea style={{...style,display:'block',width:'100%',minHeight:68,marginBlock:8}} value={reason}
      minLength={15} maxLength={1500} required
      placeholder="Descreva a revisão realizada, os impedimentos e os responsáveis que irão validar as evidências."
      onChange={e=>setReason(e.target.value)}/></label>
    <button type="submit" disabled={saving||reason.trim().length<15}>
     {saving?'Registrando…':'Registrar snapshot imutável'}</button>
   </form>
   <details style={{marginTop:12}}><summary>Histórico de evidências ({data.history.length})</summary>
    <div className="table-wrap"><table><thead><tr><th>Data</th><th>Estado interno</th><th>Responsável</th><th>Justificativa</th></tr></thead>
     <tbody>{data.history.map(h=><tr key={h.id}><td>{new Date(h.recordedAt).toLocaleString('pt-BR')}</td>
      <td>{h.eventStatus}</td><td>{h.recordedBy}</td><td>{h.reason}</td></tr>)}</tbody>
    </table>{!data.history.length&&<p>Nenhum snapshot persistido nesta competência.</p>}</div>
   </details>
  </>}
 </section>;
}
