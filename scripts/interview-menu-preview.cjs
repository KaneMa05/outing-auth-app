const http=require('node:http'),fs=require('node:fs'),path=require('node:path');
const root=process.cwd();
const html=`<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>모의면접 테스트</title><link rel="stylesheet" href="/interview-prep.css"><link rel="stylesheet" href="/interview-portal.css"><link rel="stylesheet" href="/interview-app.css"><style>html,body{margin:0;background:#f5f8fa;font-family:-apple-system,BlinkMacSystemFont,sans-serif}.ip-app-header{padding-top:22px}body:before{content:'테스트 미리보기 · 실제 횟수 차감 없음';display:block;text-align:center;font-size:11px;background:#eaf6f2;color:#267567;padding:7px}</style></head><body><main id="app"></main><script type="module">
import {mountInterviewApp} from '/interview-app-ui.js';
window.__ronparkMockTestApp=true;window.__ronparkOpenAIPractice=true;
window.__previewCalls=[];
if(!location.hash)history.replaceState(null,'','#interview-prep?tab=mock');
const request=async action=>{window.__previewCalls.push(action);if(action==='mock_status')return {ok:true,allowed:true};return {ok:true,member:{},notices:[]};};
const aiRequest=async(url,body)=>{window.__previewCalls.push(body.action);if(body.action==='quota')return {ok:true,totalLimit:10,usedTotal:0,remainingTotal:10};if(body.action==='launch')return {ok:true,code:'A'.repeat(43)};return {ok:false};};
await mountInterviewApp(document.querySelector('#app'),{request,aiRequest,account:{id:'local-preview',accessProduct:'interview_package'}});
</script></body></html>`;
// Run from the repository root: npm run preview:interview-menu. No live API calls.
http.createServer((req,res)=>{res.setHeader('Cache-Control','no-store');const url=new URL(req.url,'http://localhost');if(url.pathname==='/preview'){res.setHeader('Content-Type','text/html; charset=utf-8');return res.end(html);}const file=path.resolve(root,'.'+decodeURIComponent(url.pathname));if(!file.startsWith(root+path.sep)||!['.js','.mjs','.css'].includes(path.extname(file))||!fs.existsSync(file)){res.statusCode=404;return res.end();}res.setHeader('Content-Type',path.extname(file)==='.css'?'text/css':'text/javascript');res.end(fs.readFileSync(file));}).listen(3088,'127.0.0.1',()=>process.stdout.write('Interview menu preview ready on localhost:3088\n'));
