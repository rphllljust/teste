import {defineConfig} from '@playwright/test';
export default defineConfig({
 testDir:'./tests/browser',timeout:60000,expect:{timeout:10000},
 reporter:'list',workers:2,fullyParallel:true,retries:0,
 use:{baseURL:'http://127.0.0.1:3000',trace:'retain-on-failure'},
 webServer:{command:'npm run start -- --hostname 127.0.0.1 --port 3000',url:'http://127.0.0.1:3000',reuseExistingServer:!process.env.CI,timeout:120000}
});
