import { afterEach, expect, it, vi } from "vitest";
import { callbackSuggestion, googleRequest } from "../google-health";

afterEach(() => { vi.unstubAllGlobals(); });

it("prompts for the Forge bearer only when required and keeps it out of the request URL", async () => {
  const status = {
    configured: true, connected: false, lastSyncAt: null, error: null, lastAccepted: null,
    redirectUri: "https://forge.example.com/api/v1/google-health/callback",
  };
  const fetch = vi.fn()
    .mockResolvedValueOnce(new Response(null, { status: 401 }))
    .mockResolvedValueOnce(Response.json(status));
  vi.stubGlobal("fetch", fetch);
  expect(await googleRequest("status", "")).toEqual({ type: "locked" });
  expect(fetch.mock.calls[0]?.[1].headers).toEqual({});
  expect(await googleRequest("status", "secret")).toEqual({ type: "status", status });
  expect(fetch).toHaveBeenCalledWith("/api/v1/google-health/status", expect.objectContaining({
    method: "GET", headers: { Authorization: "Bearer secret" }, redirect: "error", cache: "no-store",
  }));
});

it("accepts only secure Google sign-in redirects", async () => {
  const url = "https://accounts.google.com/o/oauth2/v2/auth?state=test";
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ url }));
  vi.stubGlobal("fetch", fetch);
  expect(await googleRequest("connect", "")).toEqual({ type: "connect", url });
  for (const unsafe of ["https://accounts.google.com.example.org", "javascript:alert(1)", "http://accounts.google.com", "https://accounts.google.com@example.org"]) {
    fetch.mockResolvedValueOnce(Response.json({ url: unsafe }));
    await expect(googleRequest("connect", "")).rejects.toThrow();
  }
});

it("uses JSON POSTs for imports and disconnect and reports server errors", async () => {
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json({ accepted: 0 }))
    .mockResolvedValueOnce(Response.json({ error: "Reconnect Google Health." }, { status: 409 }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", fetch);
  expect(await googleRequest("sync", "")).toEqual({ type: "sync", accepted: 0 });
  await expect(googleRequest("sync", "")).rejects.toThrow("Reconnect Google Health.");
  expect(await googleRequest("disconnect", "")).toEqual({ type: "disconnect" });
  for (const action of ["sync", "disconnect"]) {
    expect(fetch).toHaveBeenCalledWith("/api/v1/google-health/" + action, expect.objectContaining({
      method: "POST", headers: { "Content-Type": "application/json" }, body: "{}",
    }));
  }
});

it("suggests a full callback only for HTTPS domains and loopback development", () => {
  for (const origin of ["http://localhost:5173", "http://127.0.0.1:8080", "https://forge.example.com"]) {
    expect(callbackSuggestion(origin)).toBe(origin + "/api/v1/google-health/callback");
  }
  for (const origin of ["https://192.168.1.10", "https://forge.local", "http://forge.example.com", "https://[fd00::1]"]) {
    expect(callbackSuggestion(origin)).toBeNull();
  }
});

it("submits credentials only in the setup POST and follows Google's consent URL", async () => {
  const setup = {clientId:"test.apps.googleusercontent.com", clientSecret:"test-secret"};
  const url = "https://accounts.google.com/o/oauth2/v2/auth?state=test";
  const fetch = vi.fn().mockResolvedValue(Response.json({url}));
  vi.stubGlobal("fetch", fetch);
  expect(await googleRequest("setup", "admin", setup)).toEqual({type:"connect",url});
  expect(fetch).toHaveBeenCalledWith("/api/v1/google-health/setup", expect.objectContaining({
    method:"POST", body:JSON.stringify(setup), cache:"no-store", redirect:"error",
  }));
});
