export type MrpMaterialInput={physicalOnHand:number;reserved?:number;eligibleIncoming?:number;safetyStock:number};
export type MrpMaterialResult=MrpMaterialInput&{availableBeforeReplenishment:number;projectedBalanceBeforeReplenishment:number;netReplenishmentRequirement:number;projectedBalanceAfterReplenishment:number;explanation:string};
function quantity(name:string,value:number){
  // Leave headroom for the intermediate subtraction/addition below. A value
  // equal to MAX_SAFE_INTEGER can be safe in isolation but can overflow when
  // combined with another valid quantity.
  if(!Number.isSafeInteger(value)||value<0||value>=Number.MAX_SAFE_INTEGER)
    throw new Error(name+' must be a non-negative integer below the safe-number limit in thousandths');
}
export function calculateMaterialRequirement(input:MrpMaterialInput):MrpMaterialResult{quantity('physicalOnHand',input.physicalOnHand);quantity('reserved',input.reserved??0);quantity('eligibleIncoming',input.eligibleIncoming??0);quantity('safetyStock',input.safetyStock);const availableBeforeReplenishment=Math.max(0,input.physicalOnHand-(input.reserved??0));const projectedBalanceBeforeReplenishment=availableBeforeReplenishment+(input.eligibleIncoming??0);const netReplenishmentRequirement=Math.max(0,input.safetyStock-projectedBalanceBeforeReplenishment);const projectedBalanceAfterReplenishment=projectedBalanceBeforeReplenishment+netReplenishmentRequirement;return {...input,availableBeforeReplenishment,projectedBalanceBeforeReplenishment,netReplenishmentRequirement,projectedBalanceAfterReplenishment,explanation:netReplenishmentRequirement?'Saldo projetado abaixo do estoque de segurança; reposição recomendada.':'Saldo projetado cobre o estoque de segurança.'};}
