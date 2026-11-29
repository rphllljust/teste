import {ApiError} from './http';

/** Shared staging is a read/administration sandbox, NOT an employee identity.
 * Enforce on every signed execution, field evidence, approval, and financial command.
 * This is an environment guard; normal tenant and business authorization still runs. */
export function requireIndividualStagingAction(
 operation:string,
 env:{RAILWAY_ENVIRONMENT_NAME?:string;CISNE_STAGING_AUTH_MODE?:string}={RAILWAY_ENVIRONMENT_NAME:process.env.RAILWAY_ENVIRONMENT_NAME,CISNE_STAGING_AUTH_MODE:process.env.CISNE_STAGING_AUTH_MODE},
){
 if(env.RAILWAY_ENVIRONMENT_NAME==='staging'&&env.CISNE_STAGING_AUTH_MODE!=='individual')
  throw new ApiError(409,'INDIVIDUAL_AUTH_REQUIRED',
   'A operação '+operation+' exige autenticação pessoal. A sessão compartilhada do staging não substitui a identidade do executor.');
}
