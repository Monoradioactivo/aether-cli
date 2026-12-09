jest.mock("../../package.json", () => ({ version: "0.1.0-test" }), { virtual: true });

import * as fs from "fs";
import * as os from "os";
import * as path from "path";

import * as keyStore from "../script/auth/key-store";
import * as executorMod from "../script/command-executor";
import { AetherError } from "../script/errors";
import * as cli from "../script/types/cli";

const executor: any = executorMod;
const STORED_SERVER = "http://test.aetherpush.local";

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function expiredResponse(expiresAt?: string): Response {
  const body: Record<string, unknown> = {
    error: 'The session or access key being used has expired, please run "aether login" again.',
    code: "session_or_key_expired",
    requestId: "req_expired",
  };
  if (expiresAt !== undefined) {
    body.expires_at = expiresAt;
  }
  return jsonResponse(401, body);
}

describe("expired credentials around the real management SDK", () => {
  let sandboxHome: string;
  let savedHome: string | undefined;
  let savedLocalAppData: string | undefined;
  let fetchSpy: jest.SpyInstance;

  const loginWithKey = (accessKey: string, serverUrl: string | null = STORED_SERVER) =>
    executor.execute({ type: cli.CommandType.login, accessKey, serverUrl });

  beforeEach(() => {
    sandboxHome = fs.mkdtempSync(path.join(os.tmpdir(), "aether-cli-expired-"));
    savedHome = process.env.HOME;
    savedLocalAppData = process.env.LOCALAPPDATA;
    process.env.HOME = sandboxHome;
    delete process.env.LOCALAPPDATA;
    executor.sdk = null;
    fetchSpy = jest.spyOn(globalThis, "fetch");
    jest.spyOn(console, "log").mockImplementation(() => undefined);
    jest.spyOn(console, "error").mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    executor.sdk = null;
    if (savedHome === undefined) delete process.env.HOME;
    else process.env.HOME = savedHome;
    if (savedLocalAppData === undefined) delete process.env.LOCALAPPDATA;
    else process.env.LOCALAPPDATA = savedLocalAppData;
    fs.rmSync(sandboxHome, { recursive: true, force: true });
  });

  it("a failed login --accessKey with an expired key keeps the credential already stored", async () => {
    keyStore.writeCredential({ accessKey: "stored-session-key", serverUrl: STORED_SERVER, credentialId: "cred_1" });
    fetchSpy.mockResolvedValueOnce(expiredResponse("2026-12-01T10:00:00.000Z"));

    await expect(loginWithKey("named-key")).rejects.toThrow(/^This access key expired on 2026-12-01 10:00 UTC\./);

    expect(keyStore.readCredential()?.accessKey).toBe("stored-session-key");
    const [url, init] = fetchSpy.mock.calls[0];
    expect(String(url)).toBe(`${STORED_SERVER}/v1/authenticated`);
    expect((init as RequestInit).headers).toMatchObject({ Authorization: "Bearer named-key" });
  });

  it("an expired API key at login says API key even with a browser session stored", async () => {
    keyStore.writeCredential({ accessKey: "stored-session-key", serverUrl: STORED_SERVER, credentialId: "cred_1" });
    fetchSpy.mockResolvedValueOnce(expiredResponse());

    await expect(loginWithKey("aether_sk_live_expired")).rejects.toThrow(
      /^This API key expired\. Create a new key in the dashboard under API Keys/
    );
    expect(keyStore.readCredential()?.accessKey).toBe("stored-session-key");
  });

  it("an unknown key at login still reads Invalid access key. and keeps the stored credential", async () => {
    keyStore.writeCredential({ accessKey: "stored-session-key", serverUrl: STORED_SERVER });
    fetchSpy.mockResolvedValueOnce(jsonResponse(401, { error: "invalid", code: "session_or_key_invalid" }));

    await expect(loginWithKey("unknown-key")).rejects.toThrow(/^Invalid access key\.$/);
    expect(keyStore.readCredential()?.accessKey).toBe("stored-session-key");
  });

  it("a 500 from /v1/authenticated at login rejects and writes nothing", async () => {
    fetchSpy.mockResolvedValueOnce(jsonResponse(500, { error: "Server error" }));

    await expect(loginWithKey("some-key")).rejects.toThrow(/^Invalid access key\.$/);
    expect(keyStore.readCredential()).toBeNull();
  });

  it("login --accessKey without --serverUrl probes the default server and stores the key", async () => {
    fetchSpy.mockResolvedValueOnce(jsonResponse(200, { authenticated: true }));

    await loginWithKey("good-key", null);

    expect(String(fetchSpy.mock.calls[0][0])).toBe("https://api.aetherpush.com/v1/authenticated");
    expect(keyStore.readCredential()).toMatchObject({ accessKey: "good-key", preserveAccessKeyOnLogout: true });
  });

  it("release answered 401 expired stops before upload, clears the stored key and names it with its date", async () => {
    keyStore.writeCredential({ accessKey: "named-key", serverUrl: STORED_SERVER, preserveAccessKeyOnLogout: true });
    const bundle = path.join(sandboxHome, "main.jsbundle");
    fs.writeFileSync(bundle, "console.log(1);");
    fetchSpy.mockResolvedValueOnce(expiredResponse("2026-12-01T10:00:00Z"));

    const error = await executor
      .execute({
        type: cli.CommandType.release,
        appName: "MyApp",
        deploymentName: "Production",
        package: bundle,
        appStoreVersion: "1.0.0",
      })
      .catch((err: unknown) => err);

    expect(error).toBeInstanceOf(AetherError);
    expect(error.message).toMatch(/^This access key expired on 2026-12-01 10:00 UTC\. Create a new one in the dashboard under Account > CLI access keys/);
    expect(error.code).toBe("session_or_key_expired");
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(String(fetchSpy.mock.calls[0][0])).toBe(`${STORED_SERVER}/v1/authenticated`);
    expect(keyStore.readCredential()).toBeNull();
  });
});
