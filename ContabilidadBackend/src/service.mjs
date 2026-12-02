import { createCompany, applyCommand } from './generated/engine.mjs';
import { RequestError } from './errors.mjs';
import { fiscalOperation, checkSriServices } from './sri.mjs';
export { RequestError };

const tables = {
  accounts: 'AccountingAccess', sessions: 'AccountingSessions', attempts: 'AccountingAttempts',
  companies: 'AccountingCompanies', events: 'AccountingEvents',
};
const ascending = fieldName => [{ fieldName, order: 'ASC' }];
const descending = fieldName => [{ fieldName, order: 'DESC' }];
const encoder = new TextEncoder();
const hex = bytes => Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('');
const unhex = value => Uint8Array.from(value.match(/../g), byte => parseInt(byte, 16));
const digest = async text => hex(await crypto.subtle.digest('SHA-256', encoder.encode(text)));
const newToken = () => hex(crypto.getRandomValues(new Uint8Array(32)));
const minutes = 60_000;
const maxAttempts = 8;

const invalid = message => { throw new RequestError(400, message); };
const denied = () => { throw new RequestError(401, 'Credenciales incorrectas o sesión vencida.'); };
const forbidden = () => { throw new RequestError(403, 'No tiene permiso para esta operación.'); };
const conflict = () => { throw new RequestError(409, 'Los libros cambiaron. Actualice la empresa antes de guardar.'); };

async function verifyPassword(password, account) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
  const salt = unhex(account?.salt || '000000000000000000000000000000000000000000000000');
  const actual = new Uint8Array(await crypto.subtle.deriveBits({name:'PBKDF2', hash:'SHA-256', salt, iterations:100000}, key, 256));
  const expected = unhex(account?.verifier || '00'.repeat(32));
  let diff = actual.length ^ expected.length;
  for (let i = 0; i < actual.length; i++) diff |= actual[i] ^ expected[i];
  return diff === 0 && Boolean(account);
}

async function reserveAttempt(db, key, time) {
  const interval = Math.floor(time / (15 * minutes));
  const prefix = key.slice(0, 16) + '-' + interval.toString(36);
  for (let i = 0; i < maxAttempts; i++) {
    const id = prefix + '-' + i;
    if (await db.get(tables.attempts, id)) continue;
    try {
      await db.insert(tables.attempts, {_id:id, expires:(interval + 1) * 15 * minutes});
      if (i === 0) await cleanExpired(db, tables.attempts, time);
      return id;
    } catch (error) {
      if (!await db.get(tables.attempts, id)) throw error;
    }
  }
  throw new RequestError(429, 'Demasiados intentos. Intente en 15 minutos.');
}

async function cleanExpired(db, table, time) {
  const rows = await db.list(table, {expires:{$lt:time}}, ascending('expires'), 10);
  await Promise.allSettled(rows.map(row => db.remove(table, row._id)));
}

async function getAccount(db, token, time) {
  if (!/^[0-9a-f]{64}$/.test(token || '')) denied();
  const sessionId = (await digest(token)).slice(0, 32);
  const session = await db.get(tables.sessions, sessionId);
  if (!session || session.expires <= time) denied();
  const account = await db.get(tables.accounts, session.accountId);
  if (!account || !['teacher','student'].includes(account.role)) denied();
  return {account, sessionId};
}

async function companyList(db, account) {
  let rows = [];
  if (account.role === 'teacher') {
    for (let offset = 0; ; offset += 100) {
      const page = await db.list(tables.companies, {}, ascending('_id'), 100, offset);
      rows.push(...page.filter(row => row._id === account.companyId));
      if (page.length < 100) break;
    }
    for (let offset = 0; ; offset += 100) {
      const students = await db.list(tables.accounts, {role:'student'}, ascending('_id'), 100, offset);
      for (const id of new Set(students.map(student => student.companyId))) {
        if (rows.some(row => row._id === id)) continue;
        const row = await db.get(tables.companies, id);
        if (row) rows.push(row);
      }
      if (students.length < 100) break;
    }
  } else {
    const company = await db.get(tables.companies, account.companyId);
    if (company) rows = [company];
  }
  return Promise.all(rows.map(async row => {
    const [last] = await db.list(tables.events, {companyId:row._id}, descending('revision'), 1);
    return {id:row._id, name:last?.companyName || row.title, canEdit:row._id === account.companyId};
  }));
}

async function context(db, account) {
  return {user:{name:account.title, role:account.role}, companies:await companyList(db, account)};
}

async function login(db, body, time) {
  const {role, password} = body;
  const student = role === 'student';
  if (typeof body.identifier !== 'string' || !/^\d{10}(?:\d{3})?$/.test(body.identifier)
    || (role !== undefined && !['student','teacher'].includes(role))
    || (student ? body.identifier.length !== 10 : typeof password !== 'string' || !password || password.length > 256)) denied();
  const id = (await digest('lv-account:' + body.identifier)).slice(0, 32);
  const account = await db.get(tables.accounts, id);
  const attemptId = await reserveAttempt(db, account ? id : 'unknown', time);
  if (student ? account?.role !== 'student' :
      !await verifyPassword(password, account) || !(role ? account.role === role : ['student','teacher'].includes(account.role))) denied();
  const token = newToken();
  await db.insert(tables.sessions, {_id:(await digest(token)).slice(0, 32), accountId:id, expires:time + 480 * minutes});
  await Promise.allSettled([db.remove(tables.attempts, attemptId), cleanExpired(db, tables.sessions, time), cleanExpired(db, tables.attempts, time)]);
  return {token, ...await context(db, account)};
}

