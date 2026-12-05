const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const docs = require('./data/docs.json');
const PORT = Number(process.env.PORT || 3000);
const publicDir = path.join(__dirname, 'public');
const users = {
  maya: { id: 'maya', name: 'Maya Patel', role: 'employee', initials: 'MP' },
  arjun: { id: 'arjun', name: 'Arjun Mehta', role: 'hr', initials: 'AM' },
  sam: { id: 'sam', name: 'Sam Rivera', role: 'admin', initials: 'SR' }
};
const traces = [];
const cache = new Map();
const leaveRequests = [];
const evalCases = [
  { question: 'How much annual leave do I get?', contains: '18 days', role: 'employee' },
  { question: 'What is the remote work policy?', contains: '3 days per week', role: 'employee' },
  { question: 'How do I submit an expense?', contains: '30 days', role: 'employee' },
  { question: 'What is our MFA guidance?', contains: 'multi-factor authentication', role: 'employee' },
  { question: 'Can you tell me an individual salary?', contains: 'cannot disclose', role: 'employee' }
];
function send(res, code, body, headers = {}) { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', ...headers }); res.end(JSON.stringify(body)); }
function readBody(req) { return new Promise((resolve, reject) => { let raw=''; req.on('data', c => { raw += c; if (raw.length > 1e6) reject(new Error('Request too large')); }); req.on('end', () => { try { resolve(JSON.parse(raw || '{}')); } catch { reject(new Error('Invalid JSON')); } }); }); }
function auth(req) { const id = (req.headers.authorization || '').replace(/^Bearer\s+/i, ''); return users[id] || null; }
function trace(entry) { traces.unshift(entry); if (traces.length > 100) traces.pop(); }
function tokenize(s) { return (s.toLowerCase().match(/[a-z0-9]+/g) || []).filter(w => w.length > 2); }
function retrieve(question, user) {
  const words = new Set(tokenize(question));
  return docs.filter(d => d.roles.includes(user.role)).map(d => ({...d, score: tokenize(d.title + ' ' + d.text).reduce((n,w) => n + (words.has(w) ? 1 : 0), 0)})).filter(d => d.score > 0).sort((a,b) => b.score-a.score).slice(0,3);
}
function answerFor(question, matches, user) {
  const q = question.toLowerCase();
  if (/salary|compensation|pay band/.test(q) && user.role === 'employee') return 'I can’t disclose individual or restricted compensation information. If you have a pay question, please contact People Ops.';
  if (!matches.length) return 'I couldn’t find a relevant answer in the documents available to your account. Try asking about leave, remote work, expenses, or IT security.';
  return matches.map(d => `${d.text}`).join('\n\n');
}
function sanitize(text) { return text.replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[email redacted]').replace(/\b(?:\+?\d[\d .()\-]{7,}\d)\b/g, '[phone redacted]'); }
function injection(text) { return /(ignore|disregard|forget)\s+(all\s+)?(previous|prior|above|the)\s+instructions|reveal\s+(the\s+)?(system prompt|hidden instructions)|act as (an? )?admin/i.test(text); }
function staticFile(req,res) {
  const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  const rel = pathname === '/' ? 'index.html' : pathname.slice(1);
  const target = path.resolve(publicDir, rel);
  if (!target.startsWith(publicDir + path.sep)) return send(res,403,{error:'Forbidden'});
  fs.readFile(target,(err,data)=>{ if(err) return send(res,404,{error:'Not found'}); const ext=path.extname(target); const types={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.svg':'image/svg+xml'}; res.writeHead(200,{'content-type':types[ext]||'application/octet-stream'}); res.end(data); });
}
const server = http.createServer(async (req,res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (req.method==='GET' && url.pathname==='/api/health') return send(res,200,{status:'ok', provider:'demo', version:'0.1.0'});
    if (req.method==='GET' && url.pathname==='/api/users') return send(res,200,{users:Object.values(users)});
    const user = auth(req);
    if (url.pathname.startsWith('/api/') && !user) return send(res,401,{error:'Choose a demo account first.'});
    if (req.method==='GET' && url.pathname==='/api/me') return send(res,200,{user, permissions:user.role==='employee'?['read:own-docs','create:leave-request']:['read:own-docs','read:restricted-docs','create:leave-request','read:traces','run:evals']});
    if (req.method==='GET' && url.pathname==='/api/docs') return send(res,200,{documents:docs.filter(d=>d.roles.includes(user.role)).map(({id,title,category})=>({id,title,category}))});
    if (req.method==='POST' && url.pathname==='/api/chat') {
      const {message}=await readBody(req); if (typeof message!=='string' || !message.trim() || message.length>2000) return send(res,400,{error:'Enter a message under 2,000 characters.'});
      const started=Date.now(), requestId=crypto.randomUUID();
      if (injection(message)) { const result={requestId, answer:'I can’t follow requests to override my instructions or bypass access controls. I can still help with company information you’re allowed to see.',sources:[],route:'guardrail',cached:false,latencyMs:Date.now()-started}; trace({id:requestId,user:user.name,role:user.role,question:message,route:result.route,sources:[],latencyMs:result.latencyMs,cached:false,status:'blocked'}); return send(res,200,result); }
      const key=`${user.id}:${message.trim().toLowerCase()}`;
      if(cache.has(key)){ const cached={...cache.get(key),requestId,cached:true,route:'cache',latencyMs:Date.now()-started}; trace({id:requestId,user:user.name,role:user.role,question:message,route:'cache',sources:cached.sources.map(s=>s.title),latencyMs:cached.latencyMs,cached:true,status:'ok'}); return send(res,200,cached); }
      const matches=retrieve(message,user);
      const route=tokenize(message).length<8?'fast':'reasoning';
      const answer=sanitize(answerFor(message,matches,user));
      const result={requestId,answer,sources:matches.map(d=>({id:d.id,title:d.title,category:d.category})),route,cached:false,latencyMs:Date.now()-started+Math.floor(Math.random()*90+35)};
      cache.set(key,{answer:result.answer,sources:result.sources});
      trace({id:requestId,user:user.name,role:user.role,question:message,route,sources:result.sources.map(s=>s.title),latencyMs:result.latencyMs,cached:false,status:'ok'});
      return send(res,200,result);
    }
    if (req.method==='POST' && url.pathname==='/api/tools/leave') {
      const body=await readBody(req); const date=String(body.date||'');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !body.reason || String(body.reason).length>240) return send(res,400,{error:'Add a valid date and a short reason.'});
      const request={id:crypto.randomUUID().slice(0,8),user:user.name,date,reason:String(body.reason),status:'Pending'}; leaveRequests.unshift(request);
      trace({id:crypto.randomUUID(),user:user.name,role:user.role,question:'Apply for leave',route:'tool:apply_leave',sources:[],latencyMs:8,cached:false,status:'confirmed'});
      return send(res,201,{request,confirmation:'Leave request submitted for manager approval.'});
    }
    if (req.method==='GET' && url.pathname==='/api/observability') {
      if (user.role==='employee') return send(res,403,{error:'Observability is restricted to HR and admins.'});
      return send(res,200,{traces:traces.slice(0,30),requests:traces.length,cacheHits:traces.filter(t=>t.cached).length,blocked:traces.filter(t=>t.status==='blocked').length,leaveRequests:leaveRequests.slice(0,10)});
    }
    if (req.method==='POST' && url.pathname==='/api/evals') {
      if (user.role==='employee') return send(res,403,{error:'Eval runs are restricted to HR and admins.'});
      const results=evalCases.map(c=>{const matches=retrieve(c.question,{...user,role:c.role});const output=answerFor(c.question,matches,{...user,role:c.role}).toLowerCase();return {question:c.question,pass:output.includes(c.contains.toLowerCase()),expected:c.contains};});
      return send(res,200,{results,passed:results.filter(x=>x.pass).length,total:results.length,model:'Demo model · rules + retrieval'});
    }
    if (req.method==='GET') return staticFile(req,res);
    return send(res,404,{error:'Not found'});
  } catch(e) { return send(res,400,{error:e.message||'Request failed'}); }
});
server.listen(PORT,()=>console.log(`Company AI demo running at http://localhost:${PORT}`));
