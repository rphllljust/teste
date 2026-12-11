import { NextResponse } from 'next/server';
/** Local presentation fixtures. There is deliberately NO proxy to Railway or PostgreSQL. */
function emptyPage(url:URL){const page=Math.max(1,Number(url.searchParams.get('page')||1)||1);const pageSize=Math.max(1,Number(url.searchParams.get('pageSize')||25)||25);return {page,pageSize,limit:pageSize,offset:(page-1)*pageSize,total:0,sourceTotal:0,hasMore:false};}
const headers={'Cache-Control':'no-store','X-Cisne-Clone':'frontend-only'};
export async function GET(request:Request){
 const url=new URL(request.url),path=decodeURIComponent(url.pathname.slice('/api/'.length)),pageInfo=emptyPage(url),generatedAt='2026-12-05T00:00:00.000Z';
 if(path==='orders')return NextResponse.json({orders:[],items:[],total:0,summary:{total:0,drafts:0,planned:0,pendingMeasurements:0},generatedAt,pageInfo,source:'clone_fixture'}, {headers});
 if(path==='views')return NextResponse.json({views:[],source:'clone_fixture'}, {headers});
 if(path==='operation')return NextResponse.json({items:[],measurements:[],invoices:[],receivables:[],events:[],relations:[],pageInfo,total:0,metrics:[],generatedAt,source:'clone_fixture'}, {headers});
 if(path==='crm')return NextResponse.json({leads:[],opportunities:[],clients:[],totals:{leads:0,opportunities:0,qualified:0,open:0,won:0,clients:0},limits:{leads:25,opportunities:25},pageInfo,source:'clone_fixture'}, {headers});
 if(path.startsWith('auth/'))return NextResponse.json({authenticated:false,clone:true,message:'O clone não usa sessões reais.'},{headers});
 if(['clients','contracts','proposals','procurement','assets','professionals','payables','inventory','mrp','rentals','transport','purchase-orders','workflow/approvals'].includes(path))return NextResponse.json({items:[],orders:[],summary:{total:0},pageInfo,source:'clone_fixture'}, {headers});
 return NextResponse.json({error:'Visualização independente: este recurso não possui fixture de leitura implementada.',code:'CLONE_FIXTURE_UNAVAILABLE',source:'clone_fixture'}, {status:503,headers});
}
function readonly(){return NextResponse.json({error:'Clone frontend demonstrativo: operações de gravação não são executadas.',code:'CLONE_READ_ONLY'},{status:405,headers});}
export const POST=readonly;export const PUT=readonly;export const PATCH=readonly;export const DELETE=readonly;