function equalCommand(a, b) {
  function canonical(x) {
    if (Array.isArray(x)) return '[' + x.map(canonical).join(',') + ']';
    if (x !== null && typeof x === 'object') return '{' + Object.keys(x).sort().map(k => JSON.stringify(k) + ':' + canonical(x[k])).join(',') + '}';
    return JSON.stringify(x);
  }
  return canonical(a) === canonical(b);
}

async function loadCompany(db, record) {
  const companyId = record._id;
  const [last] = await db.list(tables.events, {companyId}, descending('revision'), 1);
  const revision = last?.revision || 0;
  // Pin the upper bound so concurrent inserts cannot change a read already in progress.
  const [checkpoint] = revision ? await db.list(tables.events,
    {companyId, checkpoint:true, revision:{$lte:revision}}, descending('revision'), 1) : [];
  let company = checkpoint?.snapshot || createCompany(record.profile);
  let cursor = checkpoint?.revision || 0;
  while (cursor < revision) {
    const page = await db.list(tables.events, {companyId, revision:{$gt:cursor,$lte:revision}}, ascending('revision'), 100);
    if (!page.length) throw new Error('Missing ledger events');
    for (const event of page) {
      if (event.revision !== cursor + 1) throw new Error('Nonconsecutive ledger');
      company = applyCommand(company, event.command);
      cursor = event.revision;
    }
  }
  return {company, revision};
}

async function save(db, record, author, body, time) {
  const {command, revision} = body;
  if (!Number.isSafeInteger(revision) || revision < 0 || !command || typeof command !== 'object' ||
    typeof command.id !== 'string' || !/^[A-Za-z0-9_.:-]{1,100}$/.test(command.id) ||
    typeof command.type !== 'string' || !command.data || Array.isArray(command.data) || typeof command.data !== 'object') invalid('Operación inválida.');
  const loaded = await loadCompany(db, record);
  // Check for a committed retry after loading the pinned revision, including
  // a competing request that finished while this request reconstructed the books.
  const previous = await db.list(tables.events, {companyId:record._id, commandId:command.id}, ascending('revision'), 1);
  if (previous.length) {
    if (!equalCommand(previous[0].command, command)) conflict();
    return loaded.revision >= previous[0].revision ? loaded : loadCompany(db, record);
  }
  if (loaded.revision !== revision) conflict();
  let company;
  try { company = applyCommand(loaded.company, command); }
  catch (error) { invalid(error.message); }
  const next = revision + 1;
  const id = (await digest(record._id + ':' + next)).slice(0, 32);
  const row = {_id:id, companyId:record._id, companyName:company.profile.name, revision:next,
    commandId:command.id, command, author, postedAt:new Date(time).toISOString(), title:command.type};
  if (next % 32 === 0 && encoder.encode(JSON.stringify(company)).length <= 210000) {
    row.checkpoint = true;
    row.snapshot = company;
  }
  try { await db.insert(tables.events, row); }
  catch (error) {
    // A deterministic primary key makes two writers on the same revision mutually exclusive.
    const winner = await db.get(tables.events, id);
    if (!winner) throw error;
    if (!equalCommand(winner.command, command)) conflict();
    return loadCompany(db, record);
  }
  return {company, revision:next};
}

export async function dispatch(db, body, token, time = Date.now()) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) invalid('Solicitud inválida.');
  if (body.action === 'login') return login(db, body, time);
  const {account, sessionId} = await getAccount(db, token, time);
  if (body.action === 'logout') { await db.remove(tables.sessions, sessionId); return {ok:true}; }
  if (body.action === 'restore') return context(db, account);
  if (body.action === 'sriConnectivity') {
    if (account.role !== 'teacher') forbidden();
    return checkSriServices();
  }
  const fiscal = ['sriReceipt','sriSubmit','sriStatus'].includes(body.action);
  if (!fiscal && !['load','save','ledgerEvents'].includes(body.action)) invalid('Operación desconocida.');
  if (typeof body.companyId !== 'string' || body.companyId.length > 64 || !body.companyId) invalid('Empresa inválida.');
  if (account.role === 'student' && account.companyId !== body.companyId) forbidden();
  if (['save','sriSubmit','sriStatus'].includes(body.action) && account.companyId !== body.companyId) forbidden();
  if (account.companyId !== body.companyId &&
      !(await db.list(tables.accounts, {role:'student',companyId:body.companyId}, ascending('_id'), 1)).length) forbidden();
  const record = await db.get(tables.companies, body.companyId);
  if (!record) throw new RequestError(404, 'Empresa no encontrada.');
  if (body.action === 'ledgerEvents') {
    const after=body.after??0;
    const [last]=await db.list(tables.events,{companyId:record._id},descending('revision'),1);
    const revision=body.through??(last?.revision||0);
    if(!Number.isSafeInteger(after)||!Number.isSafeInteger(revision)||after<0||revision<after||revision>(last?.revision||0))invalid('Intervalo del historial inválido.');
    const rows=await db.list(tables.events,{companyId:record._id,revision:{$gt:after,$lte:revision}},ascending('revision'),16);
    return {profile:record.profile,revision,events:rows.map(({revision,postedAt,command})=>({revision,postedAt,command}))};
  }
  if (fiscal) {
    const {company} = await loadCompany(db, record);
    return fiscalOperation(db, company, record._id, body, time);
  }
  return body.action === 'load' ? loadCompany(db, record) : save(db, record, account._id, body, time);
}
