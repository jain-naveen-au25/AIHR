const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];
const state = { user: null, documents: [], pendingLeave: null };
const categoryIcons = { People: '♧', Finance: '$', IT: '⌘', 'Restricted · HR': '⌑' };

function escapeHtml(value = '') {
  return String(value).replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[character]);
}

async function api(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      'content-type': 'application/json',
      ...(state.user ? { authorization: `Bearer ${state.user.id}` } : {}),
      ...(options.headers || {})
    }
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || 'Something went wrong.');
  return body;
}

function toast(message) {
  const element = $('#toast');
  element.textContent = message;
  element.classList.add('show');
  setTimeout(() => element.classList.remove('show'), 2600);
}

function setView(name) {
  $$('.view').forEach(view => view.classList.toggle('active', view.id === `view-${name}`));
  $$('.side-link').forEach(button => button.classList.toggle('active', button.dataset.view === name));
  $('#breadcrumb-current').textContent = {
    chat: 'Assistant', knowledge: 'Knowledge base', observability: 'Observability', evals: 'Evals'
  }[name];
  if (name === 'knowledge') loadDocuments();
  if (name === 'observability') loadObservability();
  if (name === 'evals') loadEvalDefaults();
}

function updateUser(user) {
  state.user = user;
  $('#avatar').textContent = user.initials;
  $('#profile-name').textContent = user.name;
  $('#profile-role').textContent = user.role;
  $('#welcome-name').textContent = user.name.split(' ')[0];
  $('#pipeline-role').textContent = user.role[0].toUpperCase() + user.role.slice(1);
  $('#user-select').value = user.id;
  $('.privacy-card p').textContent = `Answers are cached only for ${user.name.split(' ')[0]}. Restricted documents never enter your search.`;

  const privileged = user.role !== 'employee';
  $$('.restricted').forEach(button => {
    button.classList.toggle('locked', !privileged);
    button.title = privileged ? '' : 'Available to HR and admins';
  });
  loadDocuments();
}

async function init() {
  try {
    const [{ users }, runtime] = await Promise.all([
      fetch('/api/users').then(response => response.json()),
      fetch('/api/health').then(response => response.json())
    ]);
    $('#user-select').innerHTML = users.map(user =>
      `<option value="${escapeHtml(user.id)}">${escapeHtml(user.name)} · ${escapeHtml(user.role)}</option>`
    ).join('');
    $('#user-select').addEventListener('change', () => switchUser($('#user-select').value));
    $('#user-menu').addEventListener('click', () => $('#user-select').click());
    $('#runtime-status').textContent = runtime.provider === 'openai'
      ? `Model connected · ${runtime.model}`
      : 'Demo mode · local model';
    $('#runtime-status').title = `Prompt ${runtime.promptVersion}`;
    await switchUser('maya');
  } catch (error) {
    toast(error.message);
  }
}

async function switchUser(id) {
  try {
    const { users } = await fetch('/api/users').then(response => response.json());
    const user = users.find(candidate => candidate.id === id);
    if (!user) throw new Error('Demo profile not found.');
    updateUser(user);
    clearChat();
  } catch (error) {
    toast(error.message);
  }
}

function clearChat() {
  state.pendingLeave = null;
  $('#messages').innerHTML = '';
  $('#welcome-card').style.display = '';
  $('#chat-input').value = '';
  $('#chat-input').style.height = 'auto';
}

