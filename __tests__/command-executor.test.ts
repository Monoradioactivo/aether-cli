jest.mock("../../package.json", () => ({ version: "0.1.0-test" }), { virtual: true });

const mockSdkMethods: Record<string, jest.Mock> = {
  isAuthenticated: jest.fn(),
  addAccessKey: jest.fn(),
  patchAccessKey: jest.fn(),
  getAccessKeys: jest.fn(),
  removeAccessKey: jest.fn(),
  addApp: jest.fn(),
  getApps: jest.fn(),
  removeApp: jest.fn(),
  renameApp: jest.fn(),
  transferApp: jest.fn(),
  createAppTransfer: jest.fn(),
  listAppTransfers: jest.fn(),
  acceptAppTransfer: jest.fn(),
  cancelAppTransfer: jest.fn(),
  addCollaborator: jest.fn(),
  getCollaborators: jest.fn(),
  removeCollaborator: jest.fn(),
  addDeployment: jest.fn(),
  clearDeploymentHistory: jest.fn(),
  deleteRelease: jest.fn(),
  getDeployments: jest.fn(),
  getDeployment: jest.fn(),
  getDeploymentHistory: jest.fn(),
  getDeploymentMetrics: jest.fn(),
  getDeploymentMetricsHistory: jest.fn(),
  removeDeployment: jest.fn(),
  renameDeployment: jest.fn(),
  release: jest.fn(),
  patchRelease: jest.fn(),
  promote: jest.fn(),
  rollback: jest.fn(),
  getSessions: jest.fn(),
  removeSessions: jest.fn(),
  getAccountInfo: jest.fn(),
  getApiKeys: jest.fn(),
  addApiKey: jest.fn(),
  patchApiKey: jest.fn(),
  revokeApiKey: jest.fn(),
};

jest.mock("../script/management-sdk", () => {
  const ctor = jest.fn().mockImplementation(() => mockSdkMethods);
  (ctor as any).prototype = {};
  (ctor as any).AppPermission = { OWNER: "Owner", COLLABORATOR: "Collaborator" };
  return ctor;
});

const mockRunBrowserLogin = jest.fn();
jest.mock("../script/auth/browser-login", () => {
  class UnsupportedServerError extends Error {}
  return {
    UnsupportedServerError,
    runBrowserLogin: (...args: any[]) => mockRunBrowserLogin(...args),
  };
});

jest.mock("../script/commands/debug", () => ({
  __esModule: true,
  default: jest.fn().mockResolvedValue(undefined),
}));

jest.mock("child_process", () => ({
  spawn: jest.fn(),
  execSync: jest.fn(),
}));

const mockPromptGet = jest.fn();
jest.mock("prompt", () => ({
  message: "",
  delimiter: "",
  start: jest.fn(),
  get: (...args: any[]) => mockPromptGet(...args),
}));

import { spawn } from "child_process";
import { EventEmitter } from "events";
import * as crypto from "crypto";
import * as fs from "fs";
import * as jwt from "jsonwebtoken";
import * as os from "os";
import * as path from "path";
import * as cli from "../script/types/cli";
import * as executorMod from "../script/command-executor";
import { AetherError } from "../script/errors";
import * as hashUtils from "../script/hash-utils";
import { CI_ENVIRONMENT_VARIABLES_TO_SCRUB } from "./fixtures/ci-environment";

const realReadFileSync = fs.readFileSync;
const SOURCE_FILE = /\.(ts|js|map)$/;
type ReadOptions = Parameters<typeof fs.readFileSync>[1];

const executor: any = executorMod;

function resetSdkMocks(): void {
  Object.values(mockSdkMethods).forEach((fn) => fn.mockReset());
}

function setConfirmResponse(response: string): void {
  mockPromptGet.mockImplementation((_schema: any, cb: any) => cb(null, { response }));
}

function setLoginCredentials(email: string, password: string): void {
  mockPromptGet.mockImplementation((_schema: any, cb: any) => cb(null, { email, password }));
}

function setRegisterCredentials(email: string, password: string, confirmPassword: string, name = ""): void {
  mockPromptGet.mockImplementation((_schema: any, cb: any) => cb(null, { email, name, password, confirmPassword }));
}

