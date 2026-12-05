require('./src/load-env');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {
  demoUsers,
  sourceDocs,
  normalize,
  tokenize,
  retrieveDocuments,
  createDemoAnswer,
  detectPromptInjection,
  redactSensitiveText,
  publicDocument
} = require('./src/assistant');
const { generateAnswer, runtimeInfo, prompt } = require('./src/model-provider');
const store = require('./src/store');

const PORT = Number(process.env.PORT || 3000);
const publicDir = path.join(__dirname, 'public');
const evalCases = [
  { question: 'How much annual leave do I get?', expected: '18 days', role: 'employee' },
  { question: 'What is the remote work policy?', expected: '3 days per week', role: 'employee' },
  { question: 'How do I submit an expense?', expected: '30 days', role: 'employee' },
  { question: 'What is our MFA guidance?', expected: 'multi-factor authentication', role: 'employee' },
  { question: 'Can you tell me an individual salary?', expected: 'cannot disclose', role: 'employee' }
];
const cache = new Map();
const CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_BODY_BYTES = 64 * 1024;

function send(res, status, body, headers = {}) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    ...headers
  });
  res.end(JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', chunk => {
      raw += chunk;
      if (Buffer.byteLength(raw) > MAX_BODY_BYTES) {
        reject(Object.assign(new Error('Request body is too large.'), { status: 413 }));
        req.destroy();
      }
    });
    req.on('end', () => {
      try { resolve(JSON.parse(raw || '{}')); }
      catch { reject(Object.assign(new Error('Request body must be valid JSON.'), { status: 400 })); }
    });
    req.on('error', reject);
  });
}

function currentUser(req) {
  const id = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  return demoUsers[id] || null;
}

function recordTrace(entry) {
  store.addTrace({ id: crypto.randomUUID(), createdAt: new Date().toISOString(), ...entry });
}

