export function createRouter() {
  const routes = [];

  function register(method, pattern, handler) {
    const segments = pattern.split('/').filter(Boolean);
    routes.push({ method: method.toUpperCase(), pattern, segments, handler });
  }

  function match(method, pathname) {
    const upper = method.toUpperCase();
    const parts = pathname.split('/').filter(Boolean);

    for (const route of routes) {
      if (route.method !== upper) continue;
      if (route.segments.length !== parts.length) continue;

      const params = {};
      let ok = true;
      for (let i = 0; i < route.segments.length; i += 1) {
        const expected = route.segments[i];
        const actual = parts[i];
        if (expected.startsWith(':')) {
          params[expected.slice(1)] = decodeURIComponent(actual);
        } else if (expected !== actual) {
          ok = false;
          break;
        }
      }
      if (ok) {
        return { handler: route.handler, params };
      }
    }
    return null;
  }

  return {
    get: (pattern, handler) => register('GET', pattern, handler),
    post: (pattern, handler) => register('POST', pattern, handler),
    match,
  };
}
