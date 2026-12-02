const encoder = new TextEncoder();
let database;

function openDatabase() {
  if (!database)
    database = new Promise((resolve, reject) => {
      const request = indexedDB.open("ueplv-contabilidad-v1", 1);
      request.onupgradeneeded = () =>
        request.result.createObjectStore("cuentas");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  return database;
}

async function record(id, value) {
  const db = await openDatabase();
  const writing = value !== undefined;
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(
      "cuentas",
      writing ? "readwrite" : "readonly",
    );
    const store = transaction.objectStore("cuentas");
    const request = writing ? store.put(value, id) : store.get(id);
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = () =>
      reject(
        transaction.error ||
          new Error("No se pudo guardar en este dispositivo."),
      );
    transaction.onerror = () => reject(transaction.error);
  });
}

export async function unlock(identifier, password, session, enroll) {
  if (!navigator.locks || !globalThis.indexedDB) {
    if (enroll)
      throw new Error("Este navegador requiere conexión para trabajar.");
    return null;
  }
  const hash = await crypto.subtle.digest(
    "SHA-256",
    encoder.encode("contabilidad:" + identifier),
  );
  const id = Array.from(new Uint8Array(hash), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
  const lock = (action) =>
    navigator.locks.request("contabilidad-" + id, action);
  return lock(async () => {
    const saved = await record(id);
    if (!saved && !(session && enroll)) return null;
    const salt = saved?.salt || crypto.getRandomValues(new Uint8Array(16));
    const material = await crypto.subtle.importKey(
      "raw",
      encoder.encode(password),
      "PBKDF2",
      false,
      ["deriveKey"],
    );
    const key = await crypto.subtle.deriveKey(
      { name: "PBKDF2", hash: "SHA-256", salt, iterations: 600000 },
      material,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"],
    );
    async function read() {
      const data = await record(id);
      try {
        const bytes = await crypto.subtle.decrypt(
          { name: "AES-GCM", iv: data.iv, additionalData: hash },
          key,
          data.cipher,
        );
        return JSON.parse(new TextDecoder().decode(bytes));
      } catch {
        throw new Error("No se pudo desbloquear la copia de este dispositivo.");
      }
    }
    async function write(value) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const cipher = await crypto.subtle.encrypt(
        { name: "AES-GCM", iv, additionalData: hash },
        key,
        encoder.encode(JSON.stringify(value)),
      );
      await record(id, { salt, iv, cipher });
    }
    const data = saved ? await read() : { session: null, companies: {} };
    if (session) {
      data.session = session;
      data.verifiedAt = Date.now();
      await write(data);
    } else if (Date.now() - data.verifiedAt > 7 * 86400000) {
      throw new Error(
        "Conéctese para verificar el acceso y sincronizar su trabajo.",
      );
    }
    async function erase() {
      const db = await openDatabase();
      await new Promise((resolve, reject) => {
        const txn = db.transaction("cuentas", "readwrite");
        txn.objectStore("cuentas").delete(id);
        txn.oncomplete = resolve;
        txn.onabort = () => reject(txn.error);
      });
    }
    return { read, write, lock, erase, session: data.session };
  });
}
