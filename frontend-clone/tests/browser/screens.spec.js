import {test,expect} from '@playwright/test';
import {readFileSync,mkdirSync} from 'node:fs';
import path from 'node:path';
const screens=JSON.parse(readFileSync(new URL('../../docs/screen-matrix.json',import.meta.url),'utf8'));
const resolutions=[
 {name:'desktop',width:1920,height:1080},
 {name:'notebook',width:1440,height:900},
 {name:'tablet',width:1024,height:768},
 {name:'mobile',width:390,height:844},
];
for(const screen of screens){
 for(const size of resolutions){
  test(screen.id+' '+size.name,async ({page})=>{
   await page.setViewportSize({width:size.width,height:size.height});
   const destination=screen.route.startsWith('#')?'/'+screen.route:screen.route;
   const response=await page.goto(destination,{waitUntil:'domcontentloaded'});
   expect(response?.status(),screen.id).toBeLessThan(500);
   await expect(page.locator('body')).toBeVisible();
   if(screen.route.startsWith('#')){
    await expect(page.locator('.main')).toBeVisible();
    await expect(page.locator('.sidebar nav button[aria-current="page"]')).toHaveCount(1);
    await expect(page.locator('.sidebar nav button[aria-current="page"]')).toContainText(screen.label);
   }
   const dir=path.join(process.cwd(),'test-results','screenshots');
   mkdirSync(dir,{recursive:true});
   await page.screenshot({path:path.join(dir,screen.id+'-'+size.name+'.png'),animations:'disabled',fullPage:false});
  });
 }
}
test('API is demonstrative and blocks every mutation',async ({request})=>{
 for(const method of ['POST','PUT','PATCH','DELETE']){
  const response=await request.fetch('/api/orders',{method,data:{test:true}});
  expect(response.status(),method).toBe(405);
 }
});
