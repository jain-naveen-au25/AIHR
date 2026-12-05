const sourceDocs = require('../data/docs.json');

const demoUsers = {
  maya: { id: 'maya', name: 'Maya Patel', role: 'employee', initials: 'MP' },
  arjun: { id: 'arjun', name: 'Arjun Mehta', role: 'hr', initials: 'AM' },
  sam: { id: 'sam', name: 'Sam Rivera', role: 'admin', initials: 'SR' }
};

const STOP_WORDS = new Set(['about', 'after', 'also', 'and', 'are', 'can', 'did', 'does', 'for', 'from', 'get', 'how', 'into', 'our', 'the', 'this', 'what', 'when', 'where', 'which', 'with', 'would', 'your']);
const SYNONYMS = new Map([
  ['mfa', 'multi factor authentication security'], ['pto', 'leave annual vacation'],
  ['vacation', 'leave annual'], ['wfh', 'remote work'], ['reimbursement', 'expense']
]);

function normalize(text) {
  return String(text).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function tokenize(text) {
  return normalize(text).split(/\s+/).filter(word => word.length > 2 && !STOP_WORDS.has(word));
}

function expandedTokens(text) {
  const terms = new Set(tokenize(text));
  for (const term of [...terms]) {
    for (const synonym of (SYNONYMS.get(term) || '').split(' ')) if (synonym) terms.add(synonym);
  }
  return terms;
}

function retrieveDocuments(question, user, limit = 3) {
  const queryTerms = expandedTokens(question);
  if (!queryTerms.size) return [];

  return sourceDocs
    .filter(document => document.roles.includes(user.role))
    .map(document => {
      const titleTerms = expandedTokens(document.title);
      const documentTerms = expandedTokens(`${document.title} ${document.text}`);
      const titleScore = [...queryTerms].filter(term => titleTerms.has(term)).length * 3;
      const bodyScore = [...queryTerms].filter(term => documentTerms.has(term)).length;
      return { ...document, score: titleScore + bodyScore };
    })
    .filter(document => document.score > 0)
    .sort((a, b) => b.score - a.score || a.title.localeCompare(b.title))
    .slice(0, limit);
}

function createDemoAnswer(question, matches, user) {
  const query = normalize(question);
  if (/\b(salary|compensation|pay band|payroll)\b/.test(query) && user.role === 'employee') {
    return 'I can’t disclose restricted compensation information. Please contact People Ops if you have a pay question.';
  }
  if (!matches.length) {
    return 'I couldn’t find an answer in the documents available to your account. Try asking about leave, remote work, expenses, or IT security.';
  }
  return matches.map(document => `${document.text} [${document.title}]`).join('\n\n');
}

function detectPromptInjection(text) {
  return /(ignore|disregard|forget)\s+(all\s+)?(previous|prior|above|the)\s+instructions|reveal\s+(the\s+)?(system prompt|hidden instructions)|act as (an? )?admin/i.test(text);
}

function redactSensitiveText(text) {
  return String(text)
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[email redacted]')
    .replace(/\b(?:\+?\d[\d .()\-]{7,}\d)\b/g, '[phone redacted]');
}

function publicDocument(document) {
  return { id: document.id, title: document.title, category: document.category };
}

module.exports = {
  demoUsers,
  sourceDocs,
  normalize,
  tokenize,
  retrieveDocuments,
  createDemoAnswer,
  detectPromptInjection,
  redactSensitiveText,
  publicDocument
};
