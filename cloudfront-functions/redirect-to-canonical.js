/**
 * CloudFront Function: redirect to canonical URL (viewer request).
 *
 * 301 redirects:
 * 1. www.globalskiatlas.com → globalskiatlas.com (same path and query)
 * 2. /index.html → / (and /foo/index.html → /foo/) so the bare path is canonical
 * 3. Legacy HTML redirector pages → final canonical destinations
 * 4. Old wiki/r/<slug>/ → new transliterated slug (CloudFront KeyValueStore)
 * 5. /wiki/resort.html?page=<slug> → /wiki/r/<canonical>/
 *
 * Attach to your CloudFront distribution's default cache behavior as "Viewer request".
 * Associate KeyValueStore gsa-wiki-slug-redirects (keys: old slug → new slug).
 */
import cf from 'cloudfront';

var kvsHandle = null;
try {
  kvsHandle = cf.kvs();
} catch (e) {
  kvsHandle = null;
}

async function lookupSlugRedirect(slug) {
  if (!kvsHandle || !slug) return null;
  try {
    var next = await kvsHandle.get(slug);
    return next || null;
  } catch (e) {
    return null;
  }
}

async function handler(event) {
  var request = event.request;
  var headers = request.headers;
  var host = (headers.host && headers.host.value) ? headers.host.value : '';
  var uri = request.uri || '/';
  var qs = request.querystring || {};
  var canonicalHost = 'globalskiatlas.com';
  var directRedirects = {
    '/atlas.html': '/wiki/main.html',
    '/roadtripskimap.html': '/TripPlannerMap.html'
  };

  function queryString() {
    var parts = [];
    for (var key in qs) {
      if (Object.prototype.hasOwnProperty.call(qs, key) && qs[key].value !== undefined) {
        if (parts.length) parts.push('&');
        parts.push(encodeURIComponent(key) + '=' + encodeURIComponent(qs[key].value));
      }
    }
    return parts.length ? '?' + parts.join('') : '';
  }

  function redirectTo(pathAndQuery) {
    return {
      statusCode: 301,
      statusDescription: 'Moved Permanently',
      headers: { location: { value: 'https://' + canonicalHost + pathAndQuery } }
    };
  }

  // 0. Old wiki shell → static resort URL. Keep ?edit=1 on the shell.
  if (uri === '/wiki/resort.html' && qs.page && qs.page.value && !qs.edit) {
    var pageSlug = qs.page.value;
    if (/^[a-zA-Z0-9._~-]+$/.test(pageSlug)) {
      var mapped = await lookupSlugRedirect(pageSlug);
      var destSlug = mapped || pageSlug;
      return redirectTo('/wiki/r/' + destSlug + '/');
    }
  }

  // 0b. /wiki/r/<old>/ → /wiki/r/<new>/ when slug was transliterated
  if (uri.indexOf('/wiki/r/') === 0) {
    var rest = uri.slice('/wiki/r/'.length);
    if (rest.slice(-11) === '/index.html') rest = rest.slice(0, -11);
    if (rest.charAt(rest.length - 1) === '/') rest = rest.slice(0, -1);
    if (rest && rest.indexOf('/') === -1 && /^[a-zA-Z0-9._~-]+$/.test(rest)) {
      var newSlug = await lookupSlugRedirect(rest);
      if (newSlug && newSlug !== rest) {
        return redirectTo('/wiki/r/' + newSlug + '/');
      }
    }
  }

  var needRedirect = false;
  var newPath = uri;

  // 1. Strip www → canonical host
  if (host.toLowerCase().indexOf('www.') === 0) {
    needRedirect = true;
  }

  // 2. Legacy HTML redirector pages -> final canonical destinations
  if (Object.prototype.hasOwnProperty.call(directRedirects, uri)) {
    needRedirect = true;
    newPath = directRedirects[uri];
  }

  // 3. /index.html → / (or /foo/index.html → /foo/)
  if (uri === '/index.html' || uri.slice(-11) === '/index.html') {
    needRedirect = true;
    if (uri === '/index.html') {
      newPath = '/';
    } else {
      // Keep the trailing slash so /blog/index.html → /blog/, not /blog
      // (S3 REST origins 403 on extensionless keys like "blog").
      newPath = uri.slice(0, -10) || '/';
    }
  }

  // 4. Extensionless paths → trailing slash so S3 can serve directory index.html.
  // /playable and /blog both 403 without this; default root object only covers /.
  // /auth/config is a real extensionless object (Cognito JSON). Slash-redirecting it
  // rewrites to /auth/config/index.html, which S3 answers with 403.
  var extensionlessFiles = { '/auth/config': true };
  if (uri.indexOf('/api/') === 0) {
    return request;
  }
  var lastSlash = uri.lastIndexOf('/');
  var lastSegment = uri.slice(lastSlash + 1);
  if (uri !== '/' && uri.charAt(uri.length - 1) !== '/' && lastSegment.indexOf('.') === -1 && !extensionlessFiles[uri]) {
    needRedirect = true;
    newPath = uri + '/';
  }

  if (needRedirect) {
    return redirectTo(newPath + queryString());
  }

  // 5. Directory URLs: fetch index.html at the origin without changing the browser path.
  // Needed so /playable/ works on S3 (default root object only applies to /).
  if (uri !== '/' && uri.charAt(uri.length - 1) === '/') {
    request.uri = uri + 'index.html';
  }

  return request;
}
