'use client';
import {useEffect,useState,type FormEvent} from 'react';

type AccountType='asset'|'liability'|'equity'|'revenue'|'expense';
type Account={id:string;code:string;name:string;type:AccountType;active:number|boolean};
type RuleName='invoice_billing'|'receivable_receipt';
type Rule={id:string;sourceType:RuleName;debitAccountId:string;creditAccountId:string;active:number|boolean;rowVersion:number};
type RuleInfo={rule:Rule|null;error?:string};
const RULES:{type:RuleName;title:string;debit:AccountType;credit:AccountType}[]=[
 {type:'invoice_billing',title:'Faturamento — contas a receber / receita',debit:'asset',credit:'revenue'},
 {type:'receivable_receipt',title:'Recebimento — banco / contas a receber',debit:'asset',credit:'asset'},
];

async function read<T>(url:string,init?:RequestInit):Promise<T>{
 const response=await fetch(url,{credentials:'same-origin',cache:'no-store',...init});
 const value=await response.json() as T&{error?:string};
 if(!response.ok)throw new Error(value.error??'Operação contábil indisponível.');
 return value;
}

/** Each authenticated controller configures only their own chart and posting rules. */
export default function ServiceHmlFinancialSetup({onSaved}:{onSaved:()=>void}){
 const [accounts,setAccounts]=useState<Account[]>([]);
 const [rules,setRules]=useState<Record<RuleName,Rule|null>>({invoice_billing:null,receivable_receipt:null});
 const [revision,setRevision]=useState(0),[loading,setLoading]=useState(true);
 const [error,setError]=useState(''),[notice,setNotice]=useState(''),[saving,setSaving]=useState(false);
 useEffect(()=>{
  const controller=new AbortController();
  const run=async()=>{
   try{
    const [chart,invoice,receipt]=await Promise.all([
     read<{items:Account[]}>('/api/accounting/accounts',{signal:controller.signal}),
     read<RuleInfo>('/api/accounting/posting-rules?sourceType=invoice_billing',{signal:controller.signal}),
     read<RuleInfo>('/api/accounting/posting-rules?sourceType=receivable_receipt',{signal:controller.signal}),
    ]);
    if(!controller.signal.aborted){
     setAccounts(chart.items);
     setRules({invoice_billing:invoice.rule,receivable_receipt:receipt.rule});
     setError('');
    }
   }catch(e){if(!controller.signal.aborted)setError(e instanceof Error?e.message:'Falha ao consultar razão.');}
   finally{if(!controller.signal.aborted)setLoading(false);}
  };
  void run();
  return()=>controller.abort();
 },[revision]);
 async function addAccount(e:FormEvent<HTMLFormElement>){
  e.preventDefault();
  const form=e.currentTarget;
  const input=new FormData(form);
  setSaving(true);setError('');setNotice('');
  try{
   await read('/api/accounting/accounts',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({id:crypto.randomUUID(),code:String(input.get('code')??'').trim(),
     name:String(input.get('name')??'').trim(),type:input.get('type'),active:true}),
   });
   form.reset();
   setNotice('Conta contábil real registrada para sua identidade. Selecione-a nas regras abaixo.');
   setRevision(n=>n+1);
  }catch(e){setError(e instanceof Error?e.message:'Conta não cadastrada.');}
  finally{setSaving(false);}
 }
 async function saveRule(e:FormEvent<HTMLFormElement>,type:RuleName){
  e.preventDefault();
  const rule=RULES.find(x=>x.type===type)!;
  const data=new FormData(e.currentTarget);
  const debitAccountId=String(data.get('debitAccountId')??''),creditAccountId=String(data.get('creditAccountId')??'');
  const debit=accounts.find(a=>a.id===debitAccountId),credit=accounts.find(a=>a.id===creditAccountId);
  if(!debit||!credit||debit.id===credit.id||debit.type!==rule.debit||credit.type!==rule.credit){
   setError('Selecione contas distintas e ativas com a classificação exigida.');return;
  }
  setSaving(true);setError('');setNotice('');
  try{
   await read('/api/accounting/posting-rules',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({sourceType:type,commandKey:crypto.randomUUID(),expectedVersion:rules[type]?.rowVersion??0,
     debitAccountId,creditAccountId,active:true}),
   });
   setNotice('Regra de '+(type==='invoice_billing'?'faturamento':'recebimento')+' ativa nesta identidade; a prontidão dos dois controladores será verificada novamente.');
   setRevision(n=>n+1);onSaved();
  }catch(e){setError(e instanceof Error?e.message:'Regra não atualizada.');}
  finally{setSaving(false);}
 }
 const active=accounts.filter(a=>Boolean(a.active));
 return <details className="enterprise-governance-panel">
  <summary><strong>Configurar contabilização real para esta identidade</strong> · faturamento e recebimento</summary>
  <p>As contas e regras pertencem somente ao controlador autenticado. Abrahim e Rafael devem configurar e validar suas próprias contas em sessões separadas. Nenhuma regra será criada automaticamente.</p>
  {loading&&<p role="status">Consultando contas e políticas do razão…</p>}
  {error&&<p role="alert">{error}</p>}
  {notice&&<p role="status">{notice}</p>}
  <details>
   <summary>Registrar conta contábil real</summary>
   <form onSubmit={e=>void addAccount(e)}>
    <div className="form-row">
     <label>Código da conta<input required name="code" maxLength={40}/></label>
     <label>Descrição<input required name="name" maxLength={160}/></label>
     <label>Classificação<select name="type" defaultValue="asset">
      <option value="asset">Ativo</option><option value="revenue">Receita</option>
      <option value="liability">Passivo</option><option value="expense">Despesa</option>
      <option value="equity">Patrimônio</option>
     </select></label>
    </div>
    <button type="submit" disabled={saving}>Registrar conta com auditoria</button>
   </form>
  </details>
  {!loading&&RULES.map(rule=>{
   const debit=active.filter(a=>a.type===rule.debit);
   const credit=active.filter(a=>a.type===rule.credit);
   const current=rules[rule.type];
   return <form key={rule.type} className="enterprise-governance-panel" onSubmit={e=>void saveRule(e,rule.type)}>
    <h4>{rule.title}</h4>
    <p role="status">{current&&Boolean(current.active)?'Regra ativa para esta identidade':'Regra inativa ou ainda não configurada para esta identidade'}</p>
    <div className="form-row">
     <label>Conta de débito
      <select name="debitAccountId" required key={rule.type+'-d-'+revision} defaultValue={current?.debitAccountId??''}>
       <option value="">Selecione uma conta ativa</option>
       {debit.map(a=><option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}
      </select>
     </label>
     <label>Conta de crédito
      <select name="creditAccountId" required key={rule.type+'-c-'+revision} defaultValue={current?.creditAccountId??''}>
       <option value="">Selecione uma conta ativa</option>
       {credit.map(a=><option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}
      </select>
     </label>
    </div>
    {(debit.length===0||credit.length===0)&&<p role="status">Cadastre contas reais ativas com classificação {rule.debit} e {rule.credit} antes de ativar esta regra.</p>}
    <button type="submit" disabled={saving||loading||debit.length===0||credit.length===0}>Validar e ativar regra contábil</button>
   </form>;
  })}
  <p>A conciliação bancária e a baixa continuam operações distintas e exigem evidências reais. A configuração desta tela não lança faturas ou recebimentos.</p>
  <button type="button" disabled={saving} onClick={()=>{setLoading(true);setRevision(n=>n+1);}}>Atualizar contas e regras</button>
 </details>;
}