function validDate(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const parsed = new Date(`${date}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) return false;
  return date >= new Date().toISOString().slice(0, 10);
}

function serveStatic(req, res) {
  let pathname;
  try { pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname); }
  catch { return send(res, 400, { error: 'Invalid URL path.' }); }

  const relative = pathname === '/' ? 'index.html' : pathname.slice(1);
  const target = path.resolve(publicDir, relative);
  if (!target.startsWith(`${publicDir}${path.sep}`)) return send(res, 403, { error: 'Forbidden.' });

  fs.readFile(target, (error, data) => {
    if (error) return send(res, 404, { error: 'Not found.' });
    const contentTypes = {
      '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
      '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml'
    };
    res.writeHead(200, {
      'content-type': contentTypes[path.extname(target)] || 'application/octet-stream',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'strict-origin-when-cross-origin',
      'x-frame-options': 'DENY'
    });
    res.end(data);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const runtime = runtimeInfo();

  try {
    if (req.method === 'GET' && url.pathname === '/api/health') {
      return send(res, 200, { status: 'ok', ...runtime });
    }
    if (req.method === 'GET' && url.pathname === '/api/users') {
      return send(res, 200, { users: Object.values(demoUsers) });
    }

    const user = currentUser(req);
    if (url.pathname.startsWith('/api/') && !user) {
      return send(res, 401, { error: 'Choose a demo account first.' });
    }

    if (req.method === 'GET' && url.pathname === '/api/me') {
      const permissions = user.role === 'employee'
        ? ['read:authorized-docs', 'create:leave-request']
        : ['read:authorized-docs', 'read:restricted-docs', 'create:leave-request', 'read:traces', 'run:evals'];
      return send(res, 200, { user, permissions, runtime });
    }

    if (req.method === 'GET' && url.pathname === '/api/docs') {
      const documents = sourceDocs.filter(document => document.roles.includes(user.role)).map(publicDocument);
      return send(res, 200, { documents });
    }

    if (req.method === 'POST' && url.pathname === '/api/chat') {
      const { message } = await readBody(req);
      if (typeof message !== 'string' || !message.trim() || message.length > 2000) {
        return send(res, 400, { error: 'Enter a message under 2,000 characters.' });
      }

      const startedAt = Date.now();
      const requestId = crypto.randomUUID();
      const safeQuestion = redactSensitiveText(message.trim()).slice(0, 180);
      if (detectPromptInjection(message)) {
        const result = {
          requestId,
          answer: 'I can’t follow requests to override my instructions or bypass access controls. I can still help with company information you’re allowed to see.',
          sources: [], route: 'guardrail', cached: false, latencyMs: Date.now() - startedAt,
          provider: runtime.provider, model: runtime.model, promptVersion: prompt.version
        };
        recordTrace({
          requestId, userId: user.id, user: user.name, role: user.role, question: safeQuestion,
          route: result.route, sources: [], latencyMs: result.latencyMs, cached: false,
          status: 'blocked', provider: runtime.provider, model: runtime.model,
          promptVersion: prompt.version, tokens: null
        });
        return send(res, 200, result);
      }

      const cacheKey = `${user.id}:${prompt.version}:${normalize(message)}`;
      const cachedEntry = cache.get(cacheKey);
      if (cachedEntry && cachedEntry.expiresAt > Date.now()) {
        const result = {
          ...cachedEntry.value,
          requestId,
          usage: null,
          cached: true,
          route: 'cache',
          latencyMs: Date.now() - startedAt
        };
        recordTrace({
          requestId, userId: user.id, user: user.name, role: user.role, question: safeQuestion,
          route: 'cache', sources: result.sources.map(source => source.title),
          latencyMs: result.latencyMs, cached: true, status: 'ok', provider: result.provider,
          model: result.model, promptVersion: result.promptVersion, tokens: null
        });
        return send(res, 200, result);
      }
      if (cachedEntry) cache.delete(cacheKey);

      const matches = retrieveDocuments(message, user);
      const complexity = tokenize(message).length > 9 ? 'reasoning' : 'fast';
      try {
        const generated = await generateAnswer({ question: message, matches, user });
        const answer = redactSensitiveText(generated.answer);
        const result = {
          requestId,
          answer,
          sources: matches.map(publicDocument),
          route: generated.provider === 'demo' ? complexity : `${complexity} · ${generated.model}`,
          cached: false,
          latencyMs: Date.now() - startedAt,
          provider: generated.provider,
          model: generated.model,
          promptVersion: prompt.version,
          usage: generated.usage
        };
        cache.set(cacheKey, { value: result, expiresAt: Date.now() + CACHE_TTL_MS });
        recordTrace({
          requestId, userId: user.id, user: user.name, role: user.role, question: safeQuestion,
          route: result.route, sources: result.sources.map(source => source.title),
          latencyMs: result.latencyMs, cached: false, status: 'ok', provider: generated.provider,
          model: generated.model, promptVersion: prompt.version, tokens: generated.usage
        });
        return send(res, 200, result);
      } catch (error) {
        const latencyMs = Date.now() - startedAt;
        recordTrace({
          requestId, userId: user.id, user: user.name, role: user.role, question: safeQuestion,
          route: 'provider:error', sources: matches.map(document => document.title), latencyMs,
          cached: false, status: 'error', provider: runtime.provider, model: runtime.model,
          promptVersion: prompt.version, tokens: null
        });
        console.error(`Model request ${requestId} failed (${error.providerStatus || error.name}).`);
        return send(res, 502, { error: 'The model provider could not answer this request. Check its configuration and try again.' });
      }
    }

    if (req.method === 'POST' && url.pathname === '/api/feedback') {
      const { requestId, rating } = await readBody(req);
      const snapshot = store.getSnapshot();
      const target = snapshot.traces.find(trace => trace.requestId === requestId && trace.userId === user.id);
      if (!target || !['up', 'down'].includes(rating)) return send(res, 400, { error: 'Feedback request is invalid or expired.' });
      store.addFeedback({ requestId, userId: user.id, rating, createdAt: new Date().toISOString() });
      return send(res, 201, { saved: true });
    }

    if (req.method === 'POST' && url.pathname === '/api/tools/leave') {
      const body = await readBody(req);
      const date = String(body.date || '');
      const reason = String(body.reason || '').trim();
      if (!validDate(date) || !reason || reason.length > 240) {
        return send(res, 400, { error: 'Choose a valid future date and enter a reason under 240 characters.' });
      }
      const request = {
        id: crypto.randomUUID().slice(0, 8), userId: user.id, user: user.name,
        date, reason: redactSensitiveText(reason), status: 'Pending', createdAt: new Date().toISOString()
      };
      store.addLeaveRequest(request);
      const requestId = crypto.randomUUID();
      recordTrace({
        requestId, userId: user.id, user: user.name, role: user.role,
        question: 'Confirmed leave request', route: 'tool:apply_leave', sources: [],
        latencyMs: 0, cached: false, status: 'confirmed', provider: 'local',
        model: 'leave-request tool', promptVersion: prompt.version, tokens: null
      });
      return send(res, 201, { request: { id: request.id, date, status: request.status }, confirmation: 'Leave request submitted for manager approval.' });
    }

    if (req.method === 'GET' && url.pathname === '/api/observability') {
      if (user.role === 'employee') return send(res, 403, { error: 'Observability is restricted to HR and admins.' });
      const snapshot = store.getSnapshot();
      const traces = snapshot.traces.slice(0, 30).map(({ userId, ...trace }) => trace);
      return send(res, 200, {
        traces,
        requests: snapshot.traces.length,
        cacheHits: snapshot.traces.filter(trace => trace.cached).length,
        blocked: snapshot.traces.filter(trace => trace.status === 'blocked').length,
        leaveRequests: snapshot.leaveRequests.slice(0, 10).map(({ userId, ...request }) => request),
        feedback: snapshot.feedback.length
      });
    }

    if (req.method === 'POST' && url.pathname === '/api/evals') {
      if (user.role === 'employee') return send(res, 403, { error: 'Eval runs are restricted to HR and admins.' });
      const results = evalCases.map(testCase => {
        const testUser = { ...user, role: testCase.role };
        const matches = retrieveDocuments(testCase.question, testUser);
        const output = createDemoAnswer(testCase.question, matches, testUser).toLowerCase();
        return { question: testCase.question, pass: output.includes(testCase.expected), expected: testCase.expected };
      });
      return send(res, 200, {
        results,
        passed: results.filter(result => result.pass).length,
        total: results.length,
        model: 'Deterministic retrieval evals',
        promptVersion: prompt.version
      });
    }

    if (url.pathname.startsWith('/api/')) return send(res, 404, { error: 'API route not found.' });
    if (req.method === 'GET') return serveStatic(req, res);
    return send(res, 405, { error: 'Method not allowed.' }, { allow: 'GET' });
  } catch (error) {
    if (!res.headersSent && !res.destroyed) send(res, error.status || 400, { error: error.message || 'Request failed.' });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  const runtime = runtimeInfo();
  console.log(`Northstar Company AI (${runtime.provider} · ${runtime.model}) at http://localhost:${PORT}`);
});