describe("command-executor", () => {
  let readFileSyncSpy: jest.SpyInstance;
  let consoleLogSpy: jest.SpyInstance;
  let consoleErrorSpy: jest.SpyInstance;
  let consoleWarnSpy: jest.SpyInstance;
  let unlinkSyncSpy: jest.SpyInstance;
  let mkdirSyncSpy: jest.SpyInstance;
  let writeFileSyncSpy: jest.SpyInstance;
  let fetchSpy: jest.SpyInstance;

  let savedCiEnv: Record<string, string | undefined>;
  let savedHome: string | undefined;
  let savedLocalAppData: string | undefined;
  let sandboxHome: string;

  beforeEach(() => {
    resetSdkMocks();
    mockPromptGet.mockReset();
    mockRunBrowserLogin.mockReset();

    // The credential store resolves its paths from HOME. The fs spies below
    // cover the calls it makes today, but an implementation that reaches for a
    // different fs call would otherwise write into the developer's real home,
    // which is exactly what happened once.
    sandboxHome = fs.mkdtempSync(path.join(os.tmpdir(), "aether-cli-test-"));
    savedHome = process.env.HOME;
    savedLocalAppData = process.env.LOCALAPPDATA;
    process.env.HOME = sandboxHome;
    delete process.env.LOCALAPPDATA;

    savedCiEnv = {};
    for (const key of CI_ENVIRONMENT_VARIABLES_TO_SCRUB) {
      savedCiEnv[key] = process.env[key];
      delete process.env[key];
    }

    consoleLogSpy = jest.spyOn(console, "log").mockImplementation(() => undefined);
    consoleErrorSpy = jest.spyOn(console, "error").mockImplementation(() => undefined);
    consoleWarnSpy = jest.spyOn(console, "warn").mockImplementation(() => undefined);

    readFileSyncSpy = jest.spyOn(fs, "readFileSync").mockImplementation((filePath: fs.PathOrFileDescriptor, options?: ReadOptions) => {
      if (typeof filePath === "string" && SOURCE_FILE.test(filePath)) {
        return realReadFileSync(filePath, options);
      }
      throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
    });
    unlinkSyncSpy = jest.spyOn(fs, "unlinkSync").mockImplementation(() => undefined);
    mkdirSyncSpy = jest.spyOn(fs, "mkdirSync").mockImplementation(() => undefined as any);
    writeFileSyncSpy = jest.spyOn(fs, "writeFileSync").mockImplementation(() => undefined);
    jest.spyOn(fs, "openSync").mockImplementation(() => 1234 as any);
    jest.spyOn(fs, "closeSync").mockImplementation(() => undefined);
    jest.spyOn(fs, "fchmodSync").mockImplementation(() => undefined);
    jest.spyOn(fs, "chmodSync").mockImplementation(() => undefined);

    fetchSpy = jest.spyOn(globalThis, "fetch" as any);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    executor.sdk = null;

    if (savedHome === undefined) delete process.env.HOME;
    else process.env.HOME = savedHome;
    if (savedLocalAppData === undefined) delete process.env.LOCALAPPDATA;
    else process.env.LOCALAPPDATA = savedLocalAppData;
    fs.rmSync(sandboxHome, { recursive: true, force: true });

    for (const key of CI_ENVIRONMENT_VARIABLES_TO_SCRUB) {
      if (savedCiEnv[key] === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = savedCiEnv[key];
      }
    }
  });

  describe("execute dispatch", () => {
    it("login with a session the server still accepts throws", async () => {
      readFileSyncSpy.mockReturnValue(JSON.stringify({ accessKey: "existing-key" }));
      mockSdkMethods.isAuthenticated.mockResolvedValue(true);
      await expect(executor.execute({ type: cli.CommandType.login, accessKey: null, serverUrl: null })).rejects.toThrow(
        /already logged in/
      );
    });

    it("a stored credential with no server override targets production, not localhost", async () => {
      // Only an explicit --serverUrl is persisted, so an absent one means the
      // default. Falling through to the SDK's own default sends every
      // authenticated command to localhost, which is what happened once.
      readFileSyncSpy.mockReturnValue(JSON.stringify({ accessKey: "stored-key" }));
      executor.sdk = null;
      mockSdkMethods.getAccountInfo.mockResolvedValue({ email: "user@example.com" });

      await executor.execute({ type: cli.CommandType.whoami });

      const AccountManager = require("../script/management-sdk");
      const serverUrl = AccountManager.mock.calls[AccountManager.mock.calls.length - 1][2];
      expect(serverUrl).toBe("https://api.aetherpush.com");
    });

    it("an explicit server override is still honored on later commands", async () => {
      readFileSyncSpy.mockImplementation((filePath: any) => {
        if (String(filePath).endsWith("credentials.json")) {
          return JSON.stringify({ accessKey: "stored-key" });
        }
        return JSON.stringify({ serverUrl: "https://api-staging.aetherpush.com" });
      });
      executor.sdk = null;
      mockSdkMethods.getAccountInfo.mockResolvedValue({ email: "user@example.com" });

      await executor.execute({ type: cli.CommandType.whoami });

      const AccountManager = require("../script/management-sdk");
      const serverUrl = AccountManager.mock.calls[AccountManager.mock.calls.length - 1][2];
      expect(serverUrl).toBe("https://api-staging.aetherpush.com");
    });

    it("default command without sdk and without connectionInfo throws", async () => {
      executor.sdk = null;
      await expect(executor.execute({ type: cli.CommandType.whoami })).rejects.toThrow(/not currently logged in/);
    });

    it("default command uses pre-set sdk (test escape hatch)", async () => {
      executor.sdk = mockSdkMethods;
      mockSdkMethods.getAccountInfo.mockResolvedValue({ email: "user@example.com" });
      await executor.execute({ type: cli.CommandType.whoami });
      expect(mockSdkMethods.getAccountInfo).toHaveBeenCalled();
      expect(consoleLogSpy).toHaveBeenCalledWith("user@example.com");
    });

    it("unknown command type throws", async () => {
      executor.sdk = mockSdkMethods;
      await expect(executor.execute({ type: 99999 })).rejects.toThrow(/Invalid command/);
    });
  });

  describe("dashboard-session hints", () => {
    const SERVER_PARAGRAPH =
      "Creating an access key requires a dashboard login session. If you are already signed in there and still see this, sign out and sign in again.";
    const refused = (): AetherError => new AetherError(SERVER_PARAGRAPH, 403, "req_1", "dashboard_session_required");

    beforeEach(() => {
      executor.sdk = mockSdkMethods;
    });

    it("accessKeyAdd maps dashboard_session_required to the CLI access keys hint", async () => {
      mockSdkMethods.addAccessKey.mockRejectedValue(refused());
      await expect(executor.execute({ type: cli.CommandType.accessKeyAdd, name: "ci" })).rejects.toThrow(
        "Access keys are created in the dashboard under Account > CLI access keys, not from the CLI."
      );
    });

    it("accessKeyPatch --ttl maps to the revoke-and-recreate hint", async () => {
      mockSdkMethods.patchAccessKey.mockRejectedValue(refused());
      await expect(executor.execute({ type: cli.CommandType.accessKeyPatch, oldName: "ci", ttl: 604800000 })).rejects.toThrow(
        "An access key's lifetime cannot be changed from the CLI, so nothing was updated: revoke the key and create a new one in the dashboard under Account > CLI access keys."
      );
    });

    it("accessKeyPatch --name without --ttl keeps the server message even with the code", async () => {
      mockSdkMethods.patchAccessKey.mockRejectedValue(refused());
      await expect(executor.execute({ type: cli.CommandType.accessKeyPatch, oldName: "ci", newName: "ci-old" })).rejects.toThrow(
        SERVER_PARAGRAPH
      );
    });

    it("apiKeyAdd maps to the API Keys hint", async () => {
      mockSdkMethods.addApiKey.mockRejectedValue(refused());
      await expect(executor.execute({ type: cli.CommandType.apiKeyAdd, name: "ci", scopes: ["read"] })).rejects.toThrow(
        "API keys are created in the dashboard under API Keys, not from the CLI."
      );
    });

    const API_KEY_PATCH_HINT =
      "An API key's expiration cannot be changed and its scopes cannot be widened, so nothing was updated: create a new key with the settings you need in the dashboard under API Keys and revoke this one.";

    it("apiKeyPatch --ttl maps to the API Keys hint", async () => {
      mockSdkMethods.patchApiKey.mockRejectedValue(refused());
      await expect(executor.execute({ type: cli.CommandType.apiKeyPatch, id: "uuid-1", ttl: 31536000000 })).rejects.toThrow(
        API_KEY_PATCH_HINT
      );
    });

    it("apiKeyPatch --scopes maps to the API Keys hint", async () => {
      mockSdkMethods.patchApiKey.mockRejectedValue(refused());
      await expect(executor.execute({ type: cli.CommandType.apiKeyPatch, id: "uuid-1", scopes: ["deploy", "apps"] })).rejects.toThrow(
        API_KEY_PATCH_HINT
      );
    });

    it("apiKeyPatch --name without --ttl or --scopes keeps the server message even with the code", async () => {
      mockSdkMethods.patchApiKey.mockRejectedValue(refused());
      await expect(executor.execute({ type: cli.CommandType.apiKeyPatch, id: "uuid-1", newName: "renamed" })).rejects.toThrow(
        SERVER_PARAGRAPH
      );
    });

    it("the mapped error keeps statusCode, requestId and code", async () => {
      mockSdkMethods.addAccessKey.mockRejectedValue(refused());
      try {
        await executor.execute({ type: cli.CommandType.accessKeyAdd, name: "ci" });
        fail("expected to throw");
      } catch (err: any) {
        expect(err).toBeInstanceOf(AetherError);
        expect(err.statusCode).toBe(403);
        expect(err.requestId).toBe("req_1");
        expect(err.code).toBe("dashboard_session_required");
        expect(err.message).not.toContain("sign out");
      }
    });

    it("a mapped command without the code keeps the server message", async () => {
      mockSdkMethods.addAccessKey.mockRejectedValue(new AetherError("Server says no", 403, "req_2"));
      await expect(executor.execute({ type: cli.CommandType.accessKeyAdd, name: "ci" })).rejects.toThrow("Server says no");
    });

    it("an unmapped command with the code keeps the server message", async () => {
      mockSdkMethods.getAccessKeys.mockRejectedValue(refused());
      await expect(executor.execute({ type: cli.CommandType.accessKeyList, format: "table" })).rejects.toThrow(SERVER_PARAGRAPH);
    });
  });

  describe("expired credential messages", () => {
    const EXPIRES_AT = Date.UTC(2026, 11, 1, 10, 0);
    const expired = (expiresAt?: number): AetherError =>
      new AetherError("server text that says run aether login", 401, "req_x", "session_or_key_expired", undefined, expiresAt);

    function storeCredential(credential: Record<string, unknown>): void {
      readFileSyncSpy.mockImplementation((filePath: fs.PathOrFileDescriptor, options?: ReadOptions) => {
        if (typeof filePath === "string" && SOURCE_FILE.test(filePath)) {
          return realReadFileSync(filePath, options);
        }
        return JSON.stringify(credential);
      });
    }

    it("login --accessKey with an expired access key names the key kind, the date and the replacement, and writes nothing", async () => {
      mockSdkMethods.isAuthenticated.mockRejectedValue(expired(EXPIRES_AT));
      await expect(executor.execute({ type: cli.CommandType.login, accessKey: "named-key", serverUrl: null })).rejects.toThrow(
        "This access key expired on 2026-12-01 10:00 UTC. Create a new one in the dashboard under Account > CLI access keys, then log in with it (`aether login --accessKey=<new key>`) and replace the old key wherever it is stored, such as your CI secret."
      );
      expect(mockSdkMethods.isAuthenticated).toHaveBeenCalledWith(true);
      expect(writeFileSyncSpy).not.toHaveBeenCalled();
    });

    it("login --accessKey with an expired API key says API key, and says expired without a date when the server sends none", async () => {
      mockSdkMethods.isAuthenticated.mockRejectedValue(expired());
      await expect(
        executor.execute({ type: cli.CommandType.login, accessKey: "aether_sk_live_abc", serverUrl: null })
      ).rejects.toThrow(
        "This API key expired. Create a new key in the dashboard under API Keys, then replace the old key wherever it is stored, such as your CI secret."
      );
    });

    it("login --accessKey keeps Invalid access key. for a 401 that is not session_or_key_expired", async () => {
      mockSdkMethods.isAuthenticated.mockRejectedValue(new AetherError("invalid", 401, "req_y", "session_or_key_invalid"));
      await expect(executor.execute({ type: cli.CommandType.login, accessKey: "unknown-key", serverUrl: null })).rejects.toThrow(
        /^Invalid access key\.$/
      );
      expect(writeFileSyncSpy).not.toHaveBeenCalled();
    });

    it("login --accessKey with an expired API key says API key even when a browser session is stored", async () => {
      storeCredential({ accessKey: "stored-session", credentialId: "cred_1" });
      mockSdkMethods.isAuthenticated.mockRejectedValue(expired());
      await expect(
        executor.execute({ type: cli.CommandType.login, accessKey: "aether_sk_live_abc", serverUrl: null })
      ).rejects.toThrow(/^This API key expired\./);
    });

    it("another command with no stored credential gets the generic expired text with the date", async () => {
      executor.sdk = mockSdkMethods;
      mockSdkMethods.getAccountInfo.mockRejectedValue(expired(EXPIRES_AT));
      const error = await executor.execute({ type: cli.CommandType.whoami }).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(AetherError);
      expect(error.message).toBe(
        "The access key or API key in use expired on 2026-12-01 10:00 UTC. Create a new one in the dashboard and log in with it, or run `aether login` to sign in again."
      );
      expect(error.statusCode).toBe(401);
      expect(error.code).toBe("session_or_key_expired");
      expect(error.requestId).toBe("req_x");
    });

    it.each([
      [{ accessKey: "aether_sk_live_abc", preserveAccessKeyOnLogout: true }, /^This API key expired\./],
      [{ accessKey: "named-key", preserveAccessKeyOnLogout: true }, /^This access key expired\./],
      [{ accessKey: "session-key", credentialId: "cred_1" }, /^Your login session expired\. Run `aether login` to sign in again\.$/],
      [{ accessKey: "password-session-key" }, /^Your login session expired\./],
    ])("another command words the expired text from the stored credential %j", async (credential, expected) => {
      storeCredential(credential);
      executor.sdk = mockSdkMethods;
      mockSdkMethods.getAccountInfo.mockRejectedValue(expired());
      await expect(executor.execute({ type: cli.CommandType.whoami })).rejects.toThrow(expected);
    });

    it("leaves a 401 with another code untouched", async () => {
      executor.sdk = mockSdkMethods;
      mockSdkMethods.getAccountInfo.mockRejectedValue(new AetherError("server invalid text", 401, "req_z", "session_or_key_invalid"));
      await expect(executor.execute({ type: cli.CommandType.whoami })).rejects.toThrow(/^server invalid text$/);
    });
  });

  describe("access-key commands", () => {
    beforeEach(() => {
      executor.sdk = mockSdkMethods;
    });

    it("accessKeyAdd calls sdk.addAccessKey and logs the key", async () => {
      mockSdkMethods.addAccessKey.mockResolvedValue({ name: "raw-key-secret-value" });
      await executor.execute({
        type: cli.CommandType.accessKeyAdd,
        name: "VSTS",
        ttl: 60 * 86400 * 1000,
      });
      expect(mockSdkMethods.addAccessKey).toHaveBeenCalledWith("VSTS", 60 * 86400 * 1000);
      expect(consoleLogSpy).toHaveBeenCalledWith(expect.stringContaining("raw-key-secret-value"));
    });

    it("accessKeyPatch with only --name renames", async () => {
      mockSdkMethods.patchAccessKey.mockResolvedValue({ expires: Date.now() + 100000 });
      await executor.execute({
        type: cli.CommandType.accessKeyPatch,
        oldName: "Old",
        newName: "New",
        ttl: null,
      });
      expect(mockSdkMethods.patchAccessKey).toHaveBeenCalledWith("Old", "New", null);
    });

    it("accessKeyPatch with both name and ttl updates both", async () => {
      mockSdkMethods.patchAccessKey.mockResolvedValue({ expires: Date.now() + 100000 });
      await executor.execute({
        type: cli.CommandType.accessKeyPatch,
        oldName: "Old",
        newName: "New",
        ttl: 5 * 60 * 1000,
      });
      expect(mockSdkMethods.patchAccessKey).toHaveBeenCalledWith("Old", "New", 5 * 60 * 1000);
    });

    it("accessKeyPatch with neither field throws", async () => {
      await expect(
        executor.execute({
          type: cli.CommandType.accessKeyPatch,
          oldName: "Old",
          newName: undefined,
          ttl: undefined,
        })
      ).rejects.toThrow(/new name and\/or TTL must be provided/);
    });

    it("accessKeyList calls sdk.getAccessKeys", async () => {
      mockSdkMethods.getAccessKeys.mockResolvedValue([]);
      await executor.execute({
        type: cli.CommandType.accessKeyList,
        format: "json",
      });
      expect(mockSdkMethods.getAccessKeys).toHaveBeenCalled();
    });

    it("accessKeyRemove confirmed proceeds with removal", async () => {
      setConfirmResponse("y");
      mockSdkMethods.removeAccessKey.mockResolvedValue(undefined);
      await executor.execute({
        type: cli.CommandType.accessKeyRemove,
        accessKey: "MyKey",
      });
      expect(mockSdkMethods.removeAccessKey).toHaveBeenCalledWith("MyKey");
    });

    it("accessKeyRemove cancelled does not call SDK", async () => {
      setConfirmResponse("n");
      await executor.execute({
        type: cli.CommandType.accessKeyRemove,
        accessKey: "MyKey",
      });
      expect(mockSdkMethods.removeAccessKey).not.toHaveBeenCalled();
      expect(consoleLogSpy).toHaveBeenCalledWith("Access key removal cancelled.");
    });
  });

  describe("api-key commands", () => {
    beforeEach(() => {
      executor.sdk = mockSdkMethods;
    });

    it("apiKeyAdd with invalid scope throws before calling SDK", async () => {
      await expect(
        executor.execute({
          type: cli.CommandType.apiKeyAdd,
          name: "ci",
          scopes: ["deploy", "invalid"],
        })
      ).rejects.toThrow(/Invalid scope/);
      expect(mockSdkMethods.addApiKey).not.toHaveBeenCalled();
    });

    it("apiKeyAdd with empty scopes throws", async () => {
      await expect(
        executor.execute({
          type: cli.CommandType.apiKeyAdd,
          name: "ci",
          scopes: [],
        })
      ).rejects.toThrow(/At least one scope/);
      expect(mockSdkMethods.addApiKey).not.toHaveBeenCalled();
    });

    it("apiKeyAdd without ttl omits expires_at from the SDK request", async () => {
      mockSdkMethods.addApiKey.mockResolvedValue({
        id: "uuid-1",
        key: "aether_sk_live_RAW_SECRET",
        name: "ci",
        scopes: ["deploy", "read"],
        expires_at: null,
      });
      await executor.execute({
        type: cli.CommandType.apiKeyAdd,
        name: "ci",
        scopes: ["deploy", "read"],
      });
      expect(mockSdkMethods.addApiKey).toHaveBeenCalledWith({
        name: "ci",
        scopes: ["deploy", "read"],
      });
      expect(consoleLogSpy).toHaveBeenCalledWith(expect.stringContaining("aether_sk_live_RAW_SECRET"));
    });

    it("apiKeyAdd with ttl translates to ISO expires_at", async () => {
      const realNow = Date.now;
      Date.now = () => 1700000000000;
      try {
        mockSdkMethods.addApiKey.mockResolvedValue({
          id: "uuid-1",
          key: "key",
          name: "ci",
          scopes: ["deploy"],
          expires_at: "2023-12-04T08:13:20.000Z",
        });
        await executor.execute({
          type: cli.CommandType.apiKeyAdd,
          name: "ci",
          scopes: ["deploy"],
          ttl: 86400000,
        });
        expect(mockSdkMethods.addApiKey).toHaveBeenCalledWith({
          name: "ci",
          scopes: ["deploy"],
          expires_at: new Date(1700000000000 + 86400000).toISOString(),
        });
      } finally {
        Date.now = realNow;
      }
    });

    it("apiKeyList passes includeRevoked to the SDK", async () => {
      mockSdkMethods.getApiKeys.mockResolvedValue([]);
      await executor.execute({
        type: cli.CommandType.apiKeyList,
        format: "json",
        includeRevoked: true,
      });
      expect(mockSdkMethods.getApiKeys).toHaveBeenCalledWith(true);
    });

    it("apiKeyList rejects invalid format", async () => {
      await expect(
        executor.execute({
          type: cli.CommandType.apiKeyList,
          format: "yaml",
          includeRevoked: false,
        })
      ).rejects.toThrow(/Invalid format/);
    });

    it("apiKeyPatch with no fields throws", async () => {
      await expect(
        executor.execute({
          type: cli.CommandType.apiKeyPatch,
          id: "uuid-abc",
        })
      ).rejects.toThrow(/At least one of --name, --scopes, or --ttl/);
      expect(mockSdkMethods.patchApiKey).not.toHaveBeenCalled();
    });

    it("apiKeyPatch with only --name sends only name to SDK", async () => {
      mockSdkMethods.patchApiKey.mockResolvedValue({ id: "uuid-abc", name: "renamed" });
      await executor.execute({
        type: cli.CommandType.apiKeyPatch,
        id: "uuid-abc",
        newName: "renamed",
      });
      expect(mockSdkMethods.patchApiKey).toHaveBeenCalledWith("uuid-abc", { name: "renamed" });
    });

    it("apiKeyPatch with invalid scope throws before calling SDK", async () => {
      await expect(
        executor.execute({
          type: cli.CommandType.apiKeyPatch,
          id: "uuid-abc",
          scopes: ["bogus"],
        })
      ).rejects.toThrow(/Invalid scope/);
      expect(mockSdkMethods.patchApiKey).not.toHaveBeenCalled();
    });

    it("apiKeyPatch with all fields builds the full update", async () => {
      const realNow = Date.now;
      Date.now = () => 1700000000000;
      try {
        mockSdkMethods.patchApiKey.mockResolvedValue({ id: "uuid-abc", name: "renamed" });
        await executor.execute({
          type: cli.CommandType.apiKeyPatch,
          id: "uuid-abc",
          newName: "renamed",
          scopes: ["deploy", "read"],
          ttl: 3600000,
        });
        expect(mockSdkMethods.patchApiKey).toHaveBeenCalledWith("uuid-abc", {
          name: "renamed",
          scopes: ["deploy", "read"],
          expires_at: new Date(1700000000000 + 3600000).toISOString(),
        });
      } finally {
        Date.now = realNow;
      }
    });

    it("apiKeyRemove confirmed calls sdk.revokeApiKey", async () => {
      setConfirmResponse("y");
      mockSdkMethods.revokeApiKey.mockResolvedValue({
        id: "uuid-abc",
        revoked_at: "2025-01-01T00:00:00Z",
      });
      await executor.execute({
        type: cli.CommandType.apiKeyRemove,
        id: "uuid-abc",
      });
      expect(mockSdkMethods.revokeApiKey).toHaveBeenCalledWith("uuid-abc");
    });

    it("apiKeyRemove cancelled does not call SDK", async () => {
      setConfirmResponse("n");
      await executor.execute({
        type: cli.CommandType.apiKeyRemove,
        id: "uuid-abc",
      });
      expect(mockSdkMethods.revokeApiKey).not.toHaveBeenCalled();
      expect(consoleLogSpy).toHaveBeenCalledWith("API key revocation cancelled.");
    });
  });

  describe("app commands", () => {
    beforeEach(() => {
      executor.sdk = mockSdkMethods;
    });

    it("appAdd creates app and lists its deployments", async () => {
      mockSdkMethods.addApp.mockResolvedValue({ name: "MyApp" });
      mockSdkMethods.getDeployments.mockResolvedValue([
        { name: "Production", key: "key-prod" },
        { name: "Staging", key: "key-stage" },
      ]);
      await executor.execute({ type: cli.CommandType.appAdd, appName: "MyApp" });
      expect(mockSdkMethods.addApp).toHaveBeenCalledWith("MyApp");
      expect(mockSdkMethods.getDeployments).toHaveBeenCalledWith("MyApp");
    });

    it("appList rejects invalid format", async () => {
      await expect(executor.execute({ type: cli.CommandType.appList, format: "xml" })).rejects.toThrow(/Invalid format/);
    });

    it("appList json fetches apps and prints", async () => {
      mockSdkMethods.getApps.mockResolvedValue([{ name: "App1", deployments: ["Production", "Staging"] }]);
      await executor.execute({ type: cli.CommandType.appList, format: "json" });
      expect(mockSdkMethods.getApps).toHaveBeenCalled();
    });

    it("appRemove confirmed deletes the app", async () => {
      setConfirmResponse("y");
      mockSdkMethods.removeApp.mockResolvedValue(undefined);
      await executor.execute({ type: cli.CommandType.appRemove, appName: "MyApp" });
      expect(mockSdkMethods.removeApp).toHaveBeenCalledWith("MyApp");
    });

    it("appRemove cancelled skips deletion", async () => {
      setConfirmResponse("n");
      await executor.execute({ type: cli.CommandType.appRemove, appName: "MyApp" });
      expect(mockSdkMethods.removeApp).not.toHaveBeenCalled();
    });

    it("appRename calls sdk.renameApp", async () => {
      mockSdkMethods.renameApp.mockResolvedValue(undefined);
      await executor.execute({
        type: cli.CommandType.appRename,
        currentAppName: "Old",
        newAppName: "New",
      });
      expect(mockSdkMethods.renameApp).toHaveBeenCalledWith("Old", "New");
    });

    it("appTransfer with invalid email throws before confirm", async () => {
      await expect(
        executor.execute({
          type: cli.CommandType.appTransfer,
          appName: "MyApp",
          email: "not-an-email",
        })
      ).rejects.toThrow(/invalid e-mail/);
      expect(mockSdkMethods.transferApp).not.toHaveBeenCalled();
    });

    it("appTransfer with valid email and confirmation transfers", async () => {
      setConfirmResponse("y");
      mockSdkMethods.transferApp.mockResolvedValue(undefined);
      await executor.execute({
        type: cli.CommandType.appTransfer,
        appName: "MyApp",
        email: "new-owner@example.com",
      });
      expect(mockSdkMethods.transferApp).toHaveBeenCalledWith("MyApp", "new-owner@example.com");
    });

    it("appTransferCreate prints transfer id and warnings without calling transferApp", async () => {
      mockSdkMethods.createAppTransfer.mockResolvedValue({
        transfer: { id: "22222222-2222-2222-2222-222222222222" },
        warnings: { quotaExceeded: true, nameConflict: false },
      });
      const logSpy = jest.spyOn(executor, "log").mockImplementation(() => undefined);
      await executor.execute({
        type: cli.CommandType.appTransferCreate,
        appName: "MyApp",
        email: "other@example.com",
        force: true,
      });
      expect(mockSdkMethods.createAppTransfer).toHaveBeenCalledWith("MyApp", "other@example.com", undefined, undefined);
      expect(mockSdkMethods.transferApp).not.toHaveBeenCalled();
      expect(logSpy.mock.calls.some((call) => String(call[0]).includes("22222222-2222-2222-2222-222222222222"))).toBe(true);
      expect(logSpy.mock.calls.some((call) => String(call[0]).includes("No email is sent"))).toBe(true);
      expect(logSpy.mock.calls.some((call) => String(call[0]).includes("quota"))).toBe(true);
      logSpy.mockRestore();
    });

    describe("appTransferCreate step-up", () => {
      const CREATED = {
        transfer: { id: "22222222-2222-2222-2222-222222222222" },
        warnings: { quotaExceeded: false, nameConflict: false },
      };
      const stepUpRefusal = (): AetherError =>
        new AetherError("Confirm a second factor you already have before transferring this app.", 401, "req_su", "step_up_required");
      const throttled = (): AetherError =>
        new AetherError("Too many failed step-up attempts. Please try again later.", 429, "req_tm", "too_many_mfa_attempts");
      const create = (extra: Record<string, unknown> = {}) =>
        executor.execute({
          type: cli.CommandType.appTransferCreate,
          appName: "MyApp",
          email: "other@example.com",
          force: true,
          ...extra,
        });
      const setTotpAnswer = (totp: string): void => {
        mockPromptGet.mockImplementation((_schema: any, cb: any) => cb(null, { totp }));
      };

      let stdinTty: PropertyDescriptor | undefined;

      const setStdinTty = (value: boolean | undefined): void => {
        Object.defineProperty(process.stdin, "isTTY", { value, configurable: true, writable: true });
      };

      beforeEach(() => {
        stdinTty = Object.getOwnPropertyDescriptor(process.stdin, "isTTY");
        setStdinTty(true);
      });

      afterEach(() => {
        if (stdinTty) {
          Object.defineProperty(process.stdin, "isTTY", stdinTty);
        } else {
          delete (process.stdin as any).isTTY;
        }
      });

      it("sends --totp with the first request, whitespace removed", async () => {
        mockSdkMethods.createAppTransfer.mockResolvedValue(CREATED);
        await create({ totp: " 012 345 " });
        expect(mockSdkMethods.createAppTransfer).toHaveBeenCalledTimes(1);
        expect(mockSdkMethods.createAppTransfer).toHaveBeenCalledWith("MyApp", "other@example.com", "012345", undefined);
        expect(mockPromptGet).not.toHaveBeenCalled();
      });

      it("refuses a --totp that is not six digits before any request", async () => {
        await expect(create({ totp: "12345" })).rejects.toThrow(/six digits/);
        expect(mockSdkMethods.createAppTransfer).not.toHaveBeenCalled();
      });

      it("prompts once after step_up_required and retries with the entered code", async () => {
        mockSdkMethods.createAppTransfer.mockRejectedValueOnce(stepUpRefusal()).mockResolvedValueOnce(CREATED);
        setTotpAnswer("654321");
        await create();
        expect(mockPromptGet).toHaveBeenCalledTimes(1);
        expect(mockSdkMethods.createAppTransfer.mock.calls).toEqual([
          ["MyApp", "other@example.com", undefined],
          ["MyApp", "other@example.com", "654321"],
        ]);
        expect(consoleLogSpy.mock.calls.some((call) => String(call[0]).includes(CREATED.transfer.id))).toBe(true);
      });

      it("prompts after a refused --totp and retries once with the new code", async () => {
        mockSdkMethods.createAppTransfer.mockRejectedValueOnce(stepUpRefusal()).mockResolvedValueOnce(CREATED);
        setTotpAnswer("222222");
        await create({ totp: "111111" });
        expect(mockSdkMethods.createAppTransfer.mock.calls.map((call) => call[2])).toEqual(["111111", "222222"]);
      });

      it("stops after the retry is refused, without a third request", async () => {
        mockSdkMethods.createAppTransfer.mockRejectedValue(stepUpRefusal());
        setTotpAnswer("654321");
        const error = await create().catch((err: unknown) => err);
        expect(error).toBeInstanceOf(AetherError);
        expect(error.message).toMatch(/not accepted, so no transfer was created/);
        expect(error.message).toMatch(/only uses passkeys has to create the transfer from the dashboard/);
        expect(error.code).toBe("step_up_required");
        expect(mockSdkMethods.createAppTransfer).toHaveBeenCalledTimes(2);
        expect(mockPromptGet).toHaveBeenCalledTimes(1);
      });

      it("sends a passkey-only owner to the dashboard when the prompt is left empty", async () => {
        mockSdkMethods.createAppTransfer.mockRejectedValueOnce(stepUpRefusal());
        setTotpAnswer("   ");
        await expect(create()).rejects.toThrow(
          /No code was entered.*only uses passkeys has to create the transfer from the dashboard/
        );
        expect(mockSdkMethods.createAppTransfer).toHaveBeenCalledTimes(1);
      });

      it("fails instead of exiting quietly when the prompt closes without an answer", async () => {
        mockSdkMethods.createAppTransfer.mockRejectedValueOnce(stepUpRefusal());
        mockPromptGet.mockImplementation(() => undefined);
        const listenersBefore = process.listenerCount("beforeExit");
        const pending = create();
        await new Promise((resolve) => setImmediate(resolve));
        expect(mockPromptGet).toHaveBeenCalledTimes(1);
        expect(process.listenerCount("beforeExit")).toBe(listenersBefore + 1);
        process.emit("beforeExit", 0);
        await expect(pending).rejects.toThrow(/prompt closed before a code was entered, so no transfer was created/);
        expect(mockSdkMethods.createAppTransfer).toHaveBeenCalledTimes(1);
        expect(process.listenerCount("beforeExit")).toBe(listenersBefore);
      });

      it("stops listening for exit once the prompt is answered", async () => {
        mockSdkMethods.createAppTransfer.mockRejectedValueOnce(stepUpRefusal()).mockResolvedValueOnce(CREATED);
        setTotpAnswer("654321");
        const listenersBefore = process.listenerCount("beforeExit");
        await create();
        expect(process.listenerCount("beforeExit")).toBe(listenersBefore);
      });

      it("refuses a mistyped answer at the prompt without a second request", async () => {
        mockSdkMethods.createAppTransfer.mockRejectedValueOnce(stepUpRefusal());
        setTotpAnswer("12 34");
        await expect(create()).rejects.toThrow(/six digits/);
        expect(mockSdkMethods.createAppTransfer).toHaveBeenCalledTimes(1);
      });

      it("names --totp and the dashboard in non-interactive mode, without prompting", async () => {
        mockSdkMethods.createAppTransfer.mockRejectedValueOnce(stepUpRefusal());
        const error = await create({ nonInteractive: true }).catch((err: unknown) => err);
        expect(error.message).toMatch(/Re-run with --totp <code>/);
        expect(error.message).toMatch(/only uses passkeys has to create the transfer from the dashboard/);
        expect(error.statusCode).toBe(401);
        expect(error.requestId).toBe("req_su");
        expect(mockPromptGet).not.toHaveBeenCalled();
        expect(mockSdkMethods.createAppTransfer).toHaveBeenCalledTimes(1);
      });

      it("asks for a new code when a --totp is refused in non-interactive mode", async () => {
        mockSdkMethods.createAppTransfer.mockRejectedValueOnce(stepUpRefusal());
        await expect(create({ nonInteractive: true, totp: "111111" })).rejects.toThrow(/re-run with --totp and the next code/);
        expect(mockPromptGet).not.toHaveBeenCalled();
      });

      it("does not prompt when stdin is not a terminal", async () => {
        setStdinTty(undefined);
        mockSdkMethods.createAppTransfer.mockRejectedValueOnce(stepUpRefusal());
        await expect(create({ nonInteractive: false })).rejects.toThrow(/Re-run with --totp <code>/);
        expect(mockPromptGet).not.toHaveBeenCalled();
      });

      it("surfaces too_many_mfa_attempts as is, without prompting", async () => {
        mockSdkMethods.createAppTransfer.mockRejectedValueOnce(throttled());
        const error = await create({ totp: "111111" }).catch((err: unknown) => err);
        expect(error.statusCode).toBe(429);
        expect(error.code).toBe("too_many_mfa_attempts");
        expect(error.message).toBe("Too many failed step-up attempts. Please try again later.");
        expect(mockPromptGet).not.toHaveBeenCalled();
        expect(mockSdkMethods.createAppTransfer).toHaveBeenCalledTimes(1);
      });

      it("surfaces too_many_mfa_attempts on the retry as is", async () => {
        mockSdkMethods.createAppTransfer.mockRejectedValueOnce(stepUpRefusal()).mockRejectedValueOnce(throttled());
        setTotpAnswer("654321");
        await expect(create()).rejects.toMatchObject({ statusCode: 429, code: "too_many_mfa_attempts" });
        expect(mockSdkMethods.createAppTransfer).toHaveBeenCalledTimes(2);
      });

      it("carries the custom hostname acknowledgement on the first request and on the step-up retry", async () => {
        mockSdkMethods.createAppTransfer.mockRejectedValueOnce(stepUpRefusal()).mockResolvedValueOnce(CREATED);
        setTotpAnswer("654321");
        await create({ acknowledgeCustomHostnames: true });
        expect(mockSdkMethods.createAppTransfer.mock.calls).toEqual([
          ["MyApp", "other@example.com", undefined, true],
          ["MyApp", "other@example.com", "654321", true],
        ]);
      });

      it.each([
        ["the first request", 0],
        ["the step-up retry", 1],
      ])("names --acknowledge-custom-hostnames when %s is refused over a custom hostname", async (_label, stepUpRefusals) => {
        if (stepUpRefusals === 1) {
          mockSdkMethods.createAppTransfer.mockRejectedValueOnce(stepUpRefusal());
        }
        mockSdkMethods.createAppTransfer.mockRejectedValueOnce(
          new AetherError("Send 'acknowledgeCustomHostnames': true to continue.", 409, "req_ch", "transfer_custom_hostnames_unacknowledged")
        );
        setTotpAnswer("654321");
        const error = await create().catch((err: unknown) => err);
        expect(error).toBeInstanceOf(AetherError);
        expect(error.message).toMatch(/No transfer was created.*stop getting them once the transfer is accepted.*--acknowledge-custom-hostnames/);
        expect(error.message).not.toMatch(/acknowledgeCustomHostnames/);
        expect(error).toMatchObject({ statusCode: 409, requestId: "req_ch", code: "transfer_custom_hostnames_unacknowledged" });
        expect(mockSdkMethods.createAppTransfer).toHaveBeenCalledTimes(stepUpRefusals + 1);
      });
    });

    it("appTransferList calls listAppTransfers", async () => {
      mockSdkMethods.listAppTransfers.mockResolvedValue({ inbound: [], outbound: [] });
      await executor.execute({
        type: cli.CommandType.appTransferList,
        format: "json",
      });
      expect(mockSdkMethods.listAppTransfers).toHaveBeenCalled();
    });

    it("appTransferAccept with force accepts by id", async () => {
      mockSdkMethods.acceptAppTransfer.mockResolvedValue(undefined);
      await executor.execute({
        type: cli.CommandType.appTransferAccept,
        transferId: "22222222-2222-2222-2222-222222222222",
        force: true,
      });
      expect(mockSdkMethods.acceptAppTransfer).toHaveBeenCalledWith("22222222-2222-2222-2222-222222222222");
    });

    it("appTransferCancel with force cancels by id", async () => {
      mockSdkMethods.cancelAppTransfer.mockResolvedValue(undefined);
      await executor.execute({
        type: cli.CommandType.appTransferCancel,
        transferId: "33333333-3333-3333-3333-333333333333",
        force: true,
      });
      expect(mockSdkMethods.cancelAppTransfer).toHaveBeenCalledWith("33333333-3333-3333-3333-333333333333");
    });

    it("appTransferList session 403 gets login hint", async () => {
      const { AetherError } = require("../script/errors");
      mockSdkMethods.listAppTransfers.mockRejectedValue(
        new AetherError(
          "This operation requires a login session. API keys and named access keys cannot access it.",
          403
        )
      );
      await expect(
        executor.execute({
          type: cli.CommandType.appTransferList,
          format: "table",
        })
      ).rejects.toThrow(/aether login/);
    });
  });

  describe("deployment commands", () => {
    beforeEach(() => {
      executor.sdk = mockSdkMethods;
    });

    it("deploymentAdd calls sdk.addDeployment with optional key", async () => {
      mockSdkMethods.addDeployment.mockResolvedValue({ name: "Prod", key: "abc" });
      await executor.execute({
        type: cli.CommandType.deploymentAdd,
        appName: "MyApp",
        deploymentName: "Prod",
        key: "predefined-123",
      });
      expect(mockSdkMethods.addDeployment).toHaveBeenCalledWith("MyApp", "Prod", "predefined-123");
    });

    it("deploymentList without showPackage skips metrics fetch", async () => {
      mockSdkMethods.getDeployments.mockResolvedValue([{ name: "Prod", key: "k1" }]);
      await executor.deploymentList(
        {
          type: cli.CommandType.deploymentList,
          appName: "MyApp",
          format: "json",
          displayKeys: true,
        },
        false
      );
      expect(mockSdkMethods.getDeployments).toHaveBeenCalledWith("MyApp");
      expect(mockSdkMethods.getDeploymentMetrics).not.toHaveBeenCalled();
    });

    it("deploymentList with showPackage fetches metrics for deployments with packages", async () => {
      mockSdkMethods.getDeployments.mockResolvedValue([
        {
          name: "Prod",
          key: "k1",
          package: { label: "v1", appVersion: "1.0.0", isMandatory: false },
        },
        { name: "Staging", key: "k2" },
      ]);
      mockSdkMethods.getDeploymentMetrics.mockResolvedValue({
        v1: { active: 100, downloaded: 110, failed: 0, installed: 110 },
      });
      await executor.execute({
        type: cli.CommandType.deploymentList,
        appName: "MyApp",
        format: "table",
        displayKeys: false,
      });
      expect(mockSdkMethods.getDeploymentMetrics).toHaveBeenCalledTimes(1);
      expect(mockSdkMethods.getDeploymentMetrics).toHaveBeenCalledWith("MyApp", "Prod");
    });

    it("deploymentRemove confirmed removes the deployment", async () => {
      setConfirmResponse("y");
      mockSdkMethods.removeDeployment.mockResolvedValue(undefined);
      await executor.execute({
        type: cli.CommandType.deploymentRemove,
        appName: "MyApp",
        deploymentName: "Prod",
      });
      expect(mockSdkMethods.removeDeployment).toHaveBeenCalledWith("MyApp", "Prod");
    });

    it("deploymentRename calls sdk.renameDeployment", async () => {
      mockSdkMethods.renameDeployment.mockResolvedValue(undefined);
      await executor.execute({
        type: cli.CommandType.deploymentRename,
        appName: "MyApp",
        currentDeploymentName: "Old",
        newDeploymentName: "New",
      });
      expect(mockSdkMethods.renameDeployment).toHaveBeenCalledWith("MyApp", "Old", "New");
    });

    it("deploymentHistoryClear confirmed clears history", async () => {
      setConfirmResponse("y");
      mockSdkMethods.clearDeploymentHistory.mockResolvedValue(undefined);
      await executor.execute({
        type: cli.CommandType.deploymentHistoryClear,
        appName: "MyApp",
        deploymentName: "Prod",
      });
      expect(mockSdkMethods.clearDeploymentHistory).toHaveBeenCalledWith("MyApp", "Prod");
    });

    describe("deploymentReleaseDelete", () => {
      const deleteCommand = (overrides: object = {}): object => ({
        type: cli.CommandType.deploymentReleaseDelete,
        appName: "MyApp",
        deploymentName: "Prod",
        label: "v4",
        ...overrides,
      });

      it("asks for confirmation, deletes the release and names it", async () => {
        setConfirmResponse("y");
        mockSdkMethods.deleteRelease.mockResolvedValue(undefined);
        await executor.execute(deleteCommand());
        expect(mockPromptGet).toHaveBeenCalledTimes(1);
        const schema = mockPromptGet.mock.calls[0][0];
        expect(schema.properties.response.description).toContain(
          'Permanently delete release "v4" from the "Prod" deployment of the "MyApp" app?'
        );
        expect(mockSdkMethods.deleteRelease).toHaveBeenCalledWith("MyApp", "Prod", "v4");
        expect(consoleLogSpy).toHaveBeenCalledWith('Successfully deleted release "v4" from the "Prod" deployment of the "MyApp" app.');
      });

      it("deletes nothing when the prompt is declined", async () => {
        setConfirmResponse("n");
        await executor.execute(deleteCommand());
        expect(mockSdkMethods.deleteRelease).not.toHaveBeenCalled();
        expect(consoleLogSpy).toHaveBeenCalledWith("Release deletion cancelled.");
      });

      it("refuses without --force in non-interactive mode", async () => {
        await expect(executor.execute(deleteCommand({ nonInteractive: true }))).rejects.toThrow(/Re-run with --force/);
        expect(mockSdkMethods.deleteRelease).not.toHaveBeenCalled();
      });

      it("proceeds without a prompt with --force in non-interactive mode", async () => {
        mockSdkMethods.deleteRelease.mockResolvedValue(undefined);
        await executor.execute(deleteCommand({ nonInteractive: true, force: true }));
        expect(mockPromptGet).not.toHaveBeenCalled();
        expect(mockSdkMethods.deleteRelease).toHaveBeenCalledWith("MyApp", "Prod", "v4");
      });

      it.each(["", " ", "latest", "v0", ".."])("refuses the label %j before the prompt and the request", async (label) => {
        await expect(executor.execute(deleteCommand({ label, force: true }))).rejects.toThrow(/Invalid release label/);
        expect(mockPromptGet).not.toHaveBeenCalled();
        expect(mockSdkMethods.deleteRelease).not.toHaveBeenCalled();
      });

      it("propagates the server's refusal and prints no success", async () => {
        const refusal = new AetherError('Cannot delete release "v4" while it is enabled.', 409, "req_1", "release_not_disabled");
        mockSdkMethods.deleteRelease.mockRejectedValue(refusal);
        await expect(executor.execute(deleteCommand({ force: true }))).rejects.toThrow(refusal.message);
        expect(consoleLogSpy).not.toHaveBeenCalledWith(expect.stringContaining("Successfully deleted"));
      });
    });

    describe("deploymentHistory table rollback rows", () => {
      const rollbackRow = (originalLabel?: string): object => ({
        label: "v9",
        appVersion: "1.0.0",
        uploadTime: Date.now(),
        isMandatory: false,
        releaseMethod: "Rollback",
        originalLabel,
        description: "",
      });

      async function printedHistory(row: object): Promise<string> {
        mockSdkMethods.getDeploymentHistory.mockResolvedValue([row]);
        mockSdkMethods.getDeploymentMetrics.mockResolvedValue({});
        await executor.execute({
          type: cli.CommandType.deploymentHistory,
          appName: "MyApp",
          deploymentName: "Prod",
          format: "table",
        });
        return consoleLogSpy.mock.calls.map((call) => String(call[0])).join("\n");
      }

      it("names the release the server restored and no computed label", async () => {
        const output = await printedHistory(rollbackRow("v3"));
        expect(output).toContain("(Rolled back to v3)");
        expect(output).not.toContain("v8");
      });

      it("names no label when the server sends none", async () => {
        const output = await printedHistory(rollbackRow(undefined));
        expect(output).toContain("(Rolled back)");
        expect(output).not.toContain("undefined");
      });
    });

    it("deploymentHistory fetches history + metrics in parallel", async () => {
      mockSdkMethods.getDeploymentHistory.mockResolvedValue([
        {
          label: "v1",
          appVersion: "1.0.0",
          uploadTime: Date.now(),
          isMandatory: false,
          releaseMethod: "Upload",
          description: "",
        },
      ]);
      mockSdkMethods.getDeploymentMetrics.mockResolvedValue({
        v1: { active: 100, downloaded: 110, failed: 0, installed: 110 },
      });
      await executor.execute({
        type: cli.CommandType.deploymentHistory,
        appName: "MyApp",
        deploymentName: "Prod",
        format: "json",
      });
      expect(mockSdkMethods.getAccountInfo).not.toHaveBeenCalled();
      expect(mockSdkMethods.getDeploymentHistory).toHaveBeenCalledWith("MyApp", "Prod");
      expect(mockSdkMethods.getDeploymentMetrics).toHaveBeenCalledWith("MyApp", "Prod");
    });

    it("deploymentMetrics forwards the date range to the sdk", async () => {
      mockSdkMethods.getDeploymentMetricsHistory.mockResolvedValue({
        from: "2026-08-01",
        to: "2026-08-15",
        historyStartsAt: null,
        days: [],
      });
      await executor.execute({
        type: cli.CommandType.deploymentMetrics,
        appName: "MyApp",
        deploymentName: "Prod",
        format: "table",
        from: "2026-08-01",
        to: "2026-08-15",
      });
      expect(mockSdkMethods.getDeploymentMetricsHistory).toHaveBeenCalledWith("MyApp", "Prod", "2026-08-01", "2026-08-15");
    });

    it("deploymentMetrics passes undefined dates through when no range is given", async () => {
      mockSdkMethods.getDeploymentMetricsHistory.mockResolvedValue({
        from: "2026-08-01",
        to: "2026-08-30",
        historyStartsAt: null,
        days: [],
      });
      await executor.execute({
        type: cli.CommandType.deploymentMetrics,
        appName: "MyApp",
        deploymentName: "Prod",
        format: "table",
      });
      expect(mockSdkMethods.getDeploymentMetricsHistory).toHaveBeenCalledWith("MyApp", "Prod", undefined, undefined);
    });

    it("deploymentMetrics with --format json emits the server payload verbatim", async () => {
      const payload = {
        from: "2026-08-20",
        to: "2026-08-21",
        historyStartsAt: "2026-08-20",
        days: [
          {
            date: "2026-08-21",
            labels: {
              v1: {
                active: 10,
                downloaded: 20,
                installed: 18,
                failed: 2,
                downloadedDelta: 5,
                installedDelta: 4,
                failedDelta: 0,
              },
            },
          },
        ],
      };
      mockSdkMethods.getDeploymentMetricsHistory.mockResolvedValue(payload);
      await executor.execute({
        type: cli.CommandType.deploymentMetrics,
        appName: "MyApp",
        deploymentName: "Prod",
        format: "json",
      });
      const printed = consoleLogSpy.mock.calls.map((call: any[]) => String(call[0])).join("\n");
      expect(JSON.parse(printed)).toEqual(payload);
    });

    it("deploymentMetrics table renders a null delta as a bare value and a real delta in parentheses", async () => {
      mockSdkMethods.getDeploymentMetricsHistory.mockResolvedValue({
        from: "2026-08-20",
        to: "2026-08-21",
        historyStartsAt: "2026-08-20",
        days: [
          {
            date: "2026-08-20",
            labels: {
              v1: {
                active: 10,
                downloaded: 500,
                installed: 480,
                failed: 12,
                downloadedDelta: null,
                installedDelta: null,
                failedDelta: null,
              },
            },
          },
          {
            date: "2026-08-21",
            labels: {
              v1: {
                active: 14,
                downloaded: 530,
                installed: 505,
                failed: 12,
                downloadedDelta: 30,
                installedDelta: 25,
                failedDelta: 0,
              },
            },
          },
        ],
      });
      await executor.execute({
        type: cli.CommandType.deploymentMetrics,
        appName: "MyApp",
        deploymentName: "Prod",
        format: "table",
      });
      const printed = consoleLogSpy.mock.calls.map((call: any[]) => String(call[0])).join("\n");
      expect(printed).toContain("500");
      expect(printed).not.toContain("500 (+");
      expect(printed).toContain("530 (+30)");
      expect(printed).toContain("12 (+0)");
      expect(printed).toContain("2026-08-20");
      expect(printed).toContain("2026-08-21");
    });

    it("deploymentMetrics table strips control characters out of an attacker-supplied label", async () => {
      const esc = String.fromCharCode(27);
      const poisoned = `v9${esc}[2J${esc}[31mFAIL`;
      mockSdkMethods.getDeploymentMetricsHistory.mockResolvedValue({
        from: "2026-08-20",
        to: "2026-08-20",
        historyStartsAt: null,
        days: [
          {
            date: "2026-08-20",
            labels: {
              [poisoned]: {
                active: 1,
                downloaded: 1,
                installed: 1,
                failed: 0,
                downloadedDelta: null,
                installedDelta: null,
                failedDelta: null,
              },
              "v8\nInjected": {
                active: 1,
                downloaded: 1,
                installed: 1,
                failed: 0,
                downloadedDelta: null,
                installedDelta: null,
                failedDelta: null,
              },
            },
          },
        ],
      });
      await executor.execute({
        type: cli.CommandType.deploymentMetrics,
        appName: "MyApp",
        deploymentName: "Prod",
        format: "table",
      });
      const printed = consoleLogSpy.mock.calls.map((call: any[]) => String(call[0])).join("\n");
      expect(printed).not.toContain(esc + "[2J");
      expect(printed).toContain("v9[2J[31mFAIL");
      expect(printed).toContain("v8Injected");
    });

    it("deploymentMetrics json keeps the raw label, where JSON escaping makes it inert", async () => {
      const esc = String.fromCharCode(27);
      const poisoned = `v9${esc}[2J`;
      const payload = {
        from: "2026-08-20",
        to: "2026-08-20",
        historyStartsAt: null,
        days: [
          {
            date: "2026-08-20",
            labels: {
              [poisoned]: {
                active: 1,
                downloaded: 1,
                installed: 1,
                failed: 0,
                downloadedDelta: null,
                installedDelta: null,
                failedDelta: null,
              },
            },
          },
        ],
      };
      mockSdkMethods.getDeploymentMetricsHistory.mockResolvedValue(payload);
      await executor.execute({
        type: cli.CommandType.deploymentMetrics,
        appName: "MyApp",
        deploymentName: "Prod",
        format: "json",
      });
      const printed = consoleLogSpy.mock.calls.map((call: any[]) => String(call[0])).join("\n");
      expect(printed).not.toContain(esc);
      expect(JSON.parse(printed)).toEqual(payload);
    });

    it("deploymentMetrics table orders labels by release number, not lexically", async () => {
      const day = (n: number) => ({
        active: n,
        downloaded: n,
        installed: n,
        failed: 0,
        downloadedDelta: null,
        installedDelta: null,
        failedDelta: null,
      });
      mockSdkMethods.getDeploymentMetricsHistory.mockResolvedValue({
        from: "2026-08-20",
        to: "2026-08-20",
        historyStartsAt: null,
        days: [
          {
            date: "2026-08-20",
            labels: { v11: day(11), v2: day(2), v1: day(1), v10: day(10) },
          },
        ],
      });
      await executor.execute({
        type: cli.CommandType.deploymentMetrics,
        appName: "MyApp",
        deploymentName: "Prod",
        format: "table",
      });
      const printed = consoleLogSpy.mock.calls.map((call: any[]) => String(call[0])).join("\n");
      const order = ["v1", "v2", "v10", "v11"].map((label) => printed.indexOf(`${label} `));
      expect(order.every((index) => index >= 0)).toBe(true);
      expect(order).toEqual([...order].sort((a, b) => a - b));
    });

    it("deploymentMetrics table shows the history-start line when the server collapsed the range below it", async () => {
      mockSdkMethods.getDeploymentMetricsHistory.mockResolvedValue({
        from: "2026-01-05",
        to: "2026-01-05",
        historyStartsAt: "2026-08-20",
        days: [],
      });
      await executor.execute({
        type: cli.CommandType.deploymentMetrics,
        appName: "MyApp",
        deploymentName: "Prod",
        format: "table",
      });
      const printed = consoleLogSpy.mock.calls.map((call: any[]) => String(call[0])).join("\n");
      expect(printed).toContain("History starts at: 2026-08-20");
      expect(printed).toContain("No daily metrics recorded in this range");
    });

    it("deploymentMetrics table omits the history-start line when it precedes the range", async () => {
      mockSdkMethods.getDeploymentMetricsHistory.mockResolvedValue({
        from: "2026-08-20",
        to: "2026-08-21",
        historyStartsAt: "2026-08-01",
        days: [],
      });
      await executor.execute({
        type: cli.CommandType.deploymentMetrics,
        appName: "MyApp",
        deploymentName: "Prod",
        format: "table",
      });
      const printed = consoleLogSpy.mock.calls.map((call: any[]) => String(call[0])).join("\n");
      expect(printed).not.toContain("History starts at");
      expect(printed).toContain("2026-08-20 to 2026-08-21");
    });

    it("deploymentMetrics table reports an empty range without printing a table", async () => {
      mockSdkMethods.getDeploymentMetricsHistory.mockResolvedValue({
        from: "2026-08-01",
        to: "2026-08-30",
        historyStartsAt: null,
        days: [],
      });
      await executor.execute({
        type: cli.CommandType.deploymentMetrics,
        appName: "MyApp",
        deploymentName: "Prod",
        format: "table",
      });
      const printed = consoleLogSpy.mock.calls.map((call: any[]) => String(call[0])).join("\n");
      expect(printed).toContain("No daily metrics recorded in this range");
      expect(printed).not.toContain("Downloaded");
    });

    it("deploymentMetrics rejects an unsupported format before calling the sdk", async () => {
      await expect(
        executor.execute({
          type: cli.CommandType.deploymentMetrics,
          appName: "MyApp",
          deploymentName: "Prod",
          format: "csv",
        })
      ).rejects.toThrow("Invalid format");
      expect(mockSdkMethods.getDeploymentMetricsHistory).not.toHaveBeenCalled();
    });
  });

  describe("collaborator commands", () => {
    beforeEach(() => {
      executor.sdk = mockSdkMethods;
    });

    it("addCollaborator with valid email", async () => {
      mockSdkMethods.addCollaborator.mockResolvedValue(undefined);
      await executor.execute({
        type: cli.CommandType.collaboratorAdd,
        appName: "MyApp",
        email: "alice@example.com",
      });
      expect(mockSdkMethods.addCollaborator).toHaveBeenCalledWith("MyApp", "alice@example.com");
    });

    it("addCollaborator with invalid email throws", async () => {
      await expect(
        executor.execute({
          type: cli.CommandType.collaboratorAdd,
          appName: "MyApp",
          email: "not-an-email",
        })
      ).rejects.toThrow(/invalid e-mail/);
    });

    it("listCollaborators fetches and prints", async () => {
      mockSdkMethods.getCollaborators.mockResolvedValue({
        "alice@example.com": { permission: "Owner", isCurrentAccount: true },
      });
      await executor.execute({
        type: cli.CommandType.collaboratorList,
        appName: "MyApp",
        format: "json",
      });
      expect(mockSdkMethods.getCollaborators).toHaveBeenCalledWith("MyApp");
    });

    it("removeCollaborator confirmed removes the collaborator", async () => {
      setConfirmResponse("y");
      mockSdkMethods.removeCollaborator.mockResolvedValue(undefined);
      await executor.execute({
        type: cli.CommandType.collaboratorRemove,
        appName: "MyApp",
        email: "bob@example.com",
      });
      expect(mockSdkMethods.removeCollaborator).toHaveBeenCalledWith("MyApp", "bob@example.com");
    });
  });

  describe("login / register / logout", () => {
    it("login with --accessKey succeeds when sdk reports authenticated", async () => {
      mockSdkMethods.isAuthenticated.mockResolvedValue(true);
      await executor.execute({
        type: cli.CommandType.login,
        accessKey: "valid-raw-key",
        serverUrl: "https://api.aetherpush.com",
      });
      expect(mockSdkMethods.isAuthenticated).toHaveBeenCalled();
      expect(writeFileSyncSpy).toHaveBeenCalled();
    });

    it("login with --accessKey fails when sdk reports not authenticated", async () => {
      mockSdkMethods.isAuthenticated.mockResolvedValue(false);
      await expect(
        executor.execute({
          type: cli.CommandType.login,
          accessKey: "invalid-key",
          serverUrl: null,
        })
      ).rejects.toThrow(/Invalid access key/);
      expect(writeFileSyncSpy).not.toHaveBeenCalled();
    });

    it("login --password POSTs to /v1/auth/login and stores the returned accessKey", async () => {
      setLoginCredentials("user@example.com", "password123secret");
      mockSdkMethods.isAuthenticated.mockResolvedValue(true);
      fetchSpy.mockResolvedValueOnce(new Response(JSON.stringify({ accessKey: "returned-ak" }), { status: 200 }));
      await executor.execute({
        type: cli.CommandType.login,
        accessKey: null,
        password: true,
        serverUrl: "https://api.aetherpush.com",
      });
      const [url, init] = fetchSpy.mock.calls[0];
      expect(url).toBe("https://api.aetherpush.com/v1/auth/login");
      expect(init.method).toBe("POST");
      expect(JSON.parse(init.body)).toEqual({
        email: "user@example.com",
        password: "password123secret",
      });
      expect(writeFileSyncSpy).toHaveBeenCalled();
    });

    it("login --password sends an MFA account to the browser flow instead", async () => {
      setLoginCredentials("user@example.com", "password123secret");
      fetchSpy.mockResolvedValueOnce(
        new Response(JSON.stringify({ mfaRequired: true, pendingToken: "pt", expires: 123, methods: ["passkey"] }), { status: 200 })
      );
      await expect(
        executor.execute({
          type: cli.CommandType.login,
          accessKey: null,
          password: true,
          serverUrl: "https://api.aetherpush.com",
        })
      ).rejects.toThrow(/multi-factor authentication.*browser/s);
    });

    it("login --password surfaces the server error message", async () => {
      setLoginCredentials("user@example.com", "wrong");
      fetchSpy.mockResolvedValueOnce(new Response(JSON.stringify({ error: "Invalid credentials" }), { status: 401 }));
      await expect(
        executor.execute({
          type: cli.CommandType.login,
          accessKey: null,
          password: true,
          serverUrl: "https://api.aetherpush.com",
        })
      ).rejects.toThrow(/Invalid credentials/);
    });

    it("login --password prints retryAfterSeconds from a 429 body", async () => {
      setLoginCredentials("user@example.com", "wrong");
      fetchSpy.mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: "Too many login attempts. Please try again later.",
            retryAfterSeconds: 900,
          }),
          { status: 429 }
        )
      );
      try {
        await executor.execute({
          type: cli.CommandType.login,
          accessKey: null,
          password: true,
          serverUrl: "https://api.aetherpush.com",
        });
        fail("expected to throw");
      } catch (err: any) {
        expect(err.message).toBe("Too many login attempts. Please try again later. Retry after 900 seconds.");
      }
    });

    it("login --password leaves a 429 without retryAfterSeconds unchanged", async () => {
      setLoginCredentials("user@example.com", "wrong");
      fetchSpy.mockResolvedValueOnce(
        new Response(JSON.stringify({ error: "Too many login attempts. Please try again later." }), { status: 429 })
      );
      try {
        await executor.execute({
          type: cli.CommandType.login,
          accessKey: null,
          password: true,
          serverUrl: "https://api.aetherpush.com",
        });
        fail("expected to throw");
      } catch (err: any) {
        expect(err.message).toBe("Too many login attempts. Please try again later.");
      }
    });

    it("login --password rejects when fetch itself fails", async () => {
      setLoginCredentials("user@example.com", "password");
      fetchSpy.mockRejectedValueOnce(new TypeError("network down"));
      await expect(
        executor.execute({
          type: cli.CommandType.login,
          accessKey: null,
          password: true,
          serverUrl: "https://api.aetherpush.com",
        })
      ).rejects.toThrow(/Unable to reach Aether/);
    });

    it("bare login runs the browser ceremony and stores what it returns", async () => {
      mockRunBrowserLogin.mockResolvedValue({
        accessKey: "browser-key",
        expires: 123,
        credentialId: "cred-1",
        email: "user@example.com",
      });

      await executor.execute({
        type: cli.CommandType.login,
        accessKey: null,
        serverUrl: "https://api.aetherpush.com",
      });

      expect(mockRunBrowserLogin).toHaveBeenCalledTimes(1);
      const options = mockRunBrowserLogin.mock.calls[0][0];
      expect(options.serverUrl).toBe("https://api.aetherpush.com");
      expect(options.forceDeviceFlow).toBe(false);
      expect(options.deviceId).toEqual(expect.any(String));
      expect(options.clientPlatform).toContain(process.platform);

      // Never prompts for a password, and never posts credentials anywhere.
      expect(mockPromptGet).not.toHaveBeenCalled();
      expect(fetchSpy).not.toHaveBeenCalled();

      const written = writeFileSyncSpy.mock.calls.map((call: any[]) => String(call[1])).join(" ");
      expect(written).toContain("browser-key");
      expect(consoleLogSpy).toHaveBeenCalledWith(expect.stringContaining("user@example.com"));
    });

    it("login --device asks the ceremony for the printed-code path", async () => {
      mockRunBrowserLogin.mockResolvedValue({ accessKey: "browser-key", expires: 1 });

      await executor.execute({
        type: cli.CommandType.login,
        accessKey: null,
        device: true,
        serverUrl: "https://api.aetherpush.com",
      });

      expect(mockRunBrowserLogin.mock.calls[0][0].forceDeviceFlow).toBe(true);
    });

    it("login replaces a stored credential the server no longer accepts", async () => {
      readFileSyncSpy.mockReturnValue(JSON.stringify({ accessKey: "stale-key" }));
      mockSdkMethods.isAuthenticated.mockResolvedValue(false);
      mockRunBrowserLogin.mockResolvedValue({ accessKey: "fresh-key", expires: 1 });

      await executor.execute({ type: cli.CommandType.login, accessKey: null, serverUrl: null });

      expect(mockRunBrowserLogin).toHaveBeenCalled();
      expect(unlinkSyncSpy).toHaveBeenCalled();
    });

    it("login keeps refusing when the network is down rather than discarding a working session", async () => {
      readFileSyncSpy.mockReturnValue(JSON.stringify({ accessKey: "existing-key" }));
      mockSdkMethods.isAuthenticated.mockRejectedValue(new Error("offline"));

      await expect(executor.execute({ type: cli.CommandType.login, accessKey: null, serverUrl: null })).rejects.toThrow(
        /already logged in/
      );
      expect(mockRunBrowserLogin).not.toHaveBeenCalled();
    });

    it("login surfaces a server that does not implement browser sign-in", async () => {
      const { UnsupportedServerError } = require("../script/auth/browser-login");
      mockRunBrowserLogin.mockRejectedValue(new UnsupportedServerError("nope, use --accessKey"));

      await expect(
        executor.execute({ type: cli.CommandType.login, accessKey: null, serverUrl: "https://old.example.com" })
      ).rejects.toThrow(/--accessKey/);
    });

    it("logout revokes the device on the server before clearing local state", async () => {
      readFileSyncSpy.mockImplementation((filePath: any) => {
        if (String(filePath).endsWith("credentials.json")) {
          return JSON.stringify({ accessKey: "the-key" });
        }
        return JSON.stringify({ credentialId: "cred-1", serverUrl: "https://api.aetherpush.com" });
      });
      fetchSpy.mockResolvedValueOnce(new Response(null, { status: 204 }));

      await executor.execute({ type: cli.CommandType.logout });

      const [url, init] = fetchSpy.mock.calls[0];
      expect(url).toBe("https://api.aetherpush.com/v1/cli/devices/current");
      expect(init.method).toBe("DELETE");
      expect(init.headers.Authorization).toBe("Bearer the-key");
      expect(unlinkSyncSpy).toHaveBeenCalled();
    });

    it("logout still clears local state when the remote revoke fails", async () => {
      readFileSyncSpy.mockImplementation((filePath: any) => {
        if (String(filePath).endsWith("credentials.json")) {
          return JSON.stringify({ accessKey: "the-key" });
        }
        return JSON.stringify({ credentialId: "cred-1", serverUrl: "https://api.aetherpush.com" });
      });
      fetchSpy.mockRejectedValueOnce(new TypeError("network down"));

      await executor.execute({ type: cli.CommandType.logout });

      expect(unlinkSyncSpy).toHaveBeenCalled();
      expect(consoleLogSpy).toHaveBeenCalledWith(expect.stringContaining("dashboard"));
    });

    it("logout of a key-only session skips the revoke call entirely", async () => {
      readFileSyncSpy.mockImplementation((filePath: any) => {
        if (String(filePath).endsWith("credentials.json")) {
          return JSON.stringify({ accessKey: "ci-api-key" });
        }
        return JSON.stringify({ preserveAccessKeyOnLogout: true });
      });

      await executor.execute({ type: cli.CommandType.logout });

      expect(fetchSpy).not.toHaveBeenCalled();
      expect(unlinkSyncSpy).toHaveBeenCalled();
    });

    it("register happy path POSTs to /v1/auth/register", async () => {
      setRegisterCredentials("new@example.com", "Password123!Strong", "Password123!Strong", "Alice");
      fetchSpy.mockResolvedValueOnce(
        new Response(JSON.stringify({ accountId: "uuid", tenantId: "uuid", emailSent: true }), { status: 201 })
      );
      await executor.execute({
        type: cli.CommandType.register,
        serverUrl: "https://api.aetherpush.com",
      });
      const [url, init] = fetchSpy.mock.calls[0];
      expect(url).toBe("https://api.aetherpush.com/v1/auth/register");
      const body = JSON.parse(init.body);
      expect(body.email).toBe("new@example.com");
      expect(body.password).toBe("Password123!Strong");
      expect(body.name).toBe("Alice");
    });

    it("register throws when passwords do not match", async () => {
      setRegisterCredentials("new@example.com", "Password123!", "Different456!", "");
      await expect(
        executor.execute({
          type: cli.CommandType.register,
          serverUrl: null,
        })
      ).rejects.toThrow(/Passwords do not match/);
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it("register surfaces structured server errors when body.errors present", async () => {
      setRegisterCredentials("bad@example.com", "weak", "weak", "");
      fetchSpy.mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            errors: [
              { field: "password", message: "Password too short" },
              { field: "password", message: "Password must contain a digit" },
            ],
          }),
          { status: 400 }
        )
      );
      try {
        await executor.execute({
          type: cli.CommandType.register,
          serverUrl: "https://api.aetherpush.com",
        });
        fail("expected to throw");
      } catch (err: any) {
        expect(err.message).toBe("Registration failed:\n  password: Password too short\n  password: Password must contain a digit");
      }
    });

    it("register prints field names from a validation 400", async () => {
      setRegisterCredentials("new@example.com", "Password123!Strong", "Password123!Strong", "TooLong");
      fetchSpy.mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: "Validation failed.",
            errors: [{ field: "name", message: "Field is invalid" }],
          }),
          { status: 400 }
        )
      );
      try {
        await executor.execute({
          type: cli.CommandType.register,
          serverUrl: "https://api.aetherpush.com",
        });
        fail("expected to throw");
      } catch (err: any) {
        expect(err.message).toBe("Registration failed:\n  name: Field is invalid");
      }
    });

    it("register keeps message-only password-strength lines without inventing a field", async () => {
      setRegisterCredentials("new@example.com", "weakpassword1", "weakpassword1", "");
      fetchSpy.mockResolvedValueOnce(
        new Response(JSON.stringify({ errors: [{ message: "Password must be at least 12 characters long." }] }), {
          status: 400,
        })
      );
      try {
        await executor.execute({
          type: cli.CommandType.register,
          serverUrl: "https://api.aetherpush.com",
        });
        fail("expected to throw");
      } catch (err: any) {
        expect(err.message).toBe("Registration failed:\n  Password must be at least 12 characters long.");
      }
    });

    it("register prints retryAfterSeconds from a 429 body", async () => {
      setRegisterCredentials("new@example.com", "Password123!Strong", "Password123!Strong", "Alice");
      fetchSpy.mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: "Too many registration attempts. Please try again later.",
            retryAfterSeconds: 900,
          }),
          { status: 429 }
        )
      );
      try {
        await executor.execute({
          type: cli.CommandType.register,
          serverUrl: "https://api.aetherpush.com",
        });
        fail("expected to throw");
      } catch (err: any) {
        expect(err.message).toBe(
          "Too many registration attempts. Please try again later. Retry after 900 seconds."
        );
      }
    });

    it("register leaves a 429 without retryAfterSeconds unchanged", async () => {
      setRegisterCredentials("new@example.com", "Password123!Strong", "Password123!Strong", "Alice");
      fetchSpy.mockResolvedValueOnce(
        new Response(JSON.stringify({ error: "Too many registration attempts. Please try again later." }), {
          status: 429,
        })
      );
      try {
        await executor.execute({
          type: cli.CommandType.register,
          serverUrl: "https://api.aetherpush.com",
        });
        fail("expected to throw");
      } catch (err: any) {
        expect(err.message).toBe("Too many registration attempts. Please try again later.");
      }
    });

    it("register surfaces a 400 without errors as the server error string", async () => {
      setRegisterCredentials("new@example.com", "Password123!Strong", "Password123!Strong", "Alice");
      fetchSpy.mockResolvedValueOnce(new Response(JSON.stringify({ error: "Email and password are required." }), { status: 400 }));
      try {
        await executor.execute({
          type: cli.CommandType.register,
          serverUrl: "https://api.aetherpush.com",
        });
        fail("expected to throw");
      } catch (err: any) {
        expect(err.message).toBe("Email and password are required.");
      }
    });

    it("logout deletes session file and nulls sdk", async () => {
      executor.sdk = mockSdkMethods;
      await executor.execute({ type: cli.CommandType.logout });
      expect(unlinkSyncSpy).toHaveBeenCalled();
      expect(executor.sdk).toBeNull();
    });
  });

  describe("patch / promote / rollback", () => {
    beforeEach(() => {
      executor.sdk = mockSdkMethods;
    });

    it("patch with at least one field calls sdk.patchRelease", async () => {
      mockSdkMethods.patchRelease.mockResolvedValue(undefined);
      await executor.execute({
        type: cli.CommandType.patch,
        appName: "MyApp",
        deploymentName: "Prod",
        label: "v3",
        description: "bump rollout",
        mandatory: null,
        disabled: null,
        rollout: 50,
        appStoreVersion: null,
      });
      expect(mockSdkMethods.patchRelease).toHaveBeenCalledWith(
        "MyApp",
        "Prod",
        "v3",
        expect.objectContaining({
          description: "bump rollout",
          rollout: 50,
        })
      );
    });

    it("patch with all-null fields throws", async () => {
      await expect(
        executor.execute({
          type: cli.CommandType.patch,
          appName: "MyApp",
          deploymentName: "Prod",
          label: null,
          description: null,
          mandatory: null,
          disabled: null,
          rollout: null,
          appStoreVersion: null,
        })
      ).rejects.toThrow(/At least one property must be specified/);
    });

    it("promote calls sdk.promote with full packageInfo", async () => {
      mockSdkMethods.promote.mockResolvedValue(undefined);
      await executor.execute({
        type: cli.CommandType.promote,
        appName: "MyApp",
        sourceDeploymentName: "Staging",
        destDeploymentName: "Production",
        label: "v5",
        description: "QA passed",
        mandatory: false,
        disabled: false,
        rollout: 25,
        appStoreVersion: ">=1.0.0",
        noDuplicateReleaseError: false,
      });
      expect(mockSdkMethods.promote).toHaveBeenCalledWith(
        "MyApp",
        "Staging",
        "Production",
        expect.objectContaining({
          appVersion: ">=1.0.0",
          description: "QA passed",
          label: "v5",
          rollout: 25,
        })
      );
    });

    it("rollback confirmed calls sdk.rollback", async () => {
      setConfirmResponse("y");
      mockSdkMethods.rollback.mockResolvedValue(undefined);
      await executor.execute({
        type: cli.CommandType.rollback,
        appName: "MyApp",
        deploymentName: "Prod",
        targetRelease: "v3",
      });
      expect(mockSdkMethods.rollback).toHaveBeenCalledWith("MyApp", "Prod", "v3");
    });

    it.each([
      [
        "both labels",
        { label: "v5", originalLabel: "v3" },
        'Successfully performed a rollback on the "Prod" deployment of the "MyApp" app to v3 (new release v5).',
      ],
      [
        "no new label",
        { originalLabel: "v3" },
        'Successfully performed a rollback on the "Prod" deployment of the "MyApp" app to v3.',
      ],
      ["no target label", { label: "v5" }, 'Successfully performed a rollback on the "Prod" deployment of the "MyApp" app.'],
      ["no package", undefined, 'Successfully performed a rollback on the "Prod" deployment of the "MyApp" app.'],
    ])("rollback reports the server's labels: %s", async (_case, rolledBack, message) => {
      mockSdkMethods.rollback.mockResolvedValue(rolledBack);
      await executor.execute({
        type: cli.CommandType.rollback,
        appName: "MyApp",
        deploymentName: "Prod",
        targetRelease: null,
        force: true,
      });
      expect(consoleLogSpy).toHaveBeenCalledWith(message);
    });

    it("rollback cancelled does nothing", async () => {
      setConfirmResponse("n");
      await executor.execute({
        type: cli.CommandType.rollback,
        appName: "MyApp",
        deploymentName: "Prod",
        targetRelease: null,
      });
      expect(mockSdkMethods.rollback).not.toHaveBeenCalled();
    });
  });

  describe("release", () => {
    beforeEach(() => {
      executor.sdk = mockSdkMethods;
    });

    it("rejects a .zip package path", () => {
      expect(() =>
        executor.release({
          type: cli.CommandType.release,
          appName: "MyApp",
          deploymentName: "Production",
          package: "build/bundle.zip",
          appStoreVersion: "1.0.0",
        })
      ).toThrow(/unnecessary to package releases in a \.zip/);
    });

    it("signing a single-file package fails with folder guidance", () => {
      expect(() => executorMod.throwForInvalidSignedReleaseFolder("./bundle.js", true)).toThrow(/folder named "CodePush"/);
    });

    it("signing a folder not named CodePush fails", () => {
      expect(() => executorMod.throwForInvalidSignedReleaseFolder("./build/Aether", false)).toThrow(/named "Aether"/);
    });

    it("signing a folder named CodePush passes the guard", () => {
      expect(() => executorMod.throwForInvalidSignedReleaseFolder("./build/CodePush", false)).not.toThrow();
    });

    it("rejects an invalid semver range", () => {
      jest.spyOn(fs, "lstatSync").mockReturnValue({ isDirectory: () => false } as any);
      expect(() =>
        executor.release({
          type: cli.CommandType.release,
          appName: "MyApp",
          deploymentName: "Production",
          package: "./bundle.js",
          appStoreVersion: "not-a-version",
        })
      ).toThrow(/semver-compliant target binary version/);
    });

    it("happy path calls sdk.isAuthenticated then sdk.release", async () => {
      jest.spyOn(fs, "lstatSync").mockReturnValue({ isDirectory: () => false } as any);
      mockSdkMethods.isAuthenticated.mockResolvedValue(true);
      mockSdkMethods.release.mockResolvedValue(undefined);
      await executor.release({
        type: cli.CommandType.release,
        appName: "MyApp",
        deploymentName: "Production",
        package: "./bundle.js",
        appStoreVersion: "1.0.0",
        description: "first release",
        disabled: false,
        mandatory: false,
        rollout: 100,
        noDuplicateReleaseError: false,
      });
      expect(mockSdkMethods.isAuthenticated).toHaveBeenCalledWith(true);
      expect(mockSdkMethods.release).toHaveBeenCalledWith(
        "MyApp",
        "Production",
        "./bundle.js",
        "1.0.0",
        expect.objectContaining({ description: "first release", rollout: 100 })
      );
    });

    it("with --json emits the package JSON as the last stdout line and routes progress to stderr", async () => {
      jest.spyOn(fs, "lstatSync").mockReturnValue({ isDirectory: () => false } as any);
      mockSdkMethods.isAuthenticated.mockResolvedValue(true);
      const pkg = {
        label: "v3",
        packageHash: "abc123hash",
        size: 4242,
        appVersion: "1.0.0",
        blobUrl: "https://cdn.example.com/blob/v3",
        description: "first release",
        releasedBy: "adrian@aetherpush.com",
        releaseMethod: "Upload",
        uploadTime: 1714867200000,
        rollout: 100,
        isMandatory: false,
        isDisabled: false,
      };
      mockSdkMethods.release.mockResolvedValue(pkg);

      await executor.release({
        type: cli.CommandType.release,
        appName: "MyApp",
        deploymentName: "Production",
        package: "./bundle.js",
        appStoreVersion: "1.0.0",
        description: "first release",
        disabled: false,
        mandatory: false,
        rollout: 100,
        noDuplicateReleaseError: false,
        json: true,
      });

      const stdoutMessages = consoleLogSpy.mock.calls.map((c) => String(c[0]));
      const lastStdout = stdoutMessages[stdoutMessages.length - 1];
      const parsed = JSON.parse(lastStdout);
      expect(parsed).toEqual({
        label: "v3",
        packageHash: "abc123hash",
        size: 4242,
        appVersion: "1.0.0",
        blobUrl: "https://cdn.example.com/blob/v3",
        description: "first release",
        releaseMethod: "Upload",
        uploadTime: 1714867200000,
        rollout: 100,
        isMandatory: false,
        isDisabled: false,
      });
      expect(stdoutMessages.some((m) => m.includes("Uploading release package"))).toBe(false);
      expect(consoleErrorSpy).toHaveBeenCalledWith(expect.stringContaining("Uploading release package"));
    });

    it("with --json --privateKeyPath keeps sign chatter off stdout and writes a signature file", async () => {
      mkdirSyncSpy.mockRestore();
      writeFileSyncSpy.mockRestore();
      const parent = fs.mkdtempSync(path.join(os.tmpdir(), "aether-json-sign-"));
      const updateDir = path.join(parent, "CodePush");
      const privateKeyPath = path.join(parent, "private-key.pem");
      fs.mkdirSync(updateDir);
      fs.writeFileSync(path.join(updateDir, "bundle.js"), "console.log('signed-json')");
      const { privateKey } = crypto.generateKeyPairSync("rsa", {
        modulusLength: 2048,
        publicKeyEncoding: { type: "spki", format: "pem" },
        privateKeyEncoding: { type: "pkcs8", format: "pem" },
      });
      fs.writeFileSync(privateKeyPath, privateKey);

      mockSdkMethods.isAuthenticated.mockResolvedValue(true);
      const pkg = {
        label: "v3",
        packageHash: "abc123hash",
        size: 4242,
        appVersion: "1.0.0",
        blobUrl: "https://cdn.example.com/blob/v3",
        description: "first release",
        releasedBy: "adrian@aetherpush.com",
        releaseMethod: "Upload",
        uploadTime: 1714867200000,
        rollout: 100,
        isMandatory: false,
        isDisabled: false,
      };
      mockSdkMethods.release.mockResolvedValue(pkg);

      try {
        await executor.release({
          type: cli.CommandType.release,
          appName: "MyApp",
          deploymentName: "Production",
          package: updateDir,
          appStoreVersion: "1.0.0",
          description: "first release",
          disabled: false,
          mandatory: false,
          rollout: 100,
          noDuplicateReleaseError: false,
          json: true,
          privateKeyPath,
        });

        const stdoutMessages = consoleLogSpy.mock.calls.map((c) => String(c[0]));
        expect(stdoutMessages).toHaveLength(1);
        expect(JSON.parse(stdoutMessages[0])).toEqual({
          label: "v3",
          packageHash: "abc123hash",
          size: 4242,
          appVersion: "1.0.0",
          blobUrl: "https://cdn.example.com/blob/v3",
          description: "first release",
          releaseMethod: "Upload",
          uploadTime: 1714867200000,
          rollout: 100,
          isMandatory: false,
          isDisabled: false,
        });
        expect(stdoutMessages[0].includes("\n")).toBe(false);
        expect(stdoutMessages.some((m) => m.includes("Generated a release signature"))).toBe(false);
        expect(stdoutMessages.some((m) => m.includes("Deleting previous release signature"))).toBe(false);
        expect(stdoutMessages.some((m) => m.includes("Signing the release contents"))).toBe(false);
        expect(consoleErrorSpy).toHaveBeenCalledWith(expect.stringContaining("Generated a release signature"));
        expect(consoleErrorSpy).toHaveBeenCalledWith(expect.stringContaining("Signing the release contents"));
        expect(fs.existsSync(path.join(updateDir, ".codepushrelease"))).toBe(true);
      } finally {
        fs.rmSync(parent, { recursive: true, force: true });
      }
    });

    it("without --json keeps progress on stdout and emits no JSON payload", async () => {
      jest.spyOn(fs, "lstatSync").mockReturnValue({ isDirectory: () => false } as any);
      mockSdkMethods.isAuthenticated.mockResolvedValue(true);
      mockSdkMethods.release.mockResolvedValue({
        label: "v3",
        packageHash: "h",
        size: 1,
        appVersion: "1.0.0",
        blobUrl: "u",
      } as any);

      await executor.release({
        type: cli.CommandType.release,
        appName: "MyApp",
        deploymentName: "Production",
        package: "./bundle.js",
        appStoreVersion: "1.0.0",
        description: "first release",
        disabled: false,
        mandatory: false,
        rollout: 100,
        noDuplicateReleaseError: false,
      });

      const stdoutMessages = consoleLogSpy.mock.calls.map((c) => String(c[0]));
      expect(stdoutMessages.some((m) => m.includes("Uploading release package"))).toBe(true);
      const jsonLines = stdoutMessages.filter((m) => {
        try {
          JSON.parse(m);
          return true;
        } catch {
          return false;
        }
      });
      expect(jsonLines.length).toBe(0);
    });
  });

  describe("releaseReact", () => {
    const pkg = {
      label: "v3",
      packageHash: "abc123hash",
      size: 4242,
      appVersion: "1.0.0",
      blobUrl: "https://cdn.example.com/blob/v3",
      description: "first release",
      releasedBy: "adrian@aetherpush.com",
      releaseMethod: "Upload",
      uploadTime: 1714867200000,
      rollout: 100,
      isMandatory: false,
      isDisabled: false,
    };

    function mockBundleSpawn(): void {
      (spawn as jest.Mock).mockImplementation((_cmd: string, args: string[]) => {
        const bundlePath = args[args.indexOf("--bundle-output") + 1];
        fs.mkdirSync(path.dirname(bundlePath), { recursive: true });
        fs.writeFileSync(bundlePath, "console.log('test-bundle')");
        const proc = new EventEmitter() as any;
        proc.stdout = new EventEmitter();
        proc.stderr = new EventEmitter();
        process.nextTick(() => proc.emit("close", 0));
        return proc;
      });
    }

    function writeReactNativeCwd(cwd: string): void {
      fs.writeFileSync(
        path.join(cwd, "package.json"),
        JSON.stringify({ name: "TestApp", dependencies: { "react-native": "0.19.0" } })
      );
      fs.writeFileSync(path.join(cwd, "index.android.js"), "console.log('test');");
      fs.mkdirSync(path.join(cwd, "android", "app"), { recursive: true });
      fs.writeFileSync(path.join(cwd, "android", "app", "build.gradle"), "project.ext.react = [\n  enableHermes: false\n]\n");
    }

    beforeEach(() => {
      executor.sdk = mockSdkMethods;
      mkdirSyncSpy.mockRestore();
      writeFileSyncSpy.mockRestore();
      readFileSyncSpy.mockRestore();
      unlinkSyncSpy.mockRestore();
      jest.spyOn(fs, "openSync").mockRestore();
      jest.spyOn(fs, "closeSync").mockRestore();
      jest.spyOn(fs, "fchmodSync").mockRestore();
      jest.spyOn(fs, "chmodSync").mockRestore();
    });

    it("with --json --privateKeyPath signs once and uploads a verifiable JWT", async () => {
      const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "aether-rr-test-"));
      const previousCwd = process.cwd();
      const signModule = require("../script/sign");
      const signSpy = jest.spyOn(signModule, "default");
      writeReactNativeCwd(cwd);
      const outputDir = path.join(cwd, "CodePush");
      const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", {
        modulusLength: 2048,
        publicKeyEncoding: { type: "spki", format: "pem" },
        privateKeyEncoding: { type: "pkcs8", format: "pem" },
      });
      const privateKeyPath = path.join(cwd, "private-key.pem");
      fs.writeFileSync(privateKeyPath, privateKey);
      process.chdir(cwd);
      mockBundleSpawn();
      mockSdkMethods.getDeployment.mockResolvedValue({ name: "Production" });
      mockSdkMethods.isAuthenticated.mockResolvedValue(true);
      mockSdkMethods.release.mockResolvedValue(pkg);

      try {
        await executor.releaseReact({
          type: cli.CommandType.releaseReact,
          appName: "MyApp",
          deploymentName: "Production",
          platform: "android",
          appStoreVersion: "1.0.0",
          privateKeyPath,
          outputDir,
          json: true,
          description: "first release",
          disabled: false,
          mandatory: false,
          rollout: 100,
          noDuplicateReleaseError: false,
        });

        expect(signSpy).toHaveBeenCalledTimes(1);
        expect(mockSdkMethods.release).toHaveBeenCalledTimes(1);
        const uploadedPath = mockSdkMethods.release.mock.calls[0][2];
        expect(path.basename(uploadedPath)).toBe("CodePush");
        const sigPath = path.join(uploadedPath, ".codepushrelease");
        expect(fs.existsSync(sigPath)).toBe(true);
        const token = fs.readFileSync(sigPath, "utf8");
        const decoded = jwt.verify(token, publicKey, { algorithms: ["RS256"] }) as { contentHash: string };
        fs.unlinkSync(sigPath);
        const recomputed = await hashUtils.generatePackageHashFromDirectory(uploadedPath, path.join(uploadedPath, ".."));
        expect(decoded.contentHash).toBe(recomputed);

        const stdoutMessages = consoleLogSpy.mock.calls.map((c) => String(c[0]));
        expect(stdoutMessages).toHaveLength(1);
        expect(JSON.parse(stdoutMessages[0])).toEqual({
          label: "v3",
          packageHash: "abc123hash",
          size: 4242,
          appVersion: "1.0.0",
          blobUrl: "https://cdn.example.com/blob/v3",
          description: "first release",
          releaseMethod: "Upload",
          uploadTime: 1714867200000,
          rollout: 100,
          isMandatory: false,
          isDisabled: false,
        });
        expect(stdoutMessages[0].includes("\n")).toBe(false);
        const stderrMessages = consoleErrorSpy.mock.calls.map((c) => String(c[0]));
        expect(stderrMessages.some((m) => m.includes("Generated a release signature"))).toBe(true);
        expect(stderrMessages.some((m) => m.includes("Deleting previous release signature"))).toBe(false);
        expect(stderrMessages.some((m) => m.includes("Signing the release contents"))).toBe(false);
        expect(stderrMessages.some((m) => m.includes("Signing the bundle"))).toBe(true);
      } finally {
        process.chdir(previousCwd);
        signSpy.mockRestore();
        fs.rmSync(cwd, { recursive: true, force: true });
      }
    });

    it("with --json and no --privateKeyPath leaves sign() uncalled and prints one JSON line", async () => {
      const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "aether-rr-unsigned-"));
      const previousCwd = process.cwd();
      const signModule = require("../script/sign");
      const signSpy = jest.spyOn(signModule, "default");
      writeReactNativeCwd(cwd);
      const outputDir = path.join(cwd, "CodePush");
      process.chdir(cwd);
      mockBundleSpawn();
      mockSdkMethods.getDeployment.mockResolvedValue({ name: "Production" });
      mockSdkMethods.isAuthenticated.mockResolvedValue(true);
      mockSdkMethods.release.mockResolvedValue(pkg);

      try {
        await executor.releaseReact({
          type: cli.CommandType.releaseReact,
          appName: "MyApp",
          deploymentName: "Production",
          platform: "android",
          appStoreVersion: "1.0.0",
          privateKeyPath: null,
          outputDir,
          json: true,
          description: "first release",
          disabled: false,
          mandatory: false,
          rollout: 100,
          noDuplicateReleaseError: false,
        });

        expect(signSpy).not.toHaveBeenCalled();
        const stdoutMessages = consoleLogSpy.mock.calls.map((c) => String(c[0]));
        expect(stdoutMessages).toHaveLength(1);
        expect(JSON.parse(stdoutMessages[0]).label).toBe("v3");
        const stderrMessages = consoleErrorSpy.mock.calls.map((c) => String(c[0]));
        expect(stderrMessages.some((m) => m.includes("private key was not provided"))).toBe(true);
        expect(fs.existsSync(path.join(outputDir, ".codepushrelease"))).toBe(false);
      } finally {
        process.chdir(previousCwd);
        signSpy.mockRestore();
        fs.rmSync(cwd, { recursive: true, force: true });
      }
    });

    describe("Hermes decision", () => {
      const rnUtils = require("../script/react-native-utils");
      let cwd: string;
      let previousCwd: string;
      let hermesSpy: jest.SpyInstance;

      function releaseReactCommand(overrides: Partial<cli.IReleaseReactCommand> = {}): cli.IReleaseReactCommand {
        return {
          type: cli.CommandType.releaseReact,
          appName: "MyApp",
          deploymentName: "Production",
          platform: "android",
          appStoreVersion: "1.0.0",
          privateKeyPath: null,
          outputDir: path.join(cwd, "CodePush"),
          description: "first release",
          disabled: false,
          mandatory: false,
          rollout: 100,
          noDuplicateReleaseError: false,
          ...overrides,
        } as cli.IReleaseReactCommand;
      }

      function loggedMessages(): string[] {
        return [...consoleLogSpy.mock.calls, ...consoleErrorSpy.mock.calls].map((c) => String(c[0]));
      }

      beforeEach(() => {
        cwd = fs.mkdtempSync(path.join(os.tmpdir(), "aether-rr-hermes-"));
        previousCwd = process.cwd();
        writeReactNativeCwd(cwd);
        fs.writeFileSync(path.join(cwd, "android", "app", "build.gradle"), "android { }\n");
        fs.writeFileSync(path.join(cwd, "android", "gradle.properties"), "hermesEnabled=true\n");
        process.chdir(cwd);
        mockBundleSpawn();
        mockSdkMethods.getDeployment.mockResolvedValue({ name: "Production" });
        mockSdkMethods.isAuthenticated.mockResolvedValue(true);
        mockSdkMethods.release.mockResolvedValue(pkg);
        hermesSpy = jest.spyOn(rnUtils, "runHermesEmitBinaryCommand").mockResolvedValue(undefined);
      });

      afterEach(() => {
        hermesSpy.mockRestore();
        process.chdir(previousCwd);
        fs.rmSync(cwd, { recursive: true, force: true });
      });

      it("compiles when gradle.properties sets hermesEnabled=true and --useHermes is not passed", async () => {
        await executor.releaseReact(releaseReactCommand());

        expect(hermesSpy).toHaveBeenCalledTimes(1);
        const messages = loggedMessages();
        expect(messages.some((m) => m.includes("Hermes is on for this project: hermesEnabled=true in android/gradle.properties"))).toBe(
          true
        );
        expect(messages.some((m) => m.includes("Running hermes compiler..."))).toBe(true);
        expect(mockSdkMethods.release).toHaveBeenCalledTimes(1);
      });

      it("skips detection and compilation for --useHermes false, even with no project files to read", async () => {
        fs.rmSync(path.join(cwd, "android"), { recursive: true, force: true });

        await executor.releaseReact(releaseReactCommand({ useHermes: false }));

        expect(hermesSpy).not.toHaveBeenCalled();
        const messages = loggedMessages();
        expect(messages.some((m) => m.includes("Hermes compilation skipped: --useHermes false."))).toBe(true);
        expect(messages.some((m) => m.includes("Running hermes compiler..."))).toBe(false);
        expect(mockSdkMethods.release).toHaveBeenCalledTimes(1);
      });

      it("releases plain JavaScript with a warning when auto-detected Hermes has no runnable compiler", async () => {
        hermesSpy.mockRejectedValue(new rnUtils.HermesCompilerUnavailableError("Unable to find the Hermes compiler."));

        await executor.releaseReact(releaseReactCommand());

        expect(hermesSpy).toHaveBeenCalledTimes(1);
        expect(loggedMessages().some((m) => m.includes("Releasing plain JavaScript instead."))).toBe(true);
        expect(mockSdkMethods.release).toHaveBeenCalledTimes(1);
      });

      it("fails when --useHermes forces compilation and no compiler can run", async () => {
        hermesSpy.mockRejectedValue(new rnUtils.HermesCompilerUnavailableError("Unable to find the Hermes compiler."));

        await expect(executor.releaseReact(releaseReactCommand({ useHermes: true }))).rejects.toThrow(/Unable to find the Hermes compiler/);
        expect(loggedMessages().some((m) => m.includes("Hermes compilation forced by --useHermes."))).toBe(true);
        expect(mockSdkMethods.release).not.toHaveBeenCalled();
      });

      it("fails when the detected compiler runs and exits with an error", async () => {
        hermesSpy.mockRejectedValue(new Error('"hermes" command failed (exitCode=1, signal=null).'));

        await expect(executor.releaseReact(releaseReactCommand())).rejects.toThrow(/"hermes" command failed/);
        expect(mockSdkMethods.release).not.toHaveBeenCalled();
      });

      it("releases plain JavaScript and says why when gradle.properties sets hermesEnabled=false", async () => {
        fs.writeFileSync(path.join(cwd, "android", "gradle.properties"), "hermesEnabled=false\n");

        await executor.releaseReact(releaseReactCommand());

        expect(hermesSpy).not.toHaveBeenCalled();
        expect(loggedMessages().some((m) => m.includes("Hermes is off for this project: hermesEnabled=false"))).toBe(true);
        expect(mockSdkMethods.release).toHaveBeenCalledTimes(1);
      });

      it("keeps the decision line off stdout under --json", async () => {
        await executor.releaseReact(releaseReactCommand({ json: true }));

        const stdoutMessages = consoleLogSpy.mock.calls.map((c) => String(c[0]));
        expect(stdoutMessages).toHaveLength(1);
        expect(JSON.parse(stdoutMessages[0]).label).toBe("v3");
        expect(consoleErrorSpy.mock.calls.map((c) => String(c[0])).some((m) => m.includes("Hermes is on for this project"))).toBe(true);
      });
    });

    describe("platform named by the app", () => {
      let cwd: string;
      let previousCwd: string;
      const beforeStart = "Warning: the app name";
      const afterStart = "Warning: this iOS bundle went to";

      function releaseReactCommand(overrides: Partial<cli.IReleaseReactCommand> = {}): cli.IReleaseReactCommand {
        return {
          type: cli.CommandType.releaseReact,
          appName: "MyApp-Android",
          deploymentName: "Production",
          platform: "android",
          appStoreVersion: "1.0.0",
          privateKeyPath: null,
          outputDir: path.join(cwd, "CodePush"),
          description: "first release",
          disabled: false,
          mandatory: false,
          rollout: 100,
          noDuplicateReleaseError: false,
          useHermes: false,
          ...overrides,
        } as cli.IReleaseReactCommand;
      }

      function loggedMessages(): string[] {
        return [...consoleLogSpy.mock.calls, ...consoleErrorSpy.mock.calls].map((c) => String(c[0]));
      }

      beforeEach(() => {
        cwd = fs.mkdtempSync(path.join(os.tmpdir(), "aether-rr-platform-"));
        previousCwd = process.cwd();
        writeReactNativeCwd(cwd);
        fs.writeFileSync(path.join(cwd, "index.js"), "console.log('test');");
        process.chdir(cwd);
        mockBundleSpawn();
        mockSdkMethods.getDeployment.mockResolvedValue({ name: "Production" });
        mockSdkMethods.isAuthenticated.mockResolvedValue(true);
        mockSdkMethods.release.mockResolvedValue(pkg);
      });

      afterEach(() => {
        process.chdir(previousCwd);
        fs.rmSync(cwd, { recursive: true, force: true });
      });

      it("warns before bundling and again after the release when the app name names the other platform", async () => {
        await executor.releaseReact(releaseReactCommand({ platform: "ios" }));

        const messages = loggedMessages();
        const beforeIndex = messages.findIndex((m) => m.includes(beforeStart));
        const afterIndex = messages.findIndex((m) => m.includes(afterStart));
        expect(messages[beforeIndex]).toContain('the app name "MyApp-Android" names Android, but this release is bundled for iOS.');
        expect(beforeIndex).toBeGreaterThanOrEqual(0);
        expect(beforeIndex).toBeLessThan(messages.findIndex((m) => m.includes('Running "react-native bundle" command')));
        expect(messages[afterIndex]).toContain('`aether patch "MyApp-Android" "Production" --label v3 -x`');
        expect(afterIndex).toBeGreaterThan(messages.findIndex((m) => m.includes("Successfully released")));
        expect(spawn).toHaveBeenCalledWith("node", expect.arrayContaining(["--platform", "ios"]));
        expect(mockSdkMethods.release).toHaveBeenCalledTimes(1);
      });

      it("prints no warning when the app name names the release platform", async () => {
        await executor.releaseReact(releaseReactCommand({ platform: "android" }));

        expect(loggedMessages().some((m) => m.includes("Warning:"))).toBe(false);
        expect(mockSdkMethods.release).toHaveBeenCalledTimes(1);
      });

      it("prints no warning when the app name names no platform, as on an app's first release", async () => {
        await executor.releaseReact(releaseReactCommand({ appName: "MyApp", platform: "ios" }));

        expect(loggedMessages().some((m) => m.includes("Warning:"))).toBe(false);
        expect(mockSdkMethods.release).toHaveBeenCalledTimes(1);
      });

      it("prints no after-release warning when the release fails", async () => {
        mockSdkMethods.release.mockRejectedValue(new Error("upload refused"));

        await expect(executor.releaseReact(releaseReactCommand({ platform: "ios" }))).rejects.toThrow("upload refused");
        expect(loggedMessages().some((m) => m.includes(beforeStart))).toBe(true);
        expect(loggedMessages().some((m) => m.includes(afterStart))).toBe(false);
      });

      it("prints no after-release warning when --noDuplicateReleaseError swallows a duplicate and nothing is released", async () => {
        mockSdkMethods.release.mockRejectedValue(new AetherError("Duplicate release.", 409, "req_dup", "duplicate_release"));

        await executor.releaseReact(releaseReactCommand({ platform: "ios", noDuplicateReleaseError: true }));

        expect(loggedMessages().some((m) => m.includes(beforeStart))).toBe(true);
        expect(loggedMessages().some((m) => m.includes(afterStart))).toBe(false);
        expect(consoleWarnSpy.mock.calls.map((c) => String(c[0])).some((m) => m.includes("Duplicate release."))).toBe(true);
      });

      it("keeps both warnings off stdout under --json", async () => {
        await executor.releaseReact(releaseReactCommand({ platform: "ios", json: true }));

        const stdoutMessages = consoleLogSpy.mock.calls.map((c) => String(c[0]));
        expect(stdoutMessages).toHaveLength(1);
        expect(JSON.parse(stdoutMessages[0]).label).toBe("v3");
        const stderrMessages = consoleErrorSpy.mock.calls.map((c) => String(c[0]));
        expect(stderrMessages.some((m) => m.includes(beforeStart))).toBe(true);
        expect(stderrMessages.some((m) => m.includes(afterStart))).toBe(true);
      });
    });

    describe("iOS binary version from the Xcode project", () => {
      const fixtureXcodeProject = path.join(__dirname, "fixtures", "TestApp", "iOS", "TestApp.xcodeproj");
      const plistDeferringToXcode = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
        '<plist version="1.0">',
        "<dict>",
        "  <key>CFBundleShortVersionString</key>",
        "  <string>$(MARKETING_VERSION)</string>",
        "</dict>",
        "</plist>",
        "",
      ].join("\n");
      let cwd: string;
      let previousCwd: string;

      function releaseReactCommand(overrides: Partial<cli.IReleaseReactCommand> = {}): cli.IReleaseReactCommand {
        return {
          type: cli.CommandType.releaseReact,
          appName: "MyApp",
          deploymentName: "Production",
          platform: "ios",
          privateKeyPath: null,
          outputDir: path.join(cwd, "CodePush"),
          description: "first release",
          disabled: false,
          mandatory: false,
          rollout: 100,
          noDuplicateReleaseError: false,
          useHermes: false,
          ...overrides,
        } as cli.IReleaseReactCommand;
      }

      function loggedMessages(): string[] {
        return [...consoleLogSpy.mock.calls, ...consoleErrorSpy.mock.calls].map((c) => String(c[0]));
      }

      beforeEach(() => {
        cwd = fs.mkdtempSync(path.join(os.tmpdir(), "aether-rr-xcode-"));
        previousCwd = process.cwd();
        writeReactNativeCwd(cwd);
        fs.writeFileSync(path.join(cwd, "index.ios.js"), "console.log('test');");
        fs.mkdirSync(path.join(cwd, "ios", "TestApp"), { recursive: true });
        fs.writeFileSync(path.join(cwd, "ios", "TestApp", "Info.plist"), plistDeferringToXcode);
        process.chdir(cwd);
        mockBundleSpawn();
        mockSdkMethods.getDeployment.mockResolvedValue({ name: "Production" });
        mockSdkMethods.isAuthenticated.mockResolvedValue(true);
        mockSdkMethods.release.mockResolvedValue(pkg);
      });

      afterEach(() => {
        process.chdir(previousCwd);
        fs.rmSync(cwd, { recursive: true, force: true });
      });

      it("releases with MARKETING_VERSION from ios/<name>.xcodeproj when Info.plist defers to it", async () => {
        fs.mkdirSync(path.join(cwd, "ios", "TestApp.xcodeproj"), { recursive: true });
        fs.copyFileSync(
          path.join(fixtureXcodeProject, "project.pbxproj"),
          path.join(cwd, "ios", "TestApp.xcodeproj", "project.pbxproj")
        );

        await executor.releaseReact(releaseReactCommand());

        expect(mockSdkMethods.release).toHaveBeenCalledTimes(1);
        expect(mockSdkMethods.release.mock.calls[0][3]).toBe("1.0");
        const pbxprojPath = path.join("ios", "TestApp.xcodeproj", "project.pbxproj");
        expect(loggedMessages().some((m) => m.includes(`Using the target binary version value "1.0" from "${pbxprojPath}"`))).toBe(true);
      });

      it("reads the version for an explicit --xcodeProjectFile, build configuration and target", async () => {
        await executor.releaseReact(
          releaseReactCommand({ xcodeProjectFile: fixtureXcodeProject, buildConfigurationName: "Release", xcodeTargetName: "HelloWorld" })
        );

        expect(mockSdkMethods.release).toHaveBeenCalledTimes(1);
        expect(mockSdkMethods.release.mock.calls[0][3]).toBe("1.0");
      });

      it("refuses to release when the named build configuration is not in the project", async () => {
        await expect(
          executor.releaseReact(
            releaseReactCommand({ xcodeProjectFile: fixtureXcodeProject, buildConfigurationName: "Staging", xcodeTargetName: "HelloWorld" })
          )
        ).rejects.toThrow(/"MARKETING_VERSION" key in the ".*project\.pbxproj" file needs to specify a valid semver string/);
        expect(mockSdkMethods.release).not.toHaveBeenCalled();
      });

      it("refuses to release when the named target is not in the project", async () => {
        await expect(
          executor.releaseReact(releaseReactCommand({ xcodeProjectFile: fixtureXcodeProject, xcodeTargetName: "Missing" }))
        ).rejects.toThrow(/"MARKETING_VERSION" key in the ".*project\.pbxproj" file needs to specify a valid semver string/);
        expect(mockSdkMethods.release).not.toHaveBeenCalled();
      });
    });
  });

  describe("session / whoami", () => {
    beforeEach(() => {
      executor.sdk = mockSdkMethods;
    });

    it("sessionList fetches and prints", async () => {
      mockSdkMethods.getSessions.mockResolvedValue([]);
      await executor.execute({
        type: cli.CommandType.sessionList,
        format: "json",
      });
      expect(mockSdkMethods.getSessions).toHaveBeenCalled();
    });

    it("sessionRemove of own machine name throws", async () => {
      const os = require("os");
      const hostname = os.hostname();
      await expect(
        executor.execute({
          type: cli.CommandType.sessionRemove,
          machineName: hostname,
        })
      ).rejects.toThrow(/Cannot remove the current login session/);
    });

    it("sessionRemove of another machine confirmed removes", async () => {
      setConfirmResponse("y");
      mockSdkMethods.removeSessions.mockResolvedValue(undefined);
      await executor.execute({
        type: cli.CommandType.sessionRemove,
        machineName: "Other Machine That Does Not Exist Here",
      });
      expect(mockSdkMethods.removeSessions).toHaveBeenCalledWith("Other Machine That Does Not Exist Here");
    });

    it("whoami prints the account email", async () => {
      mockSdkMethods.getAccountInfo.mockResolvedValue({ email: "me@example.com" });
      await executor.execute({ type: cli.CommandType.whoami });
      expect(consoleLogSpy).toHaveBeenCalledWith("me@example.com");
    });
  });

  describe("confirm prompt", () => {
    it("accepts 'y' as confirmation", async () => {
      setConfirmResponse("y");
      const result = await executor.confirm();
      expect(result).toBe(true);
    });

    it("rejects 'n' explicitly", async () => {
      setConfirmResponse("n");
      const result = await executor.confirm();
      expect(result).toBe(false);
    });

    it("rejects invalid responses and logs", async () => {
      setConfirmResponse("maybe");
      const result = await executor.confirm();
      expect(result).toBe(false);
      expect(consoleLogSpy).toHaveBeenCalledWith(expect.stringContaining('Invalid response: "maybe"'));
    });

    it("fails instead of exiting quietly when the prompt closes without an answer", async () => {
      mockPromptGet.mockImplementation(() => undefined);
      const listenersBefore = process.listenerCount("beforeExit");
      const pending = executor.confirm();
      expect(process.listenerCount("beforeExit")).toBe(listenersBefore + 1);
      process.emit("beforeExit", 0);
      await expect(pending).rejects.toThrow(/prompt closed before it was answered, so nothing was done. Re-run with --force/);
      expect(process.listenerCount("beforeExit")).toBe(listenersBefore);
    });

    it("stops listening for exit once the prompt is answered", async () => {
      setConfirmResponse("y");
      const listenersBefore = process.listenerCount("beforeExit");
      await executor.confirm();
      expect(process.listenerCount("beforeExit")).toBe(listenersBefore);
    });

    it("rejects when the prompt itself fails", async () => {
      mockPromptGet.mockImplementation((_schema: any, cb: any) => cb(new Error("canceled")));
      await expect(executor.confirm()).rejects.toThrow("canceled");
    });
  });

  describe("non-interactive mode", () => {
    beforeEach(() => {
      executor.sdk = mockSdkMethods;
    });

    it("confirm short-circuits to true without prompting when autoConfirm is set", async () => {
      const result = await executor.confirm(undefined, true);
      expect(result).toBe(true);
      expect(mockPromptGet).not.toHaveBeenCalled();
    });

    it("rollback with nonInteractive skips the prompt and proceeds", async () => {
      mockSdkMethods.rollback.mockResolvedValue(undefined);
      await executor.execute({
        type: cli.CommandType.rollback,
        appName: "MyApp",
        deploymentName: "Prod",
        targetRelease: "v3",
        nonInteractive: true,
      });
      expect(mockPromptGet).not.toHaveBeenCalled();
      expect(mockSdkMethods.rollback).toHaveBeenCalledWith("MyApp", "Prod", "v3");
    });

    it("sessionRemove with nonInteractive skips the prompt and proceeds", async () => {
      mockSdkMethods.removeSessions.mockResolvedValue(undefined);
      await executor.execute({
        type: cli.CommandType.sessionRemove,
        machineName: "Other Machine That Does Not Exist Here",
        nonInteractive: true,
      });
      expect(mockPromptGet).not.toHaveBeenCalled();
      expect(mockSdkMethods.removeSessions).toHaveBeenCalledWith("Other Machine That Does Not Exist Here");
    });

    it("collaborator remove with nonInteractive skips the prompt and proceeds", async () => {
      mockSdkMethods.removeCollaborator.mockResolvedValue(undefined);
      await executor.execute({
        type: cli.CommandType.collaboratorRemove,
        appName: "MyApp",
        email: "bob@example.com",
        nonInteractive: true,
      });
      expect(mockPromptGet).not.toHaveBeenCalled();
      expect(mockSdkMethods.removeCollaborator).toHaveBeenCalledWith("MyApp", "bob@example.com");
    });

    it("auto-enables non-interactive when CI is true and announces on stderr", async () => {
      process.env.CI = "true";
      mockSdkMethods.rollback.mockResolvedValue(undefined);
      await executor.execute({
        type: cli.CommandType.rollback,
        appName: "MyApp",
        deploymentName: "Prod",
        targetRelease: "v3",
      });
      expect(consoleErrorSpy).toHaveBeenCalledWith(expect.stringContaining("Detected CI environment"));
      expect(mockPromptGet).not.toHaveBeenCalled();
      expect(mockSdkMethods.rollback).toHaveBeenCalledWith("MyApp", "Prod", "v3");
    });

    it("explicit nonInteractive false overrides CI auto-detect and keeps prompting", async () => {
      process.env.CI = "true";
      setConfirmResponse("y");
      mockSdkMethods.rollback.mockResolvedValue(undefined);
      await executor.execute({
        type: cli.CommandType.rollback,
        appName: "MyApp",
        deploymentName: "Prod",
        targetRelease: "v3",
        nonInteractive: false,
      });
      expect(consoleErrorSpy).not.toHaveBeenCalledWith(expect.stringContaining("Detected CI environment"));
      expect(mockPromptGet).toHaveBeenCalled();
      expect(mockSdkMethods.rollback).toHaveBeenCalledWith("MyApp", "Prod", "v3");
    });
  });

  describe("force and destructive gating", () => {
    beforeEach(() => {
      executor.sdk = mockSdkMethods;
    });

    it("destructive command with force proceeds without prompting in non-interactive mode", async () => {
      mockSdkMethods.removeApp.mockResolvedValue(undefined);
      await executor.execute({
        type: cli.CommandType.appRemove,
        appName: "MyApp",
        nonInteractive: true,
        force: true,
      });
      expect(mockPromptGet).not.toHaveBeenCalled();
      expect(mockSdkMethods.removeApp).toHaveBeenCalledWith("MyApp");
    });

    it("destructive command without force fails loud in non-interactive mode", async () => {
      await expect(
        executor.execute({
          type: cli.CommandType.appRemove,
          appName: "MyApp",
          nonInteractive: true,
        })
      ).rejects.toThrow(/destructive action/);
      expect(mockPromptGet).not.toHaveBeenCalled();
      expect(mockSdkMethods.removeApp).not.toHaveBeenCalled();
    });

    it("destructive command with force skips the prompt in interactive mode", async () => {
      mockSdkMethods.removeApp.mockResolvedValue(undefined);
      await executor.execute({
        type: cli.CommandType.appRemove,
        appName: "MyApp",
        force: true,
      });
      expect(mockPromptGet).not.toHaveBeenCalled();
      expect(mockSdkMethods.removeApp).toHaveBeenCalledWith("MyApp");
    });

    it("force skips the prompt for a non-destructive command in interactive mode", async () => {
      mockSdkMethods.rollback.mockResolvedValue(undefined);
      await executor.execute({
        type: cli.CommandType.rollback,
        appName: "MyApp",
        deploymentName: "Prod",
        targetRelease: "v3",
        force: true,
      });
      expect(mockPromptGet).not.toHaveBeenCalled();
      expect(mockSdkMethods.rollback).toHaveBeenCalledWith("MyApp", "Prod", "v3");
    });

    it("login without accessKey fails loud in non-interactive mode", async () => {
      await expect(
        executor.execute({
          type: cli.CommandType.login,
          accessKey: null,
          serverUrl: null,
          nonInteractive: true,
        })
      ).rejects.toThrow(/Interactive login is unavailable/);
      expect(mockPromptGet).not.toHaveBeenCalled();
    });

    it("login with accessKey succeeds in non-interactive mode", async () => {
      mockSdkMethods.isAuthenticated.mockResolvedValue(true);
      await executor.execute({
        type: cli.CommandType.login,
        accessKey: "valid-raw-key",
        serverUrl: null,
        nonInteractive: true,
      });
      expect(mockSdkMethods.isAuthenticated).toHaveBeenCalled();
      expect(mockPromptGet).not.toHaveBeenCalled();
    });
    it("login with accessKey in non-interactive mode overwrites an existing session", async () => {
      readFileSyncSpy.mockReturnValueOnce(JSON.stringify({ accessKey: "existing-key" }));
      mockSdkMethods.isAuthenticated.mockResolvedValue(true);
      await executor.execute({
        type: cli.CommandType.login,
        accessKey: "valid-raw-key",
        serverUrl: null,
        nonInteractive: true,
      });
      expect(mockSdkMethods.isAuthenticated).toHaveBeenCalled();
      expect(mockPromptGet).not.toHaveBeenCalled();
    });

    it("register fails loud in non-interactive mode", async () => {
      await expect(
        executor.execute({
          type: cli.CommandType.register,
          serverUrl: null,
          nonInteractive: true,
        })
      ).rejects.toThrow(/registration is unavailable/);
      expect(mockPromptGet).not.toHaveBeenCalled();
    });
  });

  describe("noDuplicateReleaseError only swallows a duplicate package", () => {
    const promoteWith = (noDuplicateReleaseError: boolean) =>
      executor.execute({
        type: cli.CommandType.promote,
        appName: "MyApp",
        sourceDeploymentName: "Staging",
        destDeploymentName: "Production",
        noDuplicateReleaseError,
      } as any);

    const conflict = (code?: string) => new AetherError("server says conflict", 409, "req_1", code);

    beforeEach(() => {
      executor.sdk = mockSdkMethods;
    });

    it("skips a 409 that names duplicate_release", async () => {
      mockSdkMethods.promote.mockRejectedValue(conflict("duplicate_release"));
      await expect(promoteWith(true)).resolves.toBeUndefined();
    });

    it("fails on a 409 that names an unfinished rollout", async () => {
      mockSdkMethods.promote.mockRejectedValue(conflict("unfinished_rollout"));
      await expect(promoteWith(true)).rejects.toThrow(/server says conflict/);
    });

    it("fails on a 409 that names no code, since only a named duplicate is safe to skip", async () => {
      mockSdkMethods.promote.mockRejectedValue(conflict(undefined));
      await expect(promoteWith(true)).rejects.toThrow(/server says conflict/);
      expect(consoleWarnSpy).not.toHaveBeenCalled();
    });

    it("fails on a 409 naming a code it does not know", async () => {
      mockSdkMethods.promote.mockRejectedValue(conflict("some_future_conflict"));
      await expect(promoteWith(true)).rejects.toThrow(/server says conflict/);
    });

    it("fails on a duplicate_release 409 when the flag is off", async () => {
      mockSdkMethods.promote.mockRejectedValue(conflict("duplicate_release"));
      await expect(promoteWith(false)).rejects.toThrow(/server says conflict/);
    });

    it("does not swallow a non-conflict status carrying a code", async () => {
      mockSdkMethods.promote.mockRejectedValue(new AetherError("gone", 410, "req_1", "duplicate_release"));
      await expect(promoteWith(true)).rejects.toThrow(/gone/);
    });

    describe("on release", () => {
      const releaseWith = (noDuplicateReleaseError: boolean) => {
        jest.spyOn(fs, "lstatSync").mockReturnValue({ isDirectory: () => false } as any);
        mockSdkMethods.isAuthenticated.mockResolvedValue(true);
        return executor.release({
          type: cli.CommandType.release,
          appName: "MyApp",
          deploymentName: "Production",
          package: "./bundle.js",
          appStoreVersion: "1.0.0",
          rollout: 100,
          noDuplicateReleaseError,
        });
      };

      it("skips a 409 that names duplicate_release", async () => {
        mockSdkMethods.release.mockRejectedValue(conflict("duplicate_release"));
        await expect(releaseWith(true)).resolves.toBeUndefined();
        expect(consoleWarnSpy).toHaveBeenCalledWith(expect.stringContaining("server says conflict"));
      });

      it("fails on a 409 that names no code", async () => {
        mockSdkMethods.release.mockRejectedValue(conflict(undefined));
        await expect(releaseWith(true)).rejects.toThrow(/server says conflict/);
        expect(consoleWarnSpy).not.toHaveBeenCalled();
      });

      it("fails on a 409 that names an unfinished rollout", async () => {
        mockSdkMethods.release.mockRejectedValue(conflict("unfinished_rollout"));
        await expect(releaseWith(true)).rejects.toThrow(/server says conflict/);
      });
    });
  });

  describe("ci metadata enrichment", () => {
    beforeEach(() => {
      executor.sdk = mockSdkMethods;
      mockSdkMethods.promote.mockResolvedValue(undefined);
      mockSdkMethods.patchRelease.mockResolvedValue(undefined);
    });

    function setGithubEnv(): void {
      process.env.GITHUB_ACTIONS = "true";
      process.env.GITHUB_SHA = "abc1234567";
      process.env.GITHUB_REF_NAME = "main";
    }

    it("appends CI metadata to a user-provided description on promote", async () => {
      setGithubEnv();
      await executor.execute({
        type: cli.CommandType.promote,
        appName: "MyApp",
        sourceDeploymentName: "Staging",
        destDeploymentName: "Production",
        description: "Fix auth token timeout",
      });

      expect(mockSdkMethods.promote).toHaveBeenCalledTimes(1);
      const packageInfo = mockSdkMethods.promote.mock.calls[0][3];
      expect(packageInfo.description).toBe("Fix auth token timeout\n\n[ci=github sha=abc1234 branch=main]");
    });

    it("uses CI metadata as the description when none is provided", async () => {
      setGithubEnv();
      await executor.execute({
        type: cli.CommandType.promote,
        appName: "MyApp",
        sourceDeploymentName: "Staging",
        destDeploymentName: "Production",
      });

      const packageInfo = mockSdkMethods.promote.mock.calls[0][3];
      expect(packageInfo.description).toBe("[ci=github sha=abc1234 branch=main]");
    });

    it("skips enrichment when ciMetadata is false", async () => {
      setGithubEnv();
      await executor.execute({
        type: cli.CommandType.promote,
        appName: "MyApp",
        sourceDeploymentName: "Staging",
        destDeploymentName: "Production",
        description: "Fix auth token timeout",
        ciMetadata: false,
      });

      const packageInfo = mockSdkMethods.promote.mock.calls[0][3];
      expect(packageInfo.description).toBe("Fix auth token timeout");
    });

    it("leaves the description untouched when no CI provider is detected", async () => {
      await executor.execute({
        type: cli.CommandType.promote,
        appName: "MyApp",
        sourceDeploymentName: "Staging",
        destDeploymentName: "Production",
        description: "Fix auth token timeout",
      });

      const packageInfo = mockSdkMethods.promote.mock.calls[0][3];
      expect(packageInfo.description).toBe("Fix auth token timeout");
    });

    it("enriches a patch command as well", async () => {
      setGithubEnv();
      await executor.execute({
        type: cli.CommandType.patch,
        appName: "MyApp",
        deploymentName: "Production",
        label: "v3",
        description: "Bumped rollout",
      });

      expect(mockSdkMethods.patchRelease).toHaveBeenCalledTimes(1);
      const packageInfo = mockSdkMethods.patchRelease.mock.calls[0][3];
      expect(packageInfo.description).toBe("Bumped rollout\n\n[ci=github sha=abc1234 branch=main]");
    });
  });
});