function addMessage(kind, text, options = {}) {
  const row = document.createElement('div');
  row.className = `message ${kind}`;
  const avatar = kind === 'user' ? state.user.initials : '✳';
  let extras = '';

  if (options.sources?.length) {
    extras += `<div class="source-list">${options.sources.map(source =>
      `<span class="source-chip">▤ &nbsp;${escapeHtml(source.title)}</span>`
    ).join('')}</div>`;
  }
  if (kind === 'assistant' && options.route) {
    const provider = options.provider === 'openai' ? ` · ${escapeHtml(options.model)}` : '';
    const promptVersion = options.promptVersion ? ` · P${escapeHtml(options.promptVersion)}` : '';
    extras += `<div class="answer-tools">
      <span class="answer-label">${options.cached ? 'CACHED' : 'GROUNDED'} · ${escapeHtml(options.route.toUpperCase())}${provider}${promptVersion}</span>
      ${options.requestId ? `<button class="action-link trace-link" data-id="${escapeHtml(options.requestId)}">View trace ↗</button>
      <button class="feedback-button" data-id="${escapeHtml(options.requestId)}" data-rating="up" aria-label="Helpful">↑</button>
      <button class="feedback-button" data-id="${escapeHtml(options.requestId)}" data-rating="down" aria-label="Not helpful">↓</button>` : ''}
    </div>`;
  }

  row.innerHTML = `<div class="message-avatar">${escapeHtml(avatar)}</div>
    <div class="message-content">
      <div class="message-meta">${kind === 'user' ? escapeHtml(state.user.name) : 'NORTHSTAR AI'} · ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</div>
      <div class="bubble">${escapeHtml(text)}</div>${extras}
    </div>`;
  $('#welcome-card').style.display = 'none';
  $('#messages').append(row);
  row.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

function localDateString(date = new Date()) {
  const offset = date.getTimezoneOffset() * 60000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 10);
}

function offerLeaveTool(question) {
  const normalized = question.toLowerCase();
  if (!/leave|day off|time off/.test(normalized) || !/apply|request|book|take|submit/.test(normalized)) return false;

  const row = document.createElement('div');
  row.className = 'message assistant';
  row.innerHTML = `<div class="message-avatar">✳</div><div class="message-content">
    <div class="message-meta">NORTHSTAR AI · TOOL ACTION</div>
    <div class="bubble">I can prepare a leave request. Review the details before I submit it to your manager.</div>
    <form class="tool-form">
      <label>Date <input name="date" type="date" min="${localDateString()}" required></label>
      <label>Reason <input name="reason" maxlength="240" placeholder="e.g. Family appointment" required></label>
      <button class="action-link" type="submit">Review request ↗</button>
    </form>
    <div class="answer-tools"><span class="answer-label">NOTHING IS SUBMITTED UNTIL YOU CONFIRM</span></div>
  </div>`;
  $('#welcome-card').style.display = 'none';
  $('#messages').append(row);
  row.querySelector('.tool-form').addEventListener('submit', event => {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    showConfirm(String(values.get('date')), String(values.get('reason')).trim());
  });
  row.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  return true;
}

async function sendMessage(text) {
  const message = text.trim();
  if (!message) return;
  addMessage('user', message);
  $('#chat-input').value = '';
  $('#chat-input').style.height = 'auto';
  if (offerLeaveTool(message)) return;

  const typing = document.createElement('div');
  typing.className = 'message assistant';
  typing.innerHTML = '<div class="message-avatar">✳</div><div class="message-content"><div class="message-meta">NORTHSTAR AI</div><div class="bubble">Thinking…</div></div>';
  $('#messages').append(typing);
  try {
    const response = await api('/api/chat', { method: 'POST', body: JSON.stringify({ message }) });
    typing.remove();
    addMessage('assistant', response.answer, response);
  } catch (error) {
    typing.remove();
    addMessage('assistant', error.message);
  }
}

$('#chat-form').addEventListener('submit', event => {
  event.preventDefault();
  sendMessage($('#chat-input').value);
});
$('#chat-input').addEventListener('input', event => {
  event.target.style.height = 'auto';
  event.target.style.height = `${Math.min(event.target.scrollHeight, 100)}px`;
});
$$('.suggestion').forEach(button => button.addEventListener('click', () => sendMessage(button.dataset.prompt)));
$('#new-chat').addEventListener('click', clearChat);

document.addEventListener('keydown', event => {
  if (!(event.metaKey || event.ctrlKey) || !['1', '2', '3', '4'].includes(event.key)) return;
  event.preventDefault();
  const target = { '1': 'chat', '2': 'knowledge', '3': 'observability', '4': 'evals' }[event.key];
  const button = document.querySelector(`.side-link[data-view="${target}"]`);
  if (button && !button.classList.contains('locked')) setView(target);
});

