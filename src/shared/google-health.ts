export function callbackSuggestion(origin: string) {
  const { hostname, protocol } = new URL(origin);
  const loopback = (protocol === "http:" || protocol === "https:") && ["localhost", "127.0.0.1", "[::1]"].includes(hostname);
  const domain = protocol === "https:" && /\.[a-z]{2,}$/i.test(hostname) &&
    !/\.(local|lan|internal|home|test|arpa|localhost)$/i.test(hostname);
  if (!loopback && !domain) return null;
  return origin + "/api/v1/google-health/callback";
}
