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
  const ACK_MS = 1500; // the other script must answer "received" by then, or we step aside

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
  addEventListener('message', (event) => {
    const message = event.data;
    if (event.source !== window || message?.keyvault !== 'passkey-reply') return;
    waiting.get(message.id)?.(message);
  });

  function ask(op, data, signal) {
    return new Promise((resolve, reject) => {
      const id = ++counter;
      const finish = (fn, value) => {
        clearTimeout(timer);
        waiting.delete(id);
        signal?.removeEventListener('abort', onAbort);
        fn(value);
      };
      const onAbort = () => {
        postMessage({ keyvault: 'passkey', id, op: 'cancel' }, location.origin);
        finish(reject, signal.reason ?? new DOMException('The operation was aborted.', 'AbortError'));
      };
      const timer = setTimeout(() => finish(resolve, { native: true }), ACK_MS);
      waiting.set(id, (message) => {
        if (message.ack) return clearTimeout(timer);
        finish(resolve, message.reply);
      });
      if (signal?.aborted) return onAbort();
      signal?.addEventListener('abort', onAbort);
      postMessage({ keyvault: 'passkey', id, op, data }, location.origin);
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
        if (!pk || !pk.rp || !pk.user || options.signal?.aborted || !mine(options)) return nativeCreate.call(this, options);
        if (!(pk.pubKeyCredParams || []).some((p) => p.alg === -7)) return nativeCreate.call(this, options);
        if (pk.authenticatorSelection?.authenticatorAttachment === 'cross-platform') return nativeCreate.call(this, options);
        const reply = await ask('create', {
          rpId: pk.rp.id || location.hostname,
          rpName: pk.rp.name || '',
          challenge: toB64(pk.challenge),
          user: { id: toB64(pk.user.id), name: pk.user.name || '', displayName: pk.user.displayName || '' },
          exclude: (pk.excludeCredentials || []).map((c) => toB64(c.id)),
        }, options.signal);
        if (reply?.native || !reply) return nativeCreate.call(this, options);
        if (reply.error) throw failure(reply.error);
        return credential('create', reply.result, pk.extensions?.credProps ? { credProps: { rk: true } } : {});
      } catch (error) {
        if (error instanceof DOMException) throw error;
        return nativeCreate.call(this, options);
      }
    },

    async get(options) {
      const pk = options?.publicKey;
      try {
        if (!pk || options.signal?.aborted || !mine(options)) return nativeGet.call(this, options);
        const reply = await ask('get', {
          rpId: pk.rpId || location.hostname,
          challenge: toB64(pk.challenge),
          allow: (pk.allowCredentials || []).map((c) => toB64(c.id)),
        }, options.signal);
        if (reply?.native || !reply) return nativeGet.call(this, options);
        if (reply.error) throw failure(reply.error);
        return credential('get', reply.result, {});
      } catch (error) {
        if (error instanceof DOMException) throw error;
        return nativeGet.call(this, options);
      }
    },
  };

  Object.defineProperty(container, 'create', { value: wrapped.create, writable: true, configurable: true });
  Object.defineProperty(container, 'get', { value: wrapped.get, writable: true, configurable: true });
  PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable = () => Promise.resolve(true);
})();