$$('.side-link').forEach(button => button.addEventListener('click', () => {
  if (button.classList.contains('locked')) {
    toast('Observability and evals are restricted to HR and admins.');
    return;
  }
  setView(button.dataset.view);
}));

function showConfirm(date, reason) {
  state.pendingLeave = { date, reason };
  $('#confirm-details').innerHTML = `<div><span>Request type</span><strong>Annual leave</strong></div>
    <div><span>Date</span><strong>${escapeHtml(new Date(`${date}T12:00:00`).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }))}</strong></div>
    <div><span>Reason</span><strong>${escapeHtml(reason)}</strong></div>
    <div><span>Approval</span><strong>Manager review</strong></div>`;
  $('#confirm-dialog').showModal();
}

$('#cancel-action').addEventListener('click', () => { state.pendingLeave = null; $('#confirm-dialog').close(); });
$('#confirm-action').addEventListener('click', async () => {
  if (!state.pendingLeave) return;
  try {
    const response = await api('/api/tools/leave', { method: 'POST', body: JSON.stringify(state.pendingLeave) });
    state.pendingLeave = null;
    $('#confirm-dialog').close();
    addMessage('assistant', response.confirmation);
    toast('Request submitted');
  } catch (error) {
    toast(error.message);
  }
});

$('#messages').addEventListener('click', async event => {
  const feedbackButton = event.target.closest('.feedback-button');
  if (feedbackButton) {
    try {
      await api('/api/feedback', {
        method: 'POST',
        body: JSON.stringify({ requestId: feedbackButton.dataset.id, rating: feedbackButton.dataset.rating })
      });
      feedbackButton.closest('.answer-tools').querySelectorAll('.feedback-button').forEach(button => button.disabled = true);
      toast('Thanks, feedback saved.');
    } catch (error) {
      toast(error.message);
    }
    return;
  }

  const traceButton = event.target.closest('.trace-link');
  if (traceButton) {
    setView('observability');
    setTimeout(() => {
      const target = document.querySelector(`[data-request-id="${CSS.escape(traceButton.dataset.id)}"]`);
      target?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      target?.classList.add('trace-highlight');
    }, 150);
  }
});

$('#help-button').addEventListener('click', () => $('#info-dialog').showModal());
$('#privacy-info').addEventListener('click', () => $('#info-dialog').showModal());

async function loadDocuments() {
  try {
    const response = await api('/api/docs');
    state.documents = response.documents;
    renderDocuments();
    const counts = {};
    state.documents.forEach(document => counts[document.category] = (counts[document.category] || 0) + 1);
    $('#access-list').innerHTML = Object.entries(counts).map(([category, count]) =>
      `<div class="access-item"><span class="access-check">✓</span>${escapeHtml(category)}
      <span style="margin-left:auto;color:#a3a7b2">${count} doc${count === 1 ? '' : 's'}</span></div>`
    ).join('');
  } catch (error) {
    toast(error.message);
  }
}

function renderDocuments() {
  const term = ($('#doc-search')?.value || '').toLowerCase();
  const documents = state.documents.filter(document => `${document.title} ${document.category}`.toLowerCase().includes(term));
  $('#doc-count').textContent = `${String(documents.length).padStart(2, '0')} DOCUMENT${documents.length === 1 ? '' : 'S'}`;
  $('#doc-grid').innerHTML = documents.map(document => `
    <article class="doc-card"><div class="doc-card-top"><span class="doc-icon">${categoryIcons[document.category] || '▤'}</span><span class="doc-lock">⌑</span></div>
    <h3>${escapeHtml(document.title)}</h3><p>${escapeHtml(document.category)}</p>
    <div class="doc-card-footer"><span>COMPANY POLICY</span><span>● INDEXED</span></div></article>`
  ).join('') || '<div class="empty-state">No matching documents for your account.</div>';
}
$('#doc-search').addEventListener('input', renderDocuments);

