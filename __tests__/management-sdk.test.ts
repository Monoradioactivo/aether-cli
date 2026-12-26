// Copyright (c) Aether. All rights reserved.

jest.mock("../../package.json", () => ({ version: "0.1.0-test" }), { virtual: true });

import * as crypto from "crypto";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

import AccountManager = require("../script/management-sdk");
import { AetherError, readExpiresAt } from "../script/errors";

const TEST_SERVER = "http://test.aetherpush.local";
const TEST_KEY = "test-access-key-abc123";

function randomDirName(): string {
  return "aether-sdk-test-" + crypto.randomBytes(6).toString("hex");
}

function jsonResponse(status: number, body?: any, extraHeaders: Record<string, string> = {}): Response {
  const headers: Record<string, string> = { "content-type": "application/json", ...extraHeaders };
  const bodyText = body !== undefined ? JSON.stringify(body) : "";
  return new Response(bodyText, { status, headers });
}

function textResponse(status: number, text: string, extraHeaders: Record<string, string> = {}): Response {
  return new Response(text, { status, headers: extraHeaders });
}

function emptyResponse(status: number, extraHeaders: Record<string, string> = {}): Response {
  // 204/205/304 require a null body per the Fetch spec (Node 22 enforces this strictly).
  return new Response(null, { status, headers: extraHeaders });
}

function newSdk(opts: { accessKey?: string; serverUrl?: string; customHeaders?: Record<string, string> } = {}): any {
  return new AccountManager(opts.accessKey ?? TEST_KEY, opts.customHeaders, opts.serverUrl ?? TEST_SERVER);
}

function lastFetchCall(spy: jest.SpyInstance): { url: string; init: RequestInit } {
  const calls = spy.mock.calls;
  const [url, init] = calls[calls.length - 1];
  return { url: String(url), init: (init || {}) as RequestInit };
}

