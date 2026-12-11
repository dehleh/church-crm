function isOriginAllowed(origin, allowedOrigins = [], { allowLocalhost = process.env.NODE_ENV !== 'production' } = {}) {
  try {
    const parsed = new URL(origin);
    if (!['http:', 'https:'].includes(parsed.protocol)) return false;
    const host = parsed.hostname.toLowerCase();
    if (allowLocalhost && (host === 'localhost' || host === '127.0.0.1')) return true;
    return allowedOrigins.some((configuredOrigin) => {
      try { return new URL(configuredOrigin).origin === parsed.origin; }
      catch { return false; }
    });
  } catch {
    return false;
  }
}

module.exports = { isOriginAllowed };