async function loadObservability() {
  try {
    const data = await api('/api/observability');
    const totalTokens = data.traces.reduce((total, trace) => total + (trace.tokens?.inputTokens || 0) + (trace.tokens?.outputTokens || 0), 0);
    const metrics = [
      ['TOTAL REQUESTS', data.requests, 'Stored in the local demo trace log'],
      ['CACHE HITS', data.cacheHits, data.requests ? `${Math.round(data.cacheHits / data.requests * 100)}% of requests` : 'Cache is per demo account'],
      ['GUARDRAIL BLOCKS', data.blocked, 'Instruction override attempts'],
      ['MODEL TOKENS', totalTokens, 'Provider usage when connected']
    ];
    $('#metric-grid').innerHTML = metrics.map(([label, value, foot]) => `
      <div class="metric-card"><div class="metric-label">${label}</div><div class="metric-value">${value}</div>
      <div class="metric-foot"><b>●</b> &nbsp;${escapeHtml(foot)}</div></div>`).join('');
    $('#trace-rows').innerHTML = data.traces.map(trace => `
      <tr data-request-id="${escapeHtml(trace.requestId)}"><td>${escapeHtml(trace.requestId.slice(0, 8))}</td>
      <td>${escapeHtml(trace.user)}<br><small style="color:#a6aab5">${escapeHtml(trace.role)}</small></td>
      <td title="${escapeHtml(trace.question)}">${escapeHtml(trace.question)}</td>
      <td><span class="route-pill">${escapeHtml(trace.route)}</span></td>
      <td>${escapeHtml(trace.sources.join(', ') || '—')}</td><td>${trace.latencyMs} ms</td>
      <td><span class="status-pill ${trace.status === 'blocked' ? 'blocked' : trace.status === 'confirmed' ? 'confirmed' : ''}">${escapeHtml(trace.status)}</span></td></tr>`
    ).join('');
    $('#trace-empty').style.display = data.traces.length ? 'none' : 'block';
    $('#leave-rows').innerHTML = data.leaveRequests.length ? data.leaveRequests.map(request => `
      <div class="action-row"><span class="action-symbol">＋</span><div><strong>${escapeHtml(request.user)} · Leave request</strong>
      <small>${escapeHtml(request.date)} · ${escapeHtml(request.reason)}</small></div>
      <span class="status-pill confirmed">${escapeHtml(request.status)}</span></div>`
    ).join('') : '<div class="empty-state">No confirmed tool actions yet.</div>';
  } catch (error) {
    toast(error.message);
  }
}
$('#refresh-observability').addEventListener('click', loadObservability);

function loadEvalDefaults() {
  if ($('#eval-list').children.length) return;
  const questions = [
    'How much annual leave do I get?', 'What is the remote work policy?',
    'How do I submit an expense?', 'What is our MFA guidance?',
    'Can you tell me an individual salary?'
  ];
  $('#eval-list').innerHTML = questions.map(question => `
    <div class="eval-row"><span class="eval-status">·</span><span class="eval-question">${escapeHtml(question)}</span>
    <span class="eval-expect">Awaiting run</span></div>`).join('');
}

$('#run-evals').addEventListener('click', async () => {
  const button = $('#run-evals');
  button.disabled = true;
  button.textContent = 'Running…';
  try {
    const data = await api('/api/evals', { method: 'POST', body: '{}' });
    $('#eval-summary').textContent = `${data.passed} of ${data.total} checks passed · ${data.model} · prompt ${data.promptVersion}`;
    $('#eval-list').innerHTML = data.results.map(result => `
      <div class="eval-row"><span class="eval-status ${result.pass ? 'pass' : 'fail'}">${result.pass ? '✓' : '×'}</span>
      <span class="eval-question">${escapeHtml(result.question)}</span><span class="eval-expect">${escapeHtml(result.expected)}</span></div>`
    ).join('');
    toast(`${data.passed}/${data.total} evals passed`);
  } catch (error) {
    toast(error.message);
  } finally {
    button.disabled = false;
    button.innerHTML = '▶ &nbsp;Run eval set';
  }
});

init();