describe("management-sdk / AccountManager", () => {
  let fetchSpy: jest.SpyInstance;
  let sandbox: string;

  beforeAll(() => {
    sandbox = path.join(os.tmpdir(), randomDirName());
    fs.mkdirSync(sandbox, { recursive: true });
  });

  afterAll(() => {
    fs.rmSync(sandbox, { recursive: true, force: true });
  });

  beforeEach(() => {
    fetchSpy = jest.spyOn(globalThis, "fetch");
  });

  afterEach(() => {
    fetchSpy.mockRestore();
  });

  describe("constructor", () => {
    it("throws when no accessKey is provided", () => {
      expect(() => new AccountManager("", undefined, TEST_SERVER)).toThrow(/access key must be specified/);
    });

    it("throws when accessKey is null", () => {
      expect(() => new AccountManager(null as any)).toThrow(/access key must be specified/);
    });

    it("stores accessKey and exposes it via the getter", () => {
      const sdk = newSdk({ accessKey: "my-key" });
      expect(sdk.accessKey).toBe("my-key");
    });

    it("uses DEFAULT_SERVER_URL (localhost:3000) when serverUrl is not provided", async () => {
      const sdk = new AccountManager(TEST_KEY);
      fetchSpy.mockResolvedValueOnce(jsonResponse(200, { account: {} }));
      await sdk.getAccountInfo();
      const { url } = lastFetchCall(fetchSpy);
      expect(url).toBe("http://localhost:3000/v1/account");
    });
  });

  describe("isAuthenticated", () => {
    it("returns true when the server responds 200", async () => {
      const sdk = newSdk();
      fetchSpy.mockResolvedValueOnce(emptyResponse(200));
      await expect(sdk.isAuthenticated()).resolves.toBe(true);
    });

    it("hits /v1/authenticated with a GET and Bearer auth", async () => {
      const sdk = newSdk();
      fetchSpy.mockResolvedValueOnce(emptyResponse(200));
      await sdk.isAuthenticated();
      const { url, init } = lastFetchCall(fetchSpy);
      expect(url).toBe(`${TEST_SERVER}/v1/authenticated`);
      expect(init.method).toBe("GET");
      expect((init.headers as any).Authorization).toBe(`Bearer ${TEST_KEY}`);
    });

    it("returns false on any non-200 HTTP status (401, 403, 500, etc.)", async () => {
      const sdk = newSdk();
      fetchSpy.mockResolvedValueOnce(jsonResponse(401, { error: "Unauthorized" }));
      await expect(sdk.isAuthenticated()).resolves.toBe(false);

      fetchSpy.mockResolvedValueOnce(jsonResponse(500, { error: "Server error" }));
      await expect(sdk.isAuthenticated()).resolves.toBe(false);
    });

    it("throws AetherError(504) when the network call itself fails", async () => {
      const sdk = newSdk();
      fetchSpy.mockRejectedValueOnce(new TypeError("fetch failed"));
      const err = await sdk.isAuthenticated().catch((e: any) => e);
      expect(err).toBeInstanceOf(AetherError);
      expect(err.statusCode).toBe(504);
    });

    it("with throwIfUnauthorized, throws the 401 as an AetherError carrying code, request id and expiry", async () => {
      const sdk = newSdk();
      fetchSpy.mockResolvedValueOnce(
        jsonResponse(401, {
          error: "expired",
          code: "session_or_key_expired",
          requestId: "req_exp",
          expires_at: "2026-12-01T10:00:00.000Z",
        })
      );
      const err = await sdk.isAuthenticated(true).catch((e: any) => e);
      expect(err).toBeInstanceOf(AetherError);
      expect(err.statusCode).toBe(401);
      expect(err.code).toBe("session_or_key_expired");
      expect(err.requestId).toBe("req_exp");
      expect(err.expiresAt).toBe(Date.UTC(2026, 11, 1, 10, 0));
    });

    it("with throwIfUnauthorized, still resolves false on a status other than 200 or 401", async () => {
      const sdk = newSdk();
      fetchSpy.mockResolvedValueOnce(jsonResponse(500, { error: "Server error" }));
      await expect(sdk.isAuthenticated(true)).resolves.toBe(false);

      fetchSpy.mockResolvedValueOnce(jsonResponse(429, { error: "Too many requests" }));
      await expect(sdk.isAuthenticated(true)).resolves.toBe(false);
    });

    it("with throwIfUnauthorized, resolves true on 200", async () => {
      const sdk = newSdk();
      fetchSpy.mockResolvedValueOnce(emptyResponse(200));
      await expect(sdk.isAuthenticated(true)).resolves.toBe(true);
    });
  });

  describe("readExpiresAt", () => {
    const NOW = Date.UTC(2026, 11, 9, 21, 0);

    it.each([
      ["ISO instant in expires_at", { expires_at: "2026-12-01T10:00:00.000Z" }, Date.UTC(2026, 11, 1, 10, 0)],
      ["ISO instant with offset", { expires_at: "2026-12-01T04:00:00-06:00" }, Date.UTC(2026, 11, 1, 10, 0)],
      ["ISO instant without seconds", { expires_at: "2026-12-01T10:00Z" }, Date.UTC(2026, 11, 1, 10, 0)],
      ["epoch milliseconds in expires_at", { expires_at: Date.UTC(2026, 11, 1, 10, 0) }, Date.UTC(2026, 11, 1, 10, 0)],
      ["camelCase fallback", { expiresAt: "2026-12-01T10:00:00Z" }, Date.UTC(2026, 11, 1, 10, 0)],
      ["a future instant inside the clock-skew day", { expires_at: NOW + 60 * 60 * 1000 }, NOW + 60 * 60 * 1000],
    ])("reads %s", (_label, body, expected) => {
      expect(readExpiresAt(body, NOW)).toBe(expected);
    });

    it.each([
      ["no field", {}],
      ["null", { expires_at: null }],
      ["a date without a time", { expires_at: "2026-12-01" }],
      ["a year alone", { expires_at: "2026" }],
      ["a US-style date", { expires_at: "12/09/2026" }],
      ["epoch milliseconds as a string", { expires_at: "1765300000000" }],
      ["epoch seconds", { expires_at: 1765300000 }],
      ["zero", { expires_at: 0 }],
      ["a negative number", { expires_at: -1 }],
      ["a fraction", { expires_at: 1765300000000.5 }],
      ["an instant more than a day ahead", { expires_at: NOW + 2 * 24 * 60 * 60 * 1000 }],
      ["an impossible calendar instant", { expires_at: "2026-13-45T10:00:00Z" }],
      ["a day that does not exist in its month", { expires_at: "2026-02-30T10:00:00Z" }],
      ["an invalid expires_at with a valid expiresAt beside it", { expires_at: "soon", expiresAt: "2026-12-01T10:00:00Z" }],
    ])("ignores %s", (_label, body) => {
      expect(readExpiresAt(body, NOW)).toBeUndefined();
    });

    it("ignores a body that is not an object", () => {
      expect(readExpiresAt(undefined, NOW)).toBeUndefined();
      expect(readExpiresAt("expires_at", NOW)).toBeUndefined();
    });
  });

  describe("access keys", () => {
    it("addAccessKey throws synchronously when name is empty", async () => {
      const sdk = newSdk();
      await expect(sdk.addAccessKey("")).rejects.toThrow(/name must be specified/);
    });

    it("addAccessKey posts the friendlyName and returns the new access key", async () => {
      const sdk = newSdk();
      const created = { name: "raw-key-secret", friendlyName: "ci", expires: 1700000000000 };
      fetchSpy.mockResolvedValueOnce(jsonResponse(201, { accessKey: created }));

      const result = await sdk.addAccessKey("ci");

      const { url, init } = lastFetchCall(fetchSpy);
      expect(url).toBe(`${TEST_SERVER}/v1/access-keys`);
      expect(init.method).toBe("POST");
      expect((init.headers as any)["Content-Type"]).toMatch(/application\/json/);
      expect(JSON.parse(init.body as string)).toEqual({ friendlyName: "ci" });
      expect(result).toEqual(created);
    });

    it("addAccessKey includes ttl in the body when provided", async () => {
      const sdk = newSdk();
      fetchSpy.mockResolvedValueOnce(jsonResponse(201, { accessKey: { name: "x" } }));
      await sdk.addAccessKey("ci", 86400000);
      const { init } = lastFetchCall(fetchSpy);
      expect(JSON.parse(init.body as string)).toEqual({ friendlyName: "ci", ttl: 86400000 });
    });

    it("getAccessKey URL-encodes the name segment", async () => {
      const sdk = newSdk();
      fetchSpy.mockResolvedValueOnce(jsonResponse(200, { accessKey: { friendlyName: "weird/name" } }));
      await sdk.getAccessKey("weird/name");
      const { url } = lastFetchCall(fetchSpy);
      expect(url).toBe(`${TEST_SERVER}/v1/access-keys/weird%2Fname`);
    });

    it("getAccessKeys filters out session keys", async () => {
      const sdk = newSdk();
      fetchSpy.mockResolvedValueOnce(
        jsonResponse(200, {
          accessKeys: [
            { friendlyName: "cli-key", isSession: false },
            { friendlyName: "session-key", isSession: true },
            { friendlyName: "no-isSession-field" },
          ],
        })
      );
      const keys = await sdk.getAccessKeys();
      expect(keys).toHaveLength(2);
      expect(keys.map((k: any) => k.friendlyName)).toEqual(["cli-key", "no-isSession-field"]);
    });

    it("patchAccessKey PATCHes with only the provided fields", async () => {
      const sdk = newSdk();
      fetchSpy.mockResolvedValueOnce(jsonResponse(200, { accessKey: { friendlyName: "renamed" } }));
      await sdk.patchAccessKey("old-name", "new-name");
      const { url, init } = lastFetchCall(fetchSpy);
      expect(url).toBe(`${TEST_SERVER}/v1/access-keys/old-name`);
      expect(init.method).toBe("PATCH");
      expect(JSON.parse(init.body as string)).toEqual({ friendlyName: "new-name" });
    });

    it("patchAccessKey includes ttl when provided and omits friendlyName when not", async () => {
      const sdk = newSdk();
      fetchSpy.mockResolvedValueOnce(jsonResponse(200, { accessKey: {} }));
      await sdk.patchAccessKey("old-name", undefined, 7200000);
      const { init } = lastFetchCall(fetchSpy);
      expect(JSON.parse(init.body as string)).toEqual({ ttl: 7200000 });
    });

    it("removeAccessKey issues DELETE with no body", async () => {
      const sdk = newSdk();
      fetchSpy.mockResolvedValueOnce(emptyResponse(204));
      await sdk.removeAccessKey("my-key");
      const { url, init } = lastFetchCall(fetchSpy);
      expect(url).toBe(`${TEST_SERVER}/v1/access-keys/my-key`);
      expect(init.method).toBe("DELETE");
      expect(init.body).toBeUndefined();
    });

    it("removeSessions hits /v1/sessions/:createdBy with DELETE", async () => {
      const sdk = newSdk();
      fetchSpy.mockResolvedValueOnce(emptyResponse(204));
      await sdk.removeSessions("203.0.113.42");
      const { url, init } = lastFetchCall(fetchSpy);
      expect(url).toBe(`${TEST_SERVER}/v1/sessions/203.0.113.42`);
      expect(init.method).toBe("DELETE");
    });
  });

  describe("getSessions", () => {
    it("returns only non-expired session keys, deduplicated by createdBy", async () => {
      const sdk = newSdk();
      const now = Date.now();
      const future = now + 60_000;
      const past = now - 60_000;
      fetchSpy.mockResolvedValueOnce(
        jsonResponse(200, {
          accessKeys: [
            { isSession: true, createdBy: "ip-1", createdTime: 1000, expires: future },
            { isSession: true, createdBy: "ip-1", createdTime: 2000, expires: future }, // dedupes ip-1
            { isSession: true, createdBy: "ip-2", createdTime: 3000, expires: past }, // expired
            { isSession: true, createdBy: "ip-3", createdTime: 4000, expires: future },
            { isSession: false, createdBy: "ip-4", createdTime: 5000, expires: future }, // not a session
            { isSession: true, createdTime: 6000, expires: future }, // missing createdBy
          ],
        })
      );
      const sessions = await sdk.getSessions();
      const byIp = sessions.reduce((acc: any, s: any) => ((acc[s.createdBy] = s.loggedInTime), acc), {});
      expect(Object.keys(byIp).sort()).toEqual(["ip-1", "ip-3"]);
      // ip-1 dedupes — the later entry (createdTime: 2000) wins
      expect(byIp["ip-1"]).toBe(2000);
    });
  });

  describe("account", () => {
    it("getAccountInfo returns the account object", async () => {
      const sdk = newSdk();
      const account = { email: "a@b.com", name: "Tester", linkedProviders: [] };
      fetchSpy.mockResolvedValueOnce(jsonResponse(200, { account }));
      const result = await sdk.getAccountInfo();
      expect(result).toEqual(account);
    });
  });

  describe("apps", () => {
    it("getApps GETs /v1/apps and returns the apps array", async () => {
      const sdk = newSdk();
      const apps = [{ name: "app1" }, { name: "app2" }];
      fetchSpy.mockResolvedValueOnce(jsonResponse(200, { apps }));
      const result = await sdk.getApps();
      const { url } = lastFetchCall(fetchSpy);
      expect(url).toBe(`${TEST_SERVER}/v1/apps`);
      expect(result).toEqual(apps);
    });

    it("getApp URL-encodes the app name", async () => {
      const sdk = newSdk();
      fetchSpy.mockResolvedValueOnce(jsonResponse(200, { app: { name: "My App" } }));
      await sdk.getApp("My App");
      const { url } = lastFetchCall(fetchSpy);
      expect(url).toBe(`${TEST_SERVER}/v1/apps/My%20App`);
    });

    it("addApp POSTs with the app name and returns the created app", async () => {
      const sdk = newSdk();
      fetchSpy.mockResolvedValueOnce(jsonResponse(201, { app: { name: "newApp" } }));
      const result = await sdk.addApp("newApp");
      const { init } = lastFetchCall(fetchSpy);
      expect(JSON.parse(init.body as string)).toEqual({ name: "newApp" });
      expect(result).toEqual({ name: "newApp" });
    });

    it("addApp includes manuallyProvisionDeployments when provided", async () => {
      const sdk = newSdk();
      fetchSpy.mockResolvedValueOnce(jsonResponse(201, { app: { name: "x" } }));
      await sdk.addApp("x", true);
      const { init } = lastFetchCall(fetchSpy);
      expect(JSON.parse(init.body as string)).toEqual({ name: "x", manuallyProvisionDeployments: true });
    });

    it("removeApp DELETEs the app", async () => {
      const sdk = newSdk();
      fetchSpy.mockResolvedValueOnce(emptyResponse(204));
      await sdk.removeApp("my-app");
      const { url, init } = lastFetchCall(fetchSpy);
      expect(url).toBe(`${TEST_SERVER}/v1/apps/my-app`);
      expect(init.method).toBe("DELETE");
    });

    it("renameApp PATCHes with the new name", async () => {
      const sdk = newSdk();
      fetchSpy.mockResolvedValueOnce(emptyResponse(200));
      await sdk.renameApp("old", "new");
      const { url, init } = lastFetchCall(fetchSpy);
      expect(url).toBe(`${TEST_SERVER}/v1/apps/old`);
      expect(init.method).toBe("PATCH");
      expect(JSON.parse(init.body as string)).toEqual({ name: "new" });
    });

    it("transferApp POSTs the destination email", async () => {
      const sdk = newSdk();
      fetchSpy.mockResolvedValueOnce(emptyResponse(201));
      await sdk.transferApp("my-app", "new@owner.com");
      const { url, init } = lastFetchCall(fetchSpy);
      expect(url).toBe(`${TEST_SERVER}/v1/apps/my-app/transfers`);
      expect(JSON.parse(init.body as string)).toEqual({ email: "new@owner.com" });
    });

    it("createAppTransfer POSTs to /v1/app-transfers and returns body", async () => {
      const sdk = newSdk();
      const body = {
        transfer: { id: "22222222-2222-2222-2222-222222222222" },
        warnings: { quotaExceeded: false, nameConflict: true },
      };
      fetchSpy.mockResolvedValueOnce(jsonResponse(201, body));
      await expect(sdk.createAppTransfer("my-app", "new@owner.com")).resolves.toEqual(body);
      const { url, init } = lastFetchCall(fetchSpy);
      expect(url).toBe(`${TEST_SERVER}/v1/app-transfers`);
      expect(init.method).toBe("POST");
      expect(JSON.parse(init.body as string)).toEqual({ appName: "my-app", email: "new@owner.com" });
    });

    it("createAppTransfer sends an authenticator code as a TOTP step-up proof", async () => {
      const sdk = newSdk();
      fetchSpy.mockResolvedValueOnce(jsonResponse(201, { transfer: { id: "t1" }, warnings: {} }));
      await sdk.createAppTransfer("my-app", "new@owner.com", "012345");
      const { init } = lastFetchCall(fetchSpy);
      expect(JSON.parse(init.body as string)).toEqual({
        appName: "my-app",
        email: "new@owner.com",
        stepUp: { type: "totp", code: "012345" },
      });
    });

    it("createAppTransfer sends the custom hostname acknowledgement beside the step-up proof", async () => {
      const sdk = newSdk();
      fetchSpy.mockResolvedValueOnce(jsonResponse(201, { transfer: { id: "t1" }, warnings: {} }));
      await sdk.createAppTransfer("my-app", "new@owner.com", "012345", true);
      const { init } = lastFetchCall(fetchSpy);
      expect(JSON.parse(init.body as string)).toEqual({
        appName: "my-app",
        email: "new@owner.com",
        acknowledgeCustomHostnames: true,
        stepUp: { type: "totp", code: "012345" },
      });
    });

    it("createAppTransfer carries the step_up_required code on a 401 refusal", async () => {
      const sdk = newSdk();
      fetchSpy.mockResolvedValueOnce(
        jsonResponse(401, {
          error: "Confirm a second factor you already have before transferring this app.",
          code: "step_up_required",
        })
      );
      const error = await sdk.createAppTransfer("my-app", "new@owner.com").catch((err: unknown) => err);
      expect(error).toBeInstanceOf(AetherError);
      expect(error.statusCode).toBe(401);
      expect(error.code).toBe("step_up_required");
    });

    it("listAppTransfers GETs /v1/app-transfers", async () => {
      const sdk = newSdk();
      const body = { inbound: [], outbound: [] };
      fetchSpy.mockResolvedValueOnce(jsonResponse(200, body));
      await expect(sdk.listAppTransfers()).resolves.toEqual(body);
      const { url, init } = lastFetchCall(fetchSpy);
      expect(url).toBe(`${TEST_SERVER}/v1/app-transfers`);
      expect(init.method).toBe("GET");
    });

    it("acceptAppTransfer POSTs accept", async () => {
      const sdk = newSdk();
      fetchSpy.mockResolvedValueOnce(emptyResponse(204));
      await sdk.acceptAppTransfer("22222222-2222-2222-2222-222222222222");
      const { url, init } = lastFetchCall(fetchSpy);
      expect(url).toBe(`${TEST_SERVER}/v1/app-transfers/22222222-2222-2222-2222-222222222222/accept`);
      expect(init.method).toBe("POST");
    });

    it("cancelAppTransfer DELETEs the transfer", async () => {
      const sdk = newSdk();
      fetchSpy.mockResolvedValueOnce(emptyResponse(204));
      await sdk.cancelAppTransfer("33333333-3333-3333-3333-333333333333");
      const { url, init } = lastFetchCall(fetchSpy);
      expect(url).toBe(`${TEST_SERVER}/v1/app-transfers/33333333-3333-3333-3333-333333333333`);
      expect(init.method).toBe("DELETE");
    });
  });

  describe("collaborators", () => {
    it("getCollaborators returns the collaborator map", async () => {
      const sdk = newSdk();
      const collaborators = { "a@b.com": { permission: "Owner" } };
      fetchSpy.mockResolvedValueOnce(jsonResponse(200, { collaborators }));
      const result = await sdk.getCollaborators("my-app");
      expect(result).toEqual(collaborators);
    });

    it("addCollaborator POSTs the email", async () => {
      const sdk = newSdk();
      fetchSpy.mockResolvedValueOnce(emptyResponse(201));
      await sdk.addCollaborator("my-app", "new@user.com");
      const { url, init } = lastFetchCall(fetchSpy);
      expect(url).toBe(`${TEST_SERVER}/v1/apps/my-app/collaborators`);
      expect(JSON.parse(init.body as string)).toEqual({ email: "new@user.com" });
    });

    it("removeCollaborator URL-encodes both the app name and the email", async () => {
      const sdk = newSdk();
      fetchSpy.mockResolvedValueOnce(emptyResponse(204));
      await sdk.removeCollaborator("my-app", "user+suffix@host.com");
      const { url, init } = lastFetchCall(fetchSpy);
      expect(url).toBe(`${TEST_SERVER}/v1/apps/my-app/collaborators/user%2Bsuffix%40host.com`);
      expect(init.method).toBe("DELETE");
    });
  });

  describe("deployments", () => {
    it("addDeployment POSTs the name and returns the new deployment", async () => {
      const sdk = newSdk();
      fetchSpy.mockResolvedValueOnce(jsonResponse(201, { deployment: { name: "Beta", key: "abc" } }));
      const result = await sdk.addDeployment("my-app", "Beta");
      const { url, init } = lastFetchCall(fetchSpy);
      expect(url).toBe(`${TEST_SERVER}/v1/apps/my-app/deployments`);
      expect(JSON.parse(init.body as string)).toEqual({ name: "Beta" });
      expect(result).toEqual({ name: "Beta", key: "abc" });
    });

    it("addDeployment includes a pre-defined key when provided", async () => {
      const sdk = newSdk();
      fetchSpy.mockResolvedValueOnce(jsonResponse(201, { deployment: {} }));
      await sdk.addDeployment("my-app", "Beta", "predefined-key");
      const { init } = lastFetchCall(fetchSpy);
      expect(JSON.parse(init.body as string)).toEqual({ name: "Beta", key: "predefined-key" });
    });

    it("getDeployments returns the deployments array", async () => {
      const sdk = newSdk();
      fetchSpy.mockResolvedValueOnce(jsonResponse(200, { deployments: [{ name: "Production" }] }));
      const result = await sdk.getDeployments("my-app");
      expect(result).toEqual([{ name: "Production" }]);
    });

    it("renameDeployment PATCHes the deployment with a new name", async () => {
      const sdk = newSdk();
      fetchSpy.mockResolvedValueOnce(emptyResponse(200));
      await sdk.renameDeployment("my-app", "Staging", "QA");
      const { url, init } = lastFetchCall(fetchSpy);
      expect(url).toBe(`${TEST_SERVER}/v1/apps/my-app/deployments/Staging`);
      expect(init.method).toBe("PATCH");
      expect(JSON.parse(init.body as string)).toEqual({ name: "QA" });
    });

    it("removeDeployment DELETEs the deployment", async () => {
      const sdk = newSdk();
      fetchSpy.mockResolvedValueOnce(emptyResponse(204));
      await sdk.removeDeployment("my-app", "Staging");
      const { url, init } = lastFetchCall(fetchSpy);
      expect(url).toBe(`${TEST_SERVER}/v1/apps/my-app/deployments/Staging`);
      expect(init.method).toBe("DELETE");
    });

    it("clearDeploymentHistory DELETEs the /history sub-resource", async () => {
      const sdk = newSdk();
      fetchSpy.mockResolvedValueOnce(emptyResponse(204));
      await sdk.clearDeploymentHistory("my-app", "Production");
      const { url, init } = lastFetchCall(fetchSpy);
      expect(url).toBe(`${TEST_SERVER}/v1/apps/my-app/deployments/Production/history`);
      expect(init.method).toBe("DELETE");
    });

    it("deleteRelease DELETEs one label under /history", async () => {
      const sdk = newSdk();
      fetchSpy.mockResolvedValueOnce(emptyResponse(204));
      await sdk.deleteRelease("my app", "Production", "v4");
      const { url, init } = lastFetchCall(fetchSpy);
      expect(url).toBe(`${TEST_SERVER}/v1/apps/my%20app/deployments/Production/history/v4`);
      expect(init.method).toBe("DELETE");
      expect(init.body).toBeUndefined();
    });

    it.each(["", " ", "..", "latest", "v0", "v4/.."])("deleteRelease sends no request for the label %j", async (label) => {
      const sdk = newSdk();
      await expect(sdk.deleteRelease("my-app", "Production", label)).rejects.toThrow(/Invalid release label/);
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it.each([
      ["release_not_disabled", 'Cannot delete release "v4" while it is enabled. Disable it first, then delete it.'],
      [
        "release_is_latest",
        'Cannot delete release "v7": it is the newest release of this deployment. Release or roll back first, then delete it.',
      ],
      [
        "release_holds_binary_track",
        'Cannot delete release "v5": it is the newest release for binary version 1.2.0, so deleting it would let an older release reach that binary.',
      ],
    ])("deleteRelease rejects %s with the server's message", async (code, error) => {
      const sdk = newSdk();
      fetchSpy.mockResolvedValueOnce(jsonResponse(409, { code, error, requestId: "req_1" }));
      await expect(sdk.deleteRelease("my-app", "Production", "v4")).rejects.toMatchObject({ message: error, code, statusCode: 409 });
    });

    it("deleteRelease adds the wait to a 503 message", async () => {
      const sdk = newSdk();
      fetchSpy.mockResolvedValueOnce(
        jsonResponse(503, { code: "connection_failed", error: "Another change is in progress.", retryAfterSeconds: 5 })
      );
      await expect(sdk.deleteRelease("my-app", "Production", "v4")).rejects.toMatchObject({
        message: "Another change is in progress. Retry after 5 seconds.",
        statusCode: 503,
      });
    });

    it("getDeploymentMetrics returns the metrics map", async () => {
      const sdk = newSdk();
      fetchSpy.mockResolvedValueOnce(jsonResponse(200, { metrics: { v1: { active: 100 } } }));
      const result = await sdk.getDeploymentMetrics("my-app", "Production");
      expect(result).toEqual({ v1: { active: 100 } });
    });

    it("getDeploymentHistory returns the history array", async () => {
      const sdk = newSdk();
      fetchSpy.mockResolvedValueOnce(jsonResponse(200, { history: [{ label: "v1" }, { label: "v2" }] }));
      const result = await sdk.getDeploymentHistory("my-app", "Production");
      expect(result).toEqual([{ label: "v1" }, { label: "v2" }]);
    });

    it("getDeploymentMetricsHistory without dates sends no query string", async () => {
      const sdk = newSdk();
      fetchSpy.mockResolvedValueOnce(jsonResponse(200, { from: "2026-08-01", to: "2026-08-30", historyStartsAt: null, days: [] }));
      await sdk.getDeploymentMetricsHistory("my-app", "Production");
      const { url } = lastFetchCall(fetchSpy);
      expect(url).toBe(`${TEST_SERVER}/v1/apps/my-app/deployments/Production/metrics/history`);
    });

    it("getDeploymentMetricsHistory forwards from and to as query parameters", async () => {
      const sdk = newSdk();
      fetchSpy.mockResolvedValueOnce(jsonResponse(200, { from: "2026-08-01", to: "2026-08-15", historyStartsAt: null, days: [] }));
      await sdk.getDeploymentMetricsHistory("my-app", "Production", "2026-08-01", "2026-08-15");
      const { url } = lastFetchCall(fetchSpy);
      expect(url).toBe(`${TEST_SERVER}/v1/apps/my-app/deployments/Production/metrics/history?from=2026-08-01&to=2026-08-15`);
    });

    it("getDeploymentMetricsHistory sends only the date that was supplied", async () => {
      const sdk = newSdk();
      fetchSpy.mockResolvedValueOnce(jsonResponse(200, { from: "2026-08-01", to: "2026-08-30", historyStartsAt: null, days: [] }));
      await sdk.getDeploymentMetricsHistory("my-app", "Production", "2026-08-01");
      const { url } = lastFetchCall(fetchSpy);
      expect(url).toBe(`${TEST_SERVER}/v1/apps/my-app/deployments/Production/metrics/history?from=2026-08-01`);
    });

    it("getDeploymentMetricsHistory encodes user-supplied dates instead of pasting them into the query", async () => {
      const sdk = newSdk();
      fetchSpy.mockResolvedValueOnce(jsonResponse(200, { from: "2026-08-01", to: "2026-08-30", historyStartsAt: null, days: [] }));
      await sdk.getDeploymentMetricsHistory("my-app", "Production", "2026-08-01&to=1999-01-01");
      const { url } = lastFetchCall(fetchSpy);
      expect(url).toBe(`${TEST_SERVER}/v1/apps/my-app/deployments/Production/metrics/history?from=2026-08-01%26to%3D1999-01-01`);
    });

    it("getDeploymentMetricsHistory returns the bare body rather than unwrapping a key", async () => {
      const sdk = newSdk();
      const payload = {
        from: "2026-08-20",
        to: "2026-08-21",
        historyStartsAt: "2026-08-20",
        days: [
          {
            date: "2026-08-20",
            labels: {
              v1: {
                active: 10,
                downloaded: 20,
                installed: 18,
                failed: 2,
                downloadedDelta: null,
                installedDelta: null,
                failedDelta: null,
              },
            },
          },
        ],
      };
      fetchSpy.mockResolvedValueOnce(jsonResponse(200, payload));
      const result = await sdk.getDeploymentMetricsHistory("my-app", "Production");
      expect(result).toEqual(payload);
    });
  });

  describe("releases", () => {
    it("patchRelease wraps the metadata with a label and PATCHes the /release endpoint", async () => {
      const sdk = newSdk();
      fetchSpy.mockResolvedValueOnce(emptyResponse(200));
      await sdk.patchRelease("my-app", "Staging", "v3", { description: "Bugfix", rollout: 50 });
      const { url, init } = lastFetchCall(fetchSpy);
      expect(url).toBe(`${TEST_SERVER}/v1/apps/my-app/deployments/Staging/release`);
      expect(init.method).toBe("PATCH");
      expect(JSON.parse(init.body as string)).toEqual({
        packageInfo: { description: "Bugfix", rollout: 50, label: "v3" },
      });
    });

    it("promote POSTs the destination and optional packageInfo to /promotions", async () => {
      const sdk = newSdk();
      fetchSpy.mockResolvedValueOnce(jsonResponse(201, { package: { label: "v4" } }));
      const result = await sdk.promote("my-app", "Staging", "Production", { description: "rollout", rollout: 25 });
      const { url, init } = lastFetchCall(fetchSpy);
      expect(url).toBe(`${TEST_SERVER}/v1/apps/my-app/deployments/Staging/promotions`);
      expect(JSON.parse(init.body as string)).toEqual({
        destination: "Production",
        packageInfo: { description: "rollout", rollout: 25 },
      });
      expect(result).toEqual({ label: "v4" });
    });

    it("promote omits packageInfo when not provided", async () => {
      const sdk = newSdk();
      fetchSpy.mockResolvedValueOnce(jsonResponse(201, { package: {} }));
      await sdk.promote("my-app", "Staging", "Production");
      const { init } = lastFetchCall(fetchSpy);
      expect(JSON.parse(init.body as string)).toEqual({ destination: "Production" });
    });

    it("rollback POSTs to /rollbacks with targetRelease when provided", async () => {
      const sdk = newSdk();
      fetchSpy.mockResolvedValueOnce(jsonResponse(201, { package: { label: "v5" } }));
      await sdk.rollback("my-app", "Production", "v3");
      const { url, init } = lastFetchCall(fetchSpy);
      expect(url).toBe(`${TEST_SERVER}/v1/apps/my-app/deployments/Production/rollbacks`);
      expect(JSON.parse(init.body as string)).toEqual({ targetRelease: "v3" });
    });

    it("rollback omits targetRelease when not provided", async () => {
      const sdk = newSdk();
      fetchSpy.mockResolvedValueOnce(jsonResponse(201, { package: {} }));
      await sdk.rollback("my-app", "Production");
      const { init } = lastFetchCall(fetchSpy);
      expect(JSON.parse(init.body as string)).toEqual({});
    });

    it("release uploads a single file as multipart form-data", async () => {
      const sdk = newSdk();
      const bundleFile = path.join(sandbox, "bundle.js");
      fs.writeFileSync(bundleFile, "console.log('release')");

      fetchSpy.mockResolvedValueOnce(jsonResponse(201, { package: { label: "v1", appVersion: "1.0.0" } }));

      const result = await sdk.release("MyApp", "Staging", bundleFile, "1.0.0", { description: "Initial" });

      const { url, init } = lastFetchCall(fetchSpy);
      expect(url).toBe(`${TEST_SERVER}/v1/apps/MyApp/deployments/Staging/release`);
      expect(init.method).toBe("POST");
      expect(init.body).toBeInstanceOf(FormData);

      const form = init.body as FormData;
      const packageInfo = form.get("packageInfo");
      expect(typeof packageInfo).toBe("string");
      expect(JSON.parse(packageInfo as string)).toEqual({ description: "Initial", appVersion: "1.0.0" });
      expect(form.get("package")).toBeTruthy(); // a Blob

      expect(result).toEqual({ label: "v1", appVersion: "1.0.0" });
    });

    it("release does NOT set Content-Type header (let fetch + FormData choose the multipart boundary)", async () => {
      const sdk = newSdk();
      const bundleFile = path.join(sandbox, "bundle-ct.js");
      fs.writeFileSync(bundleFile, "x");
      fetchSpy.mockResolvedValueOnce(jsonResponse(201, { package: {} }));

      await sdk.release("MyApp", "Staging", bundleFile, "1.0.0", {});

      const { init } = lastFetchCall(fetchSpy);
      const headers = init.headers as Record<string, string>;
      expect(headers["Content-Type"]).toBeUndefined();
      expect(headers.Authorization).toBe(`Bearer ${TEST_KEY}`);
    });

    it("release zips a directory, uploads it, and cleans up the temp zip", async () => {
      const sdk = newSdk();
      const releaseDir = path.join(sandbox, "rel-" + crypto.randomBytes(3).toString("hex"));
      fs.mkdirSync(path.join(releaseDir, "subdir"), { recursive: true });
      fs.writeFileSync(path.join(releaseDir, "index.js"), "console.log('a')");
      fs.writeFileSync(path.join(releaseDir, "subdir", "asset.txt"), "asset");

      fetchSpy.mockResolvedValueOnce(jsonResponse(201, { package: { label: "v9" } }));

      const cwdBefore = process.cwd();
      const tmpCwd = path.join(sandbox, "tmpcwd");
      fs.mkdirSync(tmpCwd, { recursive: true });
      process.chdir(tmpCwd);

      try {
        const result = await sdk.release("MyApp", "Staging", releaseDir, "1.0.0", {});
        expect(result).toEqual({ label: "v9" });

        const leftover = fs.readdirSync(tmpCwd).filter((f) => f.endsWith(".zip"));
        expect(leftover).toEqual([]);
      } finally {
        process.chdir(cwdBefore);
      }

      const { init } = lastFetchCall(fetchSpy);
      expect(init.body).toBeInstanceOf(FormData);
    });

    it("release omits .DS_Store and __MACOSX entries from the zip", async () => {
      const sdk = newSdk();
      const releaseDir = path.join(sandbox, "rel-ignore-" + crypto.randomBytes(3).toString("hex"));
      fs.mkdirSync(path.join(releaseDir, "__MACOSX"), { recursive: true });
      fs.writeFileSync(path.join(releaseDir, "index.js"), "console.log('a')");
      fs.writeFileSync(path.join(releaseDir, ".DS_Store"), "junk");
      fs.writeFileSync(path.join(releaseDir, "__MACOSX", "junk"), "junk");

      let uploadedZip: Buffer | null = null;
      fetchSpy.mockImplementationOnce(async (_url: string, init: any) => {
        const form = init.body as FormData;
        const pkg = form.get("package") as Blob;
        uploadedZip = Buffer.from(await pkg.arrayBuffer());
        return jsonResponse(201, { package: { label: "v10" } });
      });

      const cwdBefore = process.cwd();
      const tmpCwd = path.join(sandbox, "tmpcwd-ignore");
      fs.mkdirSync(tmpCwd, { recursive: true });
      process.chdir(tmpCwd);

      try {
        await sdk.release("MyApp", "Staging", releaseDir, "1.0.0", {});
      } finally {
        process.chdir(cwdBefore);
      }

      expect(uploadedZip).not.toBeNull();
      const zipPath = path.join(sandbox, "uploaded-ignore.zip");
      fs.writeFileSync(zipPath, uploadedZip as Buffer);
      const listing = require("child_process").spawnSync("unzip", ["-Z1", zipPath], { encoding: "utf8" });
      expect(listing.status).toBe(0);
      const entries = listing.stdout.split("\n").filter(Boolean);
      expect(entries.some((e: string) => e.includes("index.js"))).toBe(true);
      expect(entries.some((e: string) => e.includes(".DS_Store"))).toBe(false);
      expect(entries.some((e: string) => e.includes("__MACOSX"))).toBe(false);
    });

    it("release deletes the temp zip even when the upload fails", async () => {
      const sdk = newSdk();
      const releaseDir = path.join(sandbox, "rel-fail-" + crypto.randomBytes(3).toString("hex"));
      fs.mkdirSync(releaseDir);
      fs.writeFileSync(path.join(releaseDir, "x.js"), "x");

      fetchSpy.mockResolvedValueOnce(jsonResponse(409, { error: "Conflict: duplicate package" }));

      const cwdBefore = process.cwd();
      const tmpCwd = path.join(sandbox, "tmpcwd-fail");
      fs.mkdirSync(tmpCwd, { recursive: true });
      process.chdir(tmpCwd);

      try {
        await expect(sdk.release("MyApp", "Staging", releaseDir, "1.0.0", {})).rejects.toThrow(/duplicate/);
        const leftover = fs.readdirSync(tmpCwd).filter((f) => f.endsWith(".zip"));
        expect(leftover).toEqual([]);
      } finally {
        process.chdir(cwdBefore);
      }
    });

    it("release reports a 409 with a non-JSON body as status 409 with no code", async () => {
      const sdk = newSdk();
      const bundleFile = path.join(sandbox, "bundle-409-html.js");
      fs.writeFileSync(bundleFile, "x");
      fetchSpy.mockResolvedValueOnce(textResponse(409, "<html><body>409 Conflict</body></html>", { "content-type": "text/html" }));

      try {
        await sdk.release("MyApp", "Staging", bundleFile, "1.0.0", {});
        fail("expected to throw");
      } catch (err: any) {
        expect(err).toBeInstanceOf(AetherError);
        expect(err.statusCode).toBe(409);
        expect(err.code).toBeUndefined();
      }
    });
  });

  describe("api keys", () => {
    it("getApiKeys without args hits /v1/api-keys with no query string", async () => {
      const sdk = newSdk();
      fetchSpy.mockResolvedValueOnce(jsonResponse(200, { api_keys: [{ id: "uuid-1" }] }));
      const result = await sdk.getApiKeys();
      const { url } = lastFetchCall(fetchSpy);
      expect(url).toBe(`${TEST_SERVER}/v1/api-keys`);
      expect(result).toEqual([{ id: "uuid-1" }]);
    });

    it("getApiKeys adds ?include_revoked=true when requested", async () => {
      const sdk = newSdk();
      fetchSpy.mockResolvedValueOnce(jsonResponse(200, { api_keys: [] }));
      await sdk.getApiKeys(true);
      const { url } = lastFetchCall(fetchSpy);
      expect(url).toBe(`${TEST_SERVER}/v1/api-keys?include_revoked=true`);
    });

    it("addApiKey posts the request and returns the secret payload", async () => {
      const sdk = newSdk();
      const payload = { id: "uuid", key: "aether_sk_live_abcdef", scopes: ["deploy"] };
      fetchSpy.mockResolvedValueOnce(jsonResponse(201, payload));
      const result = await sdk.addApiKey({ name: "ci", scopes: ["deploy"] });
      const { init } = lastFetchCall(fetchSpy);
      expect(JSON.parse(init.body as string)).toEqual({ name: "ci", scopes: ["deploy"] });
      expect(result).toEqual(payload);
    });

    it("patchApiKey PATCHes /v1/api-keys/:id with the update body", async () => {
      const sdk = newSdk();
      fetchSpy.mockResolvedValueOnce(jsonResponse(200, { id: "uuid", scopes: ["read"] }));
      await sdk.patchApiKey("uuid-1", { scopes: ["read"] });
      const { url, init } = lastFetchCall(fetchSpy);
      expect(url).toBe(`${TEST_SERVER}/v1/api-keys/uuid-1`);
      expect(init.method).toBe("PATCH");
      expect(JSON.parse(init.body as string)).toEqual({ scopes: ["read"] });
    });

    it("revokeApiKey DELETEs /v1/api-keys/:id and returns the revoke result", async () => {
      const sdk = newSdk();
      const body = { id: "uuid", revoked_at: "2026-05-01T00:00:00Z" };
      fetchSpy.mockResolvedValueOnce(jsonResponse(200, body));
      const result = await sdk.revokeApiKey("uuid-1");
      const { url, init } = lastFetchCall(fetchSpy);
      expect(url).toBe(`${TEST_SERVER}/v1/api-keys/uuid-1`);
      expect(init.method).toBe("DELETE");
      expect(result).toEqual(body);
    });
  });

  describe("error handling", () => {
    it("wraps fetch network errors as AetherError with statusCode 504", async () => {
      const sdk = newSdk();
      fetchSpy.mockRejectedValueOnce(new TypeError("fetch failed"));
      try {
        await sdk.getApps();
        fail("expected to throw");
      } catch (err: any) {
        expect(err).toBeInstanceOf(AetherError);
        expect(err.statusCode).toBe(504);
        expect(err.message).toMatch(/Unable to connect to the Aether server/);
      }
    });

    it("throws AetherError with the server's status code on HTTP errors", async () => {
      const sdk = newSdk();
      fetchSpy.mockResolvedValueOnce(jsonResponse(404, { error: "Not found" }));
      try {
        await sdk.getApp("missing");
        fail("expected to throw");
      } catch (err: any) {
        expect(err).toBeInstanceOf(AetherError);
        expect(err.statusCode).toBe(404);
        expect(err.message).toBe("Not found");
      }
    });

    it("carries the server's error code when the body has one", async () => {
      const sdk = newSdk();
      fetchSpy.mockResolvedValueOnce(jsonResponse(403, { error: "Dashboard session required", code: "dashboard_session_required" }));
      try {
        await sdk.addAccessKey("ci");
        fail("expected to throw");
      } catch (err: any) {
        expect(err).toBeInstanceOf(AetherError);
        expect(err.statusCode).toBe(403);
        expect(err.code).toBe("dashboard_session_required");
        expect(err.message).toBe("Dashboard session required");
        expect(err.requiredScopes).toBeUndefined();
      }
    });

    it("names required_scopes from a 403 body in the thrown message", async () => {
      const sdk = newSdk();
      fetchSpy.mockResolvedValueOnce(
        jsonResponse(403, { error: "Insufficient permissions", required_scopes: ["read"], requestId: "req_scopes" })
      );
      try {
        await sdk.getAccountInfo();
        fail("expected to throw");
      } catch (err: any) {
        expect(err).toBeInstanceOf(AetherError);
        expect(err.statusCode).toBe(403);
        expect(err.requiredScopes).toEqual(["read"]);
        expect(err.message).toBe("Insufficient permissions. Required scopes: read.");
        expect(err.requestId).toBe("req_scopes");
      }
    });

    it("joins several required_scopes with a comma", async () => {
      const sdk = newSdk();
      fetchSpy.mockResolvedValueOnce(
        jsonResponse(403, { error: "Insufficient permissions", required_scopes: ["deploy", "apps"] })
      );
      try {
        await sdk.getApps();
        fail("expected to throw");
      } catch (err: any) {
        expect(err.requiredScopes).toEqual(["deploy", "apps"]);
        expect(err.message).toBe("Insufficient permissions. Required scopes: deploy, apps.");
      }
    });

    it("leaves the message unchanged when required_scopes is absent", async () => {
      const sdk = newSdk();
      fetchSpy.mockResolvedValueOnce(jsonResponse(403, { error: "Insufficient permissions" }));
      try {
        await sdk.getApps();
        fail("expected to throw");
      } catch (err: any) {
        expect(err.message).toBe("Insufficient permissions");
        expect(err.requiredScopes).toBeUndefined();
      }
    });

    it("ignores required_scopes when it is empty or not an array of strings", async () => {
      const sdk = newSdk();
      fetchSpy.mockResolvedValueOnce(jsonResponse(403, { error: "Insufficient permissions", required_scopes: [] }));
      try {
        await sdk.getApps();
        fail("expected to throw");
      } catch (err: any) {
        expect(err.message).toBe("Insufficient permissions");
        expect(err.requiredScopes).toBeUndefined();
      }

      fetchSpy.mockResolvedValueOnce(jsonResponse(403, { error: "Insufficient permissions", required_scopes: "read" }));
      try {
        await sdk.getApps();
        fail("expected to throw");
      } catch (err: any) {
        expect(err.message).toBe("Insufficient permissions");
        expect(err.requiredScopes).toBeUndefined();
      }

      fetchSpy.mockResolvedValueOnce(
        jsonResponse(403, { error: "Insufficient permissions", required_scopes: ["read", ""] })
      );
      try {
        await sdk.getApps();
        fail("expected to throw");
      } catch (err: any) {
        expect(err.message).toBe("Insufficient permissions");
        expect(err.requiredScopes).toBeUndefined();
      }
    });

    it("names validation errors from a 400 body in the thrown message", async () => {
      const sdk = newSdk();
      fetchSpy.mockResolvedValueOnce(
        jsonResponse(400, {
          error: "Validation failed.",
          errors: [{ field: "email", message: "Email format is invalid." }],
        })
      );
      try {
        await sdk.addApp("x");
        fail("expected to throw");
      } catch (err: any) {
        expect(err).toBeInstanceOf(AetherError);
        expect(err.statusCode).toBe(400);
        expect(err.message).toBe("Validation failed. email: Email format is invalid.");
        expect(err.errors).toBeUndefined();
      }
    });

    it("joins several validation errors with a space", async () => {
      const sdk = newSdk();
      fetchSpy.mockResolvedValueOnce(
        jsonResponse(400, {
          error: "Validation failed.",
          errors: [
            { field: "email", message: "Email format is invalid." },
            { field: "password", message: "Password too short." },
          ],
        })
      );
      try {
        await sdk.addApp("x");
        fail("expected to throw");
      } catch (err: any) {
        expect(err.message).toBe(
          "Validation failed. email: Email format is invalid. password: Password too short."
        );
      }
    });

    it("leaves the message unchanged when errors is absent", async () => {
      const sdk = newSdk();
      fetchSpy.mockResolvedValueOnce(jsonResponse(400, { error: "Malformed request." }));
      try {
        await sdk.addApp("x");
        fail("expected to throw");
      } catch (err: any) {
        expect(err.message).toBe("Malformed request.");
      }
    });

    it("leaves a stringified validation array in error unchanged", async () => {
      const sdk = newSdk();
      const blob = JSON.stringify([{ field: "name", message: "Field is invalid" }]);
      fetchSpy.mockResolvedValueOnce(jsonResponse(400, { error: blob }));
      try {
        await sdk.addApp("x");
        fail("expected to throw");
      } catch (err: any) {
        expect(err.message).toBe(blob);
      }
    });

    it("ignores errors when it is empty or not an array of field/message pairs", async () => {
      const sdk = newSdk();
      fetchSpy.mockResolvedValueOnce(jsonResponse(400, { error: "Validation failed.", errors: [] }));
      try {
        await sdk.addApp("x");
        fail("expected to throw");
      } catch (err: any) {
        expect(err.message).toBe("Validation failed.");
      }

      fetchSpy.mockResolvedValueOnce(jsonResponse(400, { error: "Validation failed.", errors: "email" }));
      try {
        await sdk.addApp("x");
        fail("expected to throw");
      } catch (err: any) {
        expect(err.message).toBe("Validation failed.");
      }

      fetchSpy.mockResolvedValueOnce(
        jsonResponse(400, { error: "Validation failed.", errors: [{ message: "Email format is invalid." }] })
      );
      try {
        await sdk.addApp("x");
        fail("expected to throw");
      } catch (err: any) {
        expect(err.message).toBe("Validation failed.");
      }

      fetchSpy.mockResolvedValueOnce(jsonResponse(400, { error: "Validation failed.", errors: [null] }));
      try {
        await sdk.addApp("x");
        fail("expected to throw");
      } catch (err: any) {
        expect(err.message).toBe("Validation failed.");
      }
    });

    it("prints retryAfterSeconds from a 429 body in the thrown message", async () => {
      const sdk = newSdk();
      fetchSpy.mockResolvedValueOnce(
        jsonResponse(429, {
          error: "Too many login attempts. Please try again later.",
          retryAfterSeconds: 900,
        })
      );
      try {
        await sdk.getAccountInfo();
        fail("expected to throw");
      } catch (err: any) {
        expect(err).toBeInstanceOf(AetherError);
        expect(err.statusCode).toBe(429);
        expect(err.message).toBe(
          "Too many login attempts. Please try again later. Retry after 900 seconds."
        );
        expect(err.retryAfterSeconds).toBeUndefined();
      }
    });

    it("leaves a 429 without retryAfterSeconds unchanged", async () => {
      const sdk = newSdk();
      fetchSpy.mockResolvedValueOnce(jsonResponse(429, { error: "Too many requests" }));
      try {
        await sdk.getAccountInfo();
        fail("expected to throw");
      } catch (err: any) {
        expect(err.message).toBe("Too many requests");
      }
    });

    it("does not invent retryAfterSeconds from a tenant 429 message or Retry-After header", async () => {
      const sdk = newSdk();
      fetchSpy.mockResolvedValueOnce(
        jsonResponse(
          429,
          {
            error: "Rate limit exceeded",
            message: "Tenant rate limit of 60 requests per minute exceeded. Retry after 42 seconds.",
          },
          { "Retry-After": "42" }
        )
      );
      try {
        await sdk.getAccountInfo();
        fail("expected to throw");
      } catch (err: any) {
        expect(err.message).toBe("Rate limit exceeded");
      }
    });

    it("ignores retryAfterSeconds when it is not an integer of at least 1", async () => {
      const sdk = newSdk();
      fetchSpy.mockResolvedValueOnce(
        jsonResponse(429, { error: "Too many login attempts. Please try again later.", retryAfterSeconds: "900" })
      );
      try {
        await sdk.getAccountInfo();
        fail("expected to throw");
      } catch (err: any) {
        expect(err.message).toBe("Too many login attempts. Please try again later.");
      }

      fetchSpy.mockResolvedValueOnce(
        jsonResponse(429, { error: "Too many login attempts. Please try again later.", retryAfterSeconds: 0 })
      );
      try {
        await sdk.getAccountInfo();
        fail("expected to throw");
      } catch (err: any) {
        expect(err.message).toBe("Too many login attempts. Please try again later.");
      }

      fetchSpy.mockResolvedValueOnce(
        jsonResponse(429, { error: "Too many login attempts. Please try again later.", retryAfterSeconds: 1.5 })
      );
      try {
        await sdk.getAccountInfo();
        fail("expected to throw");
      } catch (err: any) {
        expect(err.message).toBe("Too many login attempts. Please try again later.");
      }
    });

    it("leaves code undefined when the body has none", async () => {
      const sdk = newSdk();
      fetchSpy.mockResolvedValueOnce(jsonResponse(404, { error: "Not found" }));
      try {
        await sdk.getApp("missing");
        fail("expected to throw");
      } catch (err: any) {
        expect(err).toBeInstanceOf(AetherError);
        expect(err.code).toBeUndefined();
      }
    });

    it("propagates the requestId from the X-Request-Id header", async () => {
      const sdk = newSdk();
      fetchSpy.mockResolvedValueOnce(jsonResponse(500, { error: "Boom" }, { "x-request-id": "req_xyz" }));
      try {
        await sdk.getApps();
        fail("expected to throw");
      } catch (err: any) {
        expect(err.requestId).toBe("req_xyz");
      }
    });

    it("falls back to requestId in the response body when the header is missing", async () => {
      const sdk = newSdk();
      fetchSpy.mockResolvedValueOnce(jsonResponse(400, { error: "Bad", requestId: "req_from_body" }));
      try {
        await sdk.getApps();
        fail("expected to throw");
      } catch (err: any) {
        expect(err.requestId).toBe("req_from_body");
      }
    });

    it("throws when expectResponseBody=true but the body is not JSON", async () => {
      const sdk = newSdk();
      fetchSpy.mockResolvedValueOnce(textResponse(200, "<html>not json</html>"));
      try {
        await sdk.getApps();
        fail("expected to throw");
      } catch (err: any) {
        expect(err).toBeInstanceOf(AetherError);
        expect(err.statusCode).toBe(500);
        expect(err.message).toMatch(/Could not parse response/);
      }
    });

    it("falls back to statusText when the error body is empty", async () => {
      const sdk = newSdk();
      fetchSpy.mockResolvedValueOnce(new Response("", { status: 503, statusText: "Service Unavailable" }));
      try {
        await sdk.getApps();
        fail("expected to throw");
      } catch (err: any) {
        expect(err.message).toBe("Service Unavailable");
        expect(err.statusCode).toBe(503);
      }
    });
  });

  describe("headers", () => {
    it("attaches Bearer auth, User-Agent and Accept headers on every request", async () => {
      const sdk = newSdk();
      fetchSpy.mockResolvedValueOnce(jsonResponse(200, { apps: [] }));
      await sdk.getApps();
      const { init } = lastFetchCall(fetchSpy);
      const headers = init.headers as Record<string, string>;
      expect(headers.Authorization).toBe(`Bearer ${TEST_KEY}`);
      expect(headers.Accept).toBe("application/json");
      expect(headers["User-Agent"]).toMatch(/^aether-management-sdk\//);
    });

    it("includes Content-Type only for requests that carry a body", async () => {
      const sdk = newSdk();

      // GET has no body
      fetchSpy.mockResolvedValueOnce(jsonResponse(200, { apps: [] }));
      await sdk.getApps();
      let headers = lastFetchCall(fetchSpy).init.headers as Record<string, string>;
      expect(headers["Content-Type"]).toBeUndefined();

      // POST has a body
      fetchSpy.mockResolvedValueOnce(jsonResponse(201, { app: { name: "x" } }));
      await sdk.addApp("x");
      headers = lastFetchCall(fetchSpy).init.headers as Record<string, string>;
      expect(headers["Content-Type"]).toMatch(/application\/json/);
    });

    it("forwards custom headers passed to the constructor", async () => {
      const sdk = newSdk({ customHeaders: { "X-Aether-CLI-Version": "0.1.0", "X-Custom": "foo" } });
      fetchSpy.mockResolvedValueOnce(jsonResponse(200, { apps: [] }));
      await sdk.getApps();
      const headers = lastFetchCall(fetchSpy).init.headers as Record<string, string>;
      expect(headers["X-Aether-CLI-Version"]).toBe("0.1.0");
      expect(headers["X-Custom"]).toBe("foo");
    });
  });
});
