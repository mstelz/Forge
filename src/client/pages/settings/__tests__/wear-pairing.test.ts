import { afterEach, expect, it, vi } from "vitest";
import { manageDevice } from "../wear-pairing";

afterEach(() => { vi.unstubAllGlobals(); });

it("keeps leading zeroes and only sends credentials when supplied", async () => {
  const fetch = vi.fn()
    .mockResolvedValueOnce(new Response(null, { status: 401 }))
    .mockResolvedValueOnce(Response.json({ code: "001042" }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", fetch);
  expect(await manageDevice("code", "", "wear")).toBe("unauthorized");
  expect(fetch.mock.calls[0]?.[1].headers).toEqual({});
  expect(await manageDevice("code", "secret", "wear")).toBe("001042");
  expect(fetch).toHaveBeenCalledWith("/api/v1/wear/code", expect.objectContaining({
    method: "POST", headers: { Authorization: "Bearer secret" }, redirect: "error",
  }));
  expect(await manageDevice("device", "secret", "health-connect")).toBeNull();
  expect(fetch).toHaveBeenCalledWith("/api/v1/health-connect/device", expect.objectContaining({ method: "DELETE" }));
});

it("rejects invalid codes and failed revocations", async () => {
  vi.stubGlobal("fetch", vi.fn()
    .mockResolvedValueOnce(Response.json({ code: "123" }))
    .mockResolvedValueOnce(new Response(null, { status: 500 })));
  await expect(manageDevice("code", "", "wear")).rejects.toThrow();
  await expect(manageDevice("device", "", "health-connect")).rejects.toThrow();
});
