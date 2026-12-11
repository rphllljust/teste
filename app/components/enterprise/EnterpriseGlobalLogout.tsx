'use client';

import {useState} from 'react';
import {LogOut} from 'lucide-react';
import {endErpSession} from '../../../lib/ui/erp-logout';

/** A single logout action for all ERP/NextCRM workspaces; session cookies are HttpOnly. */
export default function EnterpriseGlobalLogout(){
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  async function logout(){
    if(busy)return;
    setBusy(true);setError('');
    try{
      // The DELETE response expires the signed session cookie. A full navigation
      // discards in-memory ERP/CRM data without deleting unrelated UI preferences.
      const loginPage=await endErpSession();
      window.location.replace(loginPage);
    }catch{
      // Never navigate to login when the server did not confirm session invalidation.
      setError('Não foi possível sair. Tente novamente.');
      setBusy(false);
    }
  }
  return <div className="cisne-global-logout">
    <button type="button" className="enterprise-global-logout secondary"
      aria-label="Sair do CISNE ERP" title="Encerrar sessão"
      disabled={busy} onClick={()=>{void logout();}}>
      <LogOut size={16} aria-hidden="true"/>
      <span>{busy?'Saindo…':'Sair'}</span>
    </button>
    {error&&<span role="alert" className="cisne-global-logout-error">{error}</span>}
  </div>;
}
