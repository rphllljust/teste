export type MrpMaterialInput={physicalOnHand:number;reserved?:number;eligibleIncoming?:number;openDemand?:number;safetyStock:number};
export type MrpMaterialResult=MrpMaterialInput&{availableBeforeReplenishment:number;projectedBalanceBeforeReplenishment:number;netReplenishmentRequirement:number;projectedBalanceAfterReplenishment:number;explanation:string};
function quantity(name:string,value:number){
 if(!Number.isSafeInteger(value)||value<0||value>=Number.MAX_SAFE_INTEGER)
  throw new Error(name+' must be a non-negative integer below the safe-number limit in thousandths');
}
export function calculateMaterialRequirement(input:MrpMaterialInput):MrpMaterialResult{
 for(const [k,v] of Object.entries(input))quantity(k,v);
 const reserved=input.reserved??0,incoming=input.eligibleIncoming??0,open=input.openDemand??0;
 const availableBeforeReplenishment=Math.max(0,input.physicalOnHand-reserved);
 const projectedBalanceBeforeReplenishment=availableBeforeReplenishment+incoming;
 const required=input.safetyStock+open;
 if(!Number.isSafeInteger(projectedBalanceBeforeReplenishment)||!Number.isSafeInteger(required))
  throw new Error('MRP quantities exceed safe integer range');
 const netReplenishmentRequirement=Math.max(0,required-projectedBalanceBeforeReplenishment);
 const projectedBalanceAfterReplenishment=projectedBalanceBeforeReplenishment+netReplenishmentRequirement;
 return {...input,openDemand:open,availableBeforeReplenishment,projectedBalanceBeforeReplenishment,
  netReplenishmentRequirement,projectedBalanceAfterReplenishment,
  explanation:netReplenishmentRequirement
   ?'Estoque e compras confirmadas não cobrem demanda aberta das OS e estoque de segurança.'
   :'Estoque disponível e compras confirmadas cobrem demanda aberta e segurança. Compras não representam ATP.'};
}
