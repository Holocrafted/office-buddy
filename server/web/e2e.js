/* e2e.js — E2E-Verschlüsselung fürs Web (window.OfficeBuddyE2E), nur WebCrypto + IndexedDB.
 * Pro User ein ECDH-P-256-Schlüsselpaar: privater Schlüssel bleibt non-extractable in der
 * IndexedDB des Browsers, nur der öffentliche JWK geht an den Server (PUT /api/chat/keys).
 * Pro Freund wird per ECDH ein gemeinsames AES-GCM-Schlüssel abgeleitet; Nachrichten sind
 * Envelopes { v:1, iv, ct } — der Server relayed sie nur (online-only), speichert nichts. */
(function (root) {
  'use strict';

  const DB_NAME = 'office-buddy-e2e';
  const STORE = 'keys';
  const KEY_ID = 'main';

  function idbOpen() {
    return new Promise((resolve, reject) => {
      if (!root.indexedDB) return reject(new Error('IndexedDB nicht verfügbar'));
      const req = root.indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => { req.result.createObjectStore(STORE); };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function idbPut(key, value) {
    const db = await idbOpen();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(value, key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    });
  }

  async function idbGet(key) {
    const db = await idbOpen();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).get(key);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  }

  function b64(buf) {
    const bytes = new Uint8Array(buf);
    let s = '';
    for (const b of bytes) s += String.fromCharCode(b);
    return btoa(s);
  }
  function unb64(s) {
    const bin = atob(s);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes.buffer;
  }

  // Schlüsselpaar erzeugen (oder laden); öffentlichen JWK zurückgeben.
  async function ensureKeys() {
    let pair = await idbGet(KEY_ID).catch(() => null);
    if (pair && pair.privateKey) return pair;
    const kp = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveKey', 'deriveBits']);
    pair = { privateKey: kp.privateKey, publicKey: kp.publicKey };
    await idbPut(KEY_ID, pair);
    return pair;
  }

  async function exportPublicJwk() {
    const pair = await ensureKeys();
    return crypto.subtle.exportKey('jwk', pair.publicKey);
  }

  async function publishKey(apiPut) {
    const jwk = await exportPublicJwk();
    await apiPut(jwk);
    return jwk;
  }

  const sharedCache = new Map(); // userId -> CryptoKey (AES-GCM)

  async function deriveShared(userId, theirJwk) {
    if (sharedCache.has(userId)) return sharedCache.get(userId);
    const pair = await ensureKeys();
    const theirPub = await crypto.subtle.importKey('jwk', theirJwk, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
    const shared = await crypto.subtle.deriveKey(
      { name: 'ECDH', public: theirPub },
      pair.privateKey,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
    sharedCache.set(userId, shared);
    return shared;
  }

  async function encryptFor(userId, theirJwk, text) {
    const key = await deriveShared(userId, theirJwk);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(text));
    return { v: 1, iv: b64(iv), ct: b64(ct) };
  }

  async function decryptFrom(userId, myJwkProvider, env) {
    // myJwkProvider: async (userId) => theirJwk des Absenders — wird vom Aufrufer aus /api/chat/keys geholt
    const theirJwk = await myJwkProvider(userId);
    const key = await deriveShared(userId, theirJwk);
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: new Uint8Array(unb64(env.iv)) }, key, unb64(env.ct));
    return new TextDecoder().decode(pt);
  }

  root.OfficeBuddyE2E = { ensureKeys, exportPublicJwk, publishKey, encryptFor, decryptFrom, b64, unb64 };
})(typeof self !== 'undefined' ? self : window);
