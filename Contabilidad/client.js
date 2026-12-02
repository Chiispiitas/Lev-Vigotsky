import { applyCommand } from "./engine.js";
import { unlock } from "./offline.js";
import { endpoint } from "./endpoint.js";

let vault = null;
let session = null;
let reconnectLogin = null;
const sessionKey = "lev-contabilidad-session-v1";
let token = sessionStorage.getItem(sessionKey);
const networkError = (e) =>
  e.name === "TypeError" ||
  e.name === "TimeoutError" ||
  e.name === "AbortError";

async function request(action, fields = {}) {
  if (!navigator.onLine) throw new TypeError("Sin conexión.");
  const headers = { "Content-Type": "application/json" };
  const auth = token && action !== "login" ? { token } : {};
  const response = await fetch(endpoint, {
    method: "POST",
    headers,
    cache: "no-store",
    credentials: "omit",
    referrerPolicy: "no-referrer",
    signal: AbortSignal.timeout(30000),
    body: JSON.stringify({ action, ...auth, ...fields }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(body.error || "No se pudo completar la solicitud.");
    error.status = response.status;
    throw error;
  }
  return body;
}

export async function login(identifier, password, enableOffline = false, role) {
  identifier = identifier.trim();
  reconnectLogin = null;
  let current;
  try {
    const {
      token: access,
      user,
      companies,
    } = await request("login", { identifier, password, role });
    if (!access || !user || !Array.isArray(companies))
      throw new Error("Respuesta de acceso incompleta.");
    token = access;
    current = { user, companies };
  } catch (error) {
    if (!networkError(error)) throw error;
    token = null;
  }
  vault = role === "student" ? null : await unlock(identifier, password, current, enableOffline);
  if (role && vault?.session.user.role !== role && !current) vault = null;
  if (!current && !vault)
    throw new Error(
      "Conéctese para iniciar sesión por primera vez en este dispositivo.",
    );
  session = current || vault.session;
  if (!current) {
    reconnectLogin = async () => {
      const restored = await request("login", { identifier, password, role });
      token = restored.token;
      session = { user: restored.user, companies: restored.companies };
      reconnectLogin = null;
    };
  }
  sessionStorage.removeItem(sessionKey);
  if (token && !vault) sessionStorage.setItem(sessionKey, token);
  return session;
}

export async function restore() {
  if (session || !token) return session;
  try {
    session = await request("restore");
  } catch (error) {
    if (error.status !== 401 && !networkError(error)) throw error;
    token = null;
    sessionStorage.removeItem(sessionKey);
  }
  return session;
}

function checkCompany(id, write = false) {
  if (!session?.companies.some((c) => c.id === id))
    throw new Error("Empresa sin acceso.");
  if (
    write &&
    session.user.role !== "student" &&
    !session.companies.find((c) => c.id === id)?.canEdit
  )
    throw new Error("Acceso de consulta.");
}

function snapshot(cached, offline) {
  let company = cached.base.company;
  for (const command of cached.queue) company = applyCommand(company, command);
  return {
    company,
    revision: cached.base.revision + cached.queue.length,
    pending: cached.queue.length - (cached.sent || 0),
    offline,
    conflict: !!cached.conflict,
  };
}

async function flush(id, cached, data) {
  // Keep the complete local branch until every operation has reached the server.
  // A concurrent change can invalidate a later operation after earlier ones were acknowledged.
  let cursor = cached.sent || 0;
  let serverRevision = cached.serverRevision ?? cached.base.revision;
  while (cursor < cached.queue.length) {
    try {
      const result = await request("save", {
        companyId: id,
        revision: serverRevision,
        command: cached.queue[cursor],
      });
      cursor++;
      serverRevision = result.revision;
      if (cursor === cached.queue.length) {
        cached.base = result;
        cached.queue = [];
        delete cached.sent;
        delete cached.serverRevision;
      } else {
        cached.sent = cursor;
        cached.serverRevision = serverRevision;
      }
      cached.conflict = null;
      await vault.write(data);
    } catch (error) {
      if (networkError(error)) return false;
      if ([400, 409, 413, 422].includes(error.status)) {
        cached.conflict = error.message;
        await vault.write(data);
        return true;
      }
      throw error;
    }
  }
  return true;
}

async function loadLocked(id) {
  const data = await vault.read();
  let cached = data.companies[id];
  let online = !!token && navigator.onLine;
  if (online && cached?.queue.length && !cached.conflict)
    online = await flush(id, cached, data);
  if (online && !cached?.queue.length) {
    try {
      const base = await request("load", { companyId: id });
      cached = data.companies[id] = { base, queue: [] };
      await vault.write(data);
    } catch (error) {
      if (!networkError(error)) throw error;
      online = false;
    }
  }
  if (!cached)
    throw new Error(
      "Abra esta empresa con conexión para guardarla en el dispositivo.",
    );
  return snapshot(cached, !online);
}

export async function loadCompany(id) {
  checkCompany(id);
  if (!vault) return request("load", { companyId: id });
  return vault.lock(() => loadLocked(id));
}

export async function saveCompany(id, revision, input) {
  checkCompany(id, true);
  const command = { ...input, id: input.id || crypto.randomUUID() };
  if (!vault) return request("save", { companyId: id, revision, command });
  return vault.lock(async () => {
    const data = await vault.read();
    const cached = data.companies[id];
    const current = snapshot(cached, false);
    if (current.conflict)
      throw new Error("Revise los cambios pendientes antes de continuar.");
    if (revision !== current.revision)
      throw new Error("La empresa cambió en otra pestaña. Vuelva a abrirla.");
    applyCommand(current.company, command);
    cached.queue.push(command);
    await vault.write(data);
    const online =
      !!token && navigator.onLine && (await flush(id, cached, data));
    return snapshot(cached, !online);
  });
}

export async function exportPending(id) {
  checkCompany(id);
  if (!vault) return [];
  return vault.lock(
    async () => (await vault.read()).companies[id]?.queue || [],
  );
}

// Called only after the operator explicitly chooses to discard an incompatible offline branch.
export async function discardPending(id) {
  checkCompany(id, true);
  if (!vault) return loadCompany(id);
  return vault.lock(async () => {
    const data = await vault.read();
    const base = await request("load", { companyId: id });
    data.companies[id] = { base, queue: [] };
    await vault.write(data);
    return snapshot(data.companies[id], false);
  });
}

export async function retryPending(id) {
  checkCompany(id, true);
  if (!vault) return loadCompany(id);
  return vault.lock(async () => {
    const data = await vault.read();
    const cached = data.companies[id];
    const latest = await request("load", { companyId: id });
    // Validate the whole batch against the fresh ledger before replacing its local base.
    const outstanding = cached.queue.filter(
      (command) => !latest.company.processed.includes(command.id),
    );
    outstanding.reduce(
      (state, command) => applyCommand(state, command),
      latest.company,
    );
    cached.queue = outstanding;
    delete cached.sent;
    delete cached.serverRevision;
    cached.base = latest;
    cached.conflict = null;
    await vault.write(data);
    const online = await flush(id, cached, data);
    return snapshot(cached, !online);
  });
}

window.addEventListener("online", async () => {
  if (!session || !vault) return;
  if (reconnectLogin) {
    try {
      await reconnectLogin();
    } catch (error) {
      for (const { id } of session.companies)
        window.dispatchEvent(
          new CustomEvent("contabilidad-sync", {
            detail: {
              companyId: id,
              message: "Vuelva a iniciar sesión con conexión para sincronizar.",
            },
          }),
        );
      return;
    }
  }
  for (const { id } of session.companies) {
    try {
      const { pending, conflict } = await loadCompany(id);
      window.dispatchEvent(
        new CustomEvent("contabilidad-sync", {
          detail: { companyId: id, pending, conflict },
        }),
      );
    } catch (error) {
      window.dispatchEvent(
        new CustomEvent("contabilidad-sync", {
          detail: { companyId: id, message: error.message },
        }),
      );
    }
  }
});

export function offlineEnabled() {
  return Boolean(vault);
}

export async function forgetDevice() {
  if (!vault) return;
  if (!navigator.onLine || !token)
    throw new Error(
      "Inicie sesión con conexión para retirar el acceso de este dispositivo.",
    );
  await request("restore");
  await vault.lock(async () => {
    const data = await vault.read();
    if (Object.values(data.companies).some((entry) => entry.queue.length))
      throw new Error(
        "Sincronice o resuelva las operaciones pendientes antes de retirar el acceso.",
      );
    await vault.erase();
  });
  vault = null;
  sessionStorage.setItem(sessionKey, token);
}

export async function logout() {
  if (token && navigator.onLine) {
    try {
      await request("logout");
    } catch (e) {
      if (!networkError(e) && e.status !== 401) throw e;
    }
  }
  sessionStorage.removeItem(sessionKey);
  session = vault = token = reconnectLogin = null;
}
export async function fiscalRequest(
  action,
  companyId,
  documentId,
  environment,
  extra = {},
) {
  if (!["sriReceipt", "sriStatus", "sriSubmit"].includes(action))
    throw new Error("Operación fiscal inválida.");
  checkCompany(companyId, action !== "sriReceipt");
  if (!token || !navigator.onLine)
    throw new Error(
      "Se requiere una sesión en línea para comunicarse con el servicio fiscal.",
    );
  return request(action, { ...extra, companyId, documentId, environment });
}

export async function ledgerArchive(companyId) {
  checkCompany(companyId);
  let revision,profile;
  const events=[];
  do {
    const page=await request('ledgerEvents',{companyId,after:events.length,through:revision});
    revision=page.revision;profile=page.profile;
    for(const event of page.events){
      if(event.revision!==events.length+1)throw new Error('El historial está incompleto.');
      events.push(event);
    }
    if(!page.events.length && events.length<revision)throw new Error('El historial está incompleto.');
  } while(events.length<revision);
  return {format:'VERONICA-libros-v1',companyId,profile,revision,events};
}
