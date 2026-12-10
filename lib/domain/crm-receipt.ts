export type CrmCommandReceipt={id:string;action:string;state:string;rowVersion:number;resourceType:string};

/** A successful HTTP status is not evidence of a committed enterprise command. */
export function requireCrmReceipt(command:Record<string,unknown>,candidate:unknown):CrmCommandReceipt{
 const action=String(command.action??'');
 const object=command.lead??command.opportunity;
 const createdId=object&&typeof object==='object'&&'id' in object?String(object.id):undefined;
 const requestedId=action==='createDraftProposal'?String(command.proposalId??''):
  createdId??String(command.leadId??command.opportunityId??'');
 if(!candidate||typeof candidate!=='object')
  throw Error('O servidor não retornou recibo transacional verificável.');
 const row=candidate as Record<string,unknown>;
 if(row.id!==requestedId||row.action!==action||!row.state||!row.resourceType||
   typeof row.id!=='string'||typeof row.action!=='string'||typeof row.state!=='string'||
   typeof row.resourceType!=='string'||!Number.isSafeInteger(row.rowVersion)||Number(row.rowVersion)<1)
  throw Error('O recibo transacional não corresponde ao comando solicitado.');
 return row as CrmCommandReceipt;
}
