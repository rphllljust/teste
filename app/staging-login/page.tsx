'use client';
import {useEffect,useState,type FormEvent} from 'react';

export default function StagingLogin(){
 const [mode,setMode]=useState<'shared'|'individual'>('shared');
 const [configured,setConfigured]=useState<boolean|null>(null);
 const [login,setLogin]=useState(''),[passphrase,setPassphrase]=useState('');
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 useEffect(()=>{
  let mounted=true;
  void fetch('/api/auth/staging-login',{cache:'no-store',credentials:'same-origin'})
   .then(r=>r.json())
   .then((data:unknown)=>{
    const x=data as {authenticated?:boolean;authMode?:string;configured?:boolean};
    if(!mounted)return;
    setMode(x.authMode==='individual'?'individual':'shared');
    setConfigured(x.configured===true);
    if(x.authenticated)window.location.replace('/');
  }).catch(()=>{if(mounted){setConfigured(false);setError('Autentica√ß√£o de homologa√ß√£o indispon√≠vel.');}});
  return()=>{mounted=false;};
 },[]);
 async function submit(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(busy)return;
  setBusy(true);setError('');
  try{
   const payload=mode==='individual'?{login,passphrase}:{passphrase};
   const response=await fetch('/api/auth/staging-login',{
    method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},
    body:JSON.stringify(payload)
   });
   const data=await response.json() as {authenticated?:boolean;error?:string};
   if(!response.ok||!data.authenticated)throw Error(data.error??'Acesso n√£o autorizado.');
   setPassphrase('');window.location.replace('/');
  }catch(ex){setError(ex instanceof Error?ex.message:'Falha no acesso.');}
  finally{setBusy(false);}
 }
 return <main style={{minHeight:'100dvh',display:'grid',placeItems:'center',background:'#f1f5f9',padding:20}}>
  <section style={{background:'#fff',fkvñGFÉ£CS«vñGFÉ¢sRr«FFñÊs£3∆&˜&FW%&FóW3£"∆&˜&FW#¢sÇ6ˆ∆ñB6C6FfVw◊“&ñ÷∆&V√“$∆ˆvñ‚Üˆ÷ˆ∆ˆv:|:6Ú#‡¢«7G&ˆÊr7Gñ∆S◊∑∂∆WGFW%76ñÊs£"∆6ˆ∆˜#¢r3#CS#f2w◊”‰4ï4‰RU%+rÑÙ‘ÙƒÙt8|84Û¬˜7G&ˆÊs‡¢∆É‰6W76ÚÚ6ó7FV÷¬ˆÉ‡¢«Á∂6ˆÊfñwW&VC””÷f«6SÚtWFVÁFñ6:|:6ÚFRÜˆ÷ˆ∆ˆv:|:6ÚÏ:6ÚW7L:6ˆÊfñwW&F‚6ˆ∆ñ6óFRÚF÷ñÊó7G&F˜"Fóf:|:6ÚFÚ÷ˆFÚñÊFófñGV¬RÚ&˜fó6ñˆÊ÷VÁFÚF7V6ˆÁF‚s¶÷ˆFS””“vñÊFófñGV¬sÚtVÁG&R6ˆ“7V6ˆÁFñÊFófñGV¬‚&˜&ñWL:&ñ˜2RV◊&VvF˜2&V6V&V“VÊ22W&÷ó7<;VW2G&ñ'\:÷F2‚s¢t6W76Ú∆VvFÚFRÜˆ÷ˆ∆ˆv:|:6Û≤÷ˆFÚñÊFófñGV¬FWVÊFRFR&˜fó6ñˆÊ÷ÚF÷ñÊó7G&FófÚ‚w”¬˜‡¢∂6ˆÊfñwW&VB”÷f«6Rbc∆f˜&“ˆÂ7V&÷óC◊∂S”ÁfˆñB7V&÷óBÜRó”‡¢∂÷ˆFS””“vñÊFófñGV¬rbc∆∆&V¬7Gñ∆S◊∑∂Fó7∆ì¢v&∆ˆ6≤r∆÷&vñ‰&˜GFˆ”£'◊”‰ñFVÁFñfñ6F˜"W76ˆ¿¢∆ñÁWB&WVó&VBWFÙ6ˆ◊∆WFS“'W6W&Ê÷R"f«VS◊∂∆ˆvñÁ“ˆ‰6ÜÊvS◊∂S”Á6WD∆ˆvñ‚ÜRÁF&vWBÁf«VRó“÷ñ‰∆VÊwFÉ◊≥7“÷Ñ∆VÊwFÉ◊≥É“7Gñ∆S◊∑∑vñGFÉ¢sRw◊“Û‡¢¬ˆ∆&V√Á–¢∆∆&V¬7Gñ∆S◊∑∂Fó7∆ì¢v&∆ˆ6≤r∆÷&vñ‰&˜GFˆ”£'◊”‰7&VFVÊ6ñ¬FR6W76¢∆ñÁWB&WVó&VBWFÙ6ˆ◊∆WFS“&7W'&VÁB◊77v˜&B"GóS“'77v˜&B"f«VS◊∑77á&6W“ˆ‰6ÜÊvS◊∂S”Á6WE77á&6RÜRÁF&vWBÁf«VRó“÷ñ‰∆VÊwFÉ◊∂÷ˆFS””“vñÊFófñGV¬sÛ3#£#G“÷Ñ∆VÊwFÉ◊≥c“7Gñ∆S◊∑∑vñGFÉ¢sRw◊“Û‡¢¬ˆ∆&V√‡¢∂W'&˜"bc«&ˆ∆S“&∆W'B"7Gñ∆S◊∑∂6ˆ∆˜#¢r63#c#rw◊”Á∂W'&˜'”¬˜Á–¢∆'WGFˆ‚Fó6&∆VC◊∂'W7ó“GóS“'7V&÷óB#Á∂'W7ìÚtWFVÁFñ6ÊF˛(
bs¢tVÁG&"w”¬ˆ'WGFˆ„‡¢¬ˆf˜&”Á–¢«7Gñ∆S◊∑∂fˆÁE6ó¶S£"∆6ˆ∆˜#¢r3f#s#Éw◊”‰2W&÷ó7<;VW2<:6Úf∆ñFF2ÊÚ6W'fñF˜"‚6W76ÚFRÜˆ÷ˆ∆ˆv:|:6ÚÏ:6ÚWVóf∆R:&ˆG\:|:6Ú„¬˜‡¢¬˜6V7Fñˆ„‡¢¬ˆ÷ñ„„∞ß–