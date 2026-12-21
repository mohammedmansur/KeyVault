// Runs inside the web page itself, so it can answer the page's passkey requests.
// It holds no keys and no vault data: it hands each request to KeyVault's other
// script (which asks the person first) and turns the answer into what the page expects.
// Whenever KeyVault cannot or should not answer, the browser's own passkey flow runs.

(() => {
  if (!window.PublicKeyCredential || !navigator.credentials || window.__keyvaultPasskeys) return;
  window.__keyvaultPasskeys = true;

  const container = CredentialsContainer.prototype;
  const nativeCreate = container.create;
  const nativeGet = container.get;
  let asked = '';
  const why = (reason) => console.debug('KeyVault passkeys [build 5]: using the browser\'s own passkey flow because', reason, '| page:', location.hostname, '| site passkey address:', asked || 'n/a');
  const ACK_MS = 1500; // the other script must answer "received" by then, or we step aside
  const READY_MS = 8000; // some sites ask the moment the page loads, before KeyVault's other script has started

  const toB64 = (buffer) => {
    if (!(buffer instanceof ArrayBuffer) && !ArrayBuffer.isView(buffer)) throw new TypeError('Expected binary data.');
    const bytes = buffer instanceof ArrayBuffer ? new Uint8Array(buffer) : new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
    let text = '';
    for (const byte of bytes) text += String.fromCharCode(byte);
    return btoa(text).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
  };
  const fromB64 = (text) => {
    const padded = text.replaceAll('-', '+').replaceAll('_', '/').padEnd(Math.ceil(text.length / 4) * 4, '=');
    return Uint8Array.from(atob(padded), (c) => c.charCodeAt(0)).buffer;
  };

  // ---------- talking to KeyVault's other script ----------

  let counter = 0;
  const waiting = new Map();
  let ready = false;
  const whenReady = [];
  addEventListener('message', (event) => {
    const message = event.data;
    if (event.source !== window) return;
    if (message?.keyvault === 'passkey-ready') {
      ready = true;
      for (const go of whenReady.splice(0)) go();
    } else if (message?.keyvault === 'passkey-reply') waiting.get(message.id)?.(message);
  });

  function ask(op, data, signal) {
    return new Promise((resolve, reject) => {
      const id = ++counter;
      let timer;
      const finish = (fn, value) => {
        clearTimeout(timer);
        const at = whenReady.indexOf(send);
        if (at >= 0) whenReady.splice(at, 1);
        waiting.delete(id);
        signal?.removeEventListener('abort', onAbort);
        fn(value);
      };
      const onAbort = () => {
        postMessage({ keyvault: 'passkey', id, op: 'cancel' }, location.origin);
        finish(reject, signal.reason ?? new DOMException('The operation was aborted.', 'AbortError'));
      };
      const send = () => {
        clearTimeout(timer);
        timer = setTimeout(() => finish(resolve, { native: true, why: 'KeyVault did not answer within 1.5 s (reload the extension, then this page)' }), ACK_MS);
        postMessage({ keyvault: 'passkey', id, op, data }, location.origin);
      };
      waiting.set(id, (message) => {
        if (message.ack) return clearTimeout(timer);
        finish(resolve, message.reply);
      });
      if (signal?.aborted) return onAbort();
      signal?.addEventListener('abort', onAbort);
      if (ready) return send();
      whenReady.push(send);
      timer = setTimeout(() => finish(resolve, { native: true, why: 'KeyVault had not finished loading on this page after 8 s' }), READY_MS);
    });
  }

  // ---------- what the page gets back ----------

  const own = (target, values) => {
    for (const [name, value] of Object.entries(values)) Object.defineProperty(target, name, { value, enumerable: true });
    return target;
  };

  function credential(kind, result, extensions) {
    const response = Object.create((kind === 'create' ? AuthenticatorAttestationResponse : AuthenticatorAssertionResponse).prototype);
    const json = { clientDataJSON: result.clientDataJSON };
    if (kind === 'create') {
      own(response, {
        clientDataJSON: fromB64(result.clientDataJSON),
        attestationObject: fromB64(result.attestationObject),
        getTransports: () => ['internal'],
        getAuthenticatorData: () => fromB64(result.authenticatorData),
        getPublicKey: () => fromB64(result.publicKey),
        getPublicKeyAlgorithm: () => result.publicKeyAlgorithm,
      });
      Object.assign(json, { attestationObject: result.attestationObject, transports: ['internal'],
        authenticatorData: result.authenticatorData, publicKey: result.publicKey, publicKeyAlgorithm: result.publicKeyAlgorithm });
    } else {
      own(response, {
        clientDataJSON: fromB64(result.clientDataJSON),
        authenticatorData: fromB64(result.authenticatorData),
        signature: fromB64(result.signature),
        userHandle: fromB64(result.userHandle),
      });
      Object.assign(json, { authenticatorData: result.authenticatorData, signature: result.signature, userHandle: result.userHandle });
    }
    return own(Object.create(PublicKeyCredential.prototype), {
      id: result.id,
      rawId: fromB64(result.rawId),
      type: 'public-key',
      authenticatorAttachment: 'platform',
      response,
      getClientExtensionResults: () => ({ ...extensions }),
      toJSON: () => ({ id: result.id, rawId: result.rawId, type: 'public-key', authenticatorAttachment: 'platform',
        response: json, clientExtensionResults: { ...extensions } }),
    });
  }

  const failure = (name) => new DOMException(
    name === 'InvalidStateError' ? 'A passkey for this account already exists.' : 'The operation was cancelled.', name);

  // ---------- the two calls ----------

  // Things KeyVault does not answer: the browser's own passkey list in a username box,
  // silent requests, and features that need a real authenticator.
  const mine = (options) => {
    const mediation = options.mediation;
    const extensions = options.publicKey?.extensions || {};
    return (!mediation || mediation === 'optional' || mediation === 'required') && !('prf' in extensions) && !('largeBlob' in extensions);
  };

  const wrapped = {
    async create(options) {
      const pk = options?.publicKey;
      try {
        if (!pk || !pk.rp || !pk.user || options.signal?.aborted || !mine(options)) { why('the request is one KeyVault does not answer (mediation, prf/largeBlob, or missing rp/user)'); return nativeCreate.call(this, options); }
        if (!(pk.pubKeyCredParams || []).some((p) => p.alg === -7)) { why('the site does not accept ES256'); return nativeCreate.call(this, options); }
        if (pk.authenticatorSelection?.authenticatorAttachment === 'cross-platform') { why('the site asked for a security key'); return nativeCreate.call(this, options); }
        asked = pk.rp.id || location.hostname;
        const reply = await ask('create', {
          rpId: pk.rp.id || location.hostname,
          rpName: pk.rp.name || '',
          challenge: toB64(pk.challenge),
          user: { id: toB64(pk.user.id), name: pk.user.name || '', displayName: pk.user.displayName || '' },
          exclude: (pk.excludeCredentials || []).map((c) => toB64(c.id)),
        }, options.signal);
        if (reply?.native || !reply) { why(reply ? 'KeyVault said to (' + (reply.why || 'no reason given') + ')' : 'KeyVault did not answer within 1.5 s (is the extension reloaded, and is the page reloaded?)'); return nativeCreate.call(this, options); }
        if (reply.error) throw failure(reply.error);
        return credential('create', reply.result, pk.extensions?.credProps ? { credProps: { rk: true } } : {});
      } catch (error) {
        if (error instanceof DOMException) throw error;
        why('an unexpected error: ' + error); return nativeCreate.call(this, options);
      }
    },

    async get(options) {
      const pk = options?.publicKey;
      try {
        if (!pk || options.signal?.aborted || !mine(options)) { why('the request is one KeyVault does not answer (mediation or prf/largeBlob)'); return nativeGet.call(this, options); }
        asked = pk.rpId || location.hostname;
        const reply = await ask('get', {
          rpId: pk.rpId || location.hostname,
          challenge: toB64(pk.challenge),
          allow: (pk.allowCredentials || []).map((c) => toB64(c.id)),
        }, options.signal);
        if (reply?.native || !reply) { why(reply ? 'KeyVault said to (' + (reply.why || 'no reason given') + ')' : 'KeyVault did not answer within 1.5 s (is the extension reloaded, and is the page reloaded?)'); return nativeGet.call(this, options); }
        if (reply.error) throw failure(reply.error);
        return credential('get', reply.result, {});
      } catch (error) {
        if (error instanceof DOMException) throw error;
        why('an unexpected error: ' + error); return nativeGet.call(this, options);
      }
    },
  };

  Object.defineProperty(container, 'create', { value: wrapped.create, writable: true, configurable: true });
  Object.defineProperty(container, 'get', { value: wrapped.get, writable: true, configurable: true });
  PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable = () => Promise.resolve(true);
})();
