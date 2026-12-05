export type ObjectRoute = { module: string; objectId: string | null };

/** Existing labelled module links remain compatible; malformed hashes fail closed. */
export function objectHash(module: string, objectId?: string): string {
  const base = "#" + encodeURIComponent(module);
  return objectId ? base + "/" + encodeURIComponent(objectId) : base;
}

function decodeHashPart(encoded: string): string | null {
  try { return decodeURIComponent(encoded); }
  catch { return null; }
}

export function parseObjectHash(hash: string): ObjectRoute {
  const raw = hash.startsWith("#") ? hash.slice(1) : hash;
  const separator = raw.indexOf("/");
  const modulePart = separator < 0 ? raw : raw.slice(0, separator);
  const objectPart = separator < 0 ? "" : raw.slice(separator + 1);
  const routeModule = modulePart ? decodeHashPart(modulePart) : "Visão operacional";
  if (!routeModule) return { module: "Visão operacional", objectId: null };
  return { module: routeModule, objectId: objectPart ? decodeHashPart(objectPart) : null };
}
