import * as crypto from "crypto";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import * as jwt from "jsonwebtoken";
import { spawnSync } from "child_process";

import sign, {
  assertNodeSupportsMlDsa,
  classifyPrivateKeyDer,
  normalizePrivateKeyPaths,
  validateSigningKeys,
} from "../script/sign";
import * as hashUtils from "../script/hash-utils";

const { runAndroidJwtProbe } = require("./helpers/run-android-jwt-probe.cjs");

function randomDirName(): string {
  return "aether-sign-dual-" + crypto.randomBytes(6).toString("hex");
}

function writeRsaKey(dir: string, name: string): { privatePath: string; publicPem: string } {
  const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
  const privatePath = path.join(dir, name);
  fs.writeFileSync(privatePath, privateKey);
  return { privatePath, publicPem: publicKey as string };
}

describe("sign dual-key and ML-DSA", () => {
  let sandbox: string;

  beforeAll(() => {
    sandbox = path.join(os.tmpdir(), randomDirName());
    fs.mkdirSync(sandbox, { recursive: true });
  });

  afterAll(() => {
    fs.rmSync(sandbox, { recursive: true, force: true });
  });

  it("normalizePrivateKeyPaths keeps a lone empty path as unsigned", () => {
    expect(normalizePrivateKeyPaths("")).toBeNull();
    expect(normalizePrivateKeyPaths([""])).toBeNull();
    expect(normalizePrivateKeyPaths(null)).toBeNull();
  });

  it("normalizePrivateKeyPaths aborts when a second key is empty", () => {
    expect(() => normalizePrivateKeyPaths(["a.pem", ""])).toThrow(/non-empty path/);
    expect(() => normalizePrivateKeyPaths(["a.pem", null as any])).toThrow(/non-empty path/);
  });

  it("validateSigningKeys refuses the same path twice", async () => {
    const { privatePath } = writeRsaKey(sandbox, "dup-same-path.pem");
    await expect(validateSigningKeys([privatePath, privatePath])).rejects.toThrow(
      new RegExp(`Duplicate signing key: "${privatePath}" and "${privatePath}"`)
    );
  });

  it("validateSigningKeys refuses PKCS#1 and PKCS#8 of the same RSA key", async () => {
    const { privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
    const pkcs8Path = path.join(sandbox, "dup-pkcs8.pem");
    const pkcs1Path = path.join(sandbox, "dup-pkcs1.pem");
    fs.writeFileSync(pkcs8Path, privateKey.export({ type: "pkcs8", format: "pem" }));
    fs.writeFileSync(pkcs1Path, privateKey.export({ type: "pkcs1", format: "pem" }));
    await expect(validateSigningKeys([pkcs8Path, pkcs1Path])).rejects.toThrow(
      new RegExp(`Duplicate signing key: "${pkcs8Path}" and "${pkcs1Path}"`)
    );
  });

  it("assertNodeSupportsMlDsa names 24.6 on older Node", () => {
    expect(() => assertNodeSupportsMlDsa("22.23.5")).toThrow(/24\.6/);
    expect(() => assertNodeSupportsMlDsa("24.6.0")).not.toThrow();
  });

  it("classifies RSA and ML-DSA-65 from PKCS#8 OID bytes", () => {
    const rsa = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
    const rsaDer = rsa.privateKey.export({ type: "pkcs8", format: "der" }) as Buffer;
    expect(classifyPrivateKeyDer(rsaDer)).toBe("rsa");

    if (process.versions.node.startsWith("22.")) {
      return;
    }
    const mldsa = crypto.generateKeyPairSync("ml-dsa-65");
    const mldsaDer = mldsa.privateKey.export({ type: "pkcs8", format: "der" }) as Buffer;
    expect(classifyPrivateKeyDer(mldsaDer)).toBe("ml-dsa-65");
  });

  it("RSA-only still writes claimVersion 1.0.0 without sigs", async () => {
    const { privatePath, publicPem } = writeRsaKey(sandbox, "rsa-only.pem");
    const updateDir = path.join(sandbox, "rsa-only-update");
    fs.mkdirSync(updateDir);
    fs.writeFileSync(path.join(updateDir, "bundle.js"), "v1");

    await sign(privatePath, updateDir, () => undefined);
    const token = fs.readFileSync(path.join(updateDir, ".codepushrelease"), "utf8");
    const decoded = jwt.verify(token, publicPem, { algorithms: ["RS256"] }) as any;
    expect(decoded.claimVersion).toBe("1.0.0");
    expect(decoded.sigs).toBeUndefined();
  });

  it("refuses ML-DSA-only without --allowPostQuantumOnly", async () => {
    if (process.versions.node.startsWith("22.")) {
      return;
    }
    const mldsa = crypto.generateKeyPairSync("ml-dsa-65");
    const keyPath = path.join(sandbox, "mldsa-only.pem");
    fs.writeFileSync(keyPath, mldsa.privateKey.export({ type: "pkcs8", format: "pem" }));
    const updateDir = path.join(sandbox, "mldsa-only-update");
    fs.mkdirSync(updateDir);
    fs.writeFileSync(path.join(updateDir, "bundle.js"), "v1");

    await expect(sign(keyPath, updateDir, () => undefined)).rejects.toThrow(/allowPostQuantumOnly/);
  });

  it("refuses post-quantum-only with more than one ML-DSA key", async () => {
    if (process.versions.node.startsWith("22.")) {
      return;
    }
    const a = crypto.generateKeyPairSync("ml-dsa-65");
    const b = crypto.generateKeyPairSync("ml-dsa-65");
    const pathA = path.join(sandbox, "mldsa-a.pem");
    const pathB = path.join(sandbox, "mldsa-b.pem");
    fs.writeFileSync(pathA, a.privateKey.export({ type: "pkcs8", format: "pem" }));
    fs.writeFileSync(pathB, b.privateKey.export({ type: "pkcs8", format: "pem" }));
    const updateDir = path.join(sandbox, "mldsa-multi-update");
    fs.mkdirSync(updateDir);
    fs.writeFileSync(path.join(updateDir, "bundle.js"), "v1");

    await expect(
      sign([pathA, pathB], updateDir, () => undefined, { allowPostQuantumOnly: true })
    ).rejects.toThrow(/exactly one ML-DSA-65/);
  });

  it("RSA plus ML-DSA writes claimVersion 1.1.0 with sigs and passes the nimbus matrix", async () => {
    if (process.versions.node.startsWith("22.")) {
      return;
    }
    const { privatePath, publicPem } = writeRsaKey(sandbox, "rsa-dual.pem");
    const mldsa = crypto.generateKeyPairSync("ml-dsa-65");
    const mldsaPath = path.join(sandbox, "mldsa-dual.pem");
    fs.writeFileSync(mldsaPath, mldsa.privateKey.export({ type: "pkcs8", format: "pem" }));

    const updateDir = path.join(sandbox, "dual-update");
    fs.mkdirSync(updateDir);
    fs.writeFileSync(path.join(updateDir, "bundle.js"), "dual-v1");

    const logs: string[] = [];
    await sign([privatePath, mldsaPath], updateDir, (message) => logs.push(message));
    expect(logs.some((line) => line.includes(privatePath) && line.includes("outer"))).toBe(true);

    const token = fs.readFileSync(path.join(updateDir, ".codepushrelease"), "utf8");
    const decoded = jwt.verify(token, publicPem, { algorithms: ["RS256"] }) as any;
    expect(decoded.claimVersion).toBe("1.1.0");
    expect(Array.isArray(decoded.sigs)).toBe(true);
    expect(decoded.sigs).toHaveLength(1);

    fs.unlinkSync(path.join(updateDir, ".codepushrelease"));
    const contentHash = await hashUtils.generatePackageHashFromDirectory(updateDir, path.join(updateDir, ".."));
    expect(decoded.contentHash).toBe(contentHash);

    const started = Date.now();
    const results = runAndroidJwtProbe({
      contentHash,
      rsaPublicPem: publicPem,
      tokens: { dual_nested: token },
    });
    const durationMs = Date.now() - started;
    for (const version of ["9.37.4", "10.0.2", "10.9.1", "10.10"]) {
      expect(results[version].dual_nested).toBe("ACCEPTED");
    }
    expect(durationMs).toBeGreaterThan(0);
  });

  it("fails ML-DSA signing on Node 22 with a 24.6 message before writing", async () => {
    const node22 = path.join(os.homedir(), ".nvm", "versions", "node", "v22.23.5", "bin", "node");
    if (!fs.existsSync(node22)) {
      return;
    }

    let mldsaPem: string;
    if (process.versions.node.startsWith("22.")) {
      return;
    }
    mldsaPem = crypto
      .generateKeyPairSync("ml-dsa-65")
      .privateKey.export({ type: "pkcs8", format: "pem" }) as string;

    const build = spawnSync("npm", ["run", "build"], { cwd: process.cwd(), encoding: "utf8" });
    expect(build.status).toBe(0);

    const work = fs.mkdtempSync(path.join(os.tmpdir(), "mldsa22-"));
    const keyPath = path.join(work, "k.pem");
    const update = path.join(work, "CodePush");
    fs.writeFileSync(keyPath, mldsaPem);
    fs.mkdirSync(update);
    fs.writeFileSync(path.join(update, "bundle.js"), "x");

    const probe = spawnSync(
      node22,
      [
        "-e",
        `require(${JSON.stringify(path.join(process.cwd(), "bin/script/sign.js"))}).default(${JSON.stringify(
          keyPath
        )}, ${JSON.stringify(update)}, () => undefined, { allowPostQuantumOnly: true }).then(() => { console.log("UNEXPECTED_OK"); process.exit(0); }).catch((err) => { console.log(String(err.message || err)); process.exit(1); });`,
      ],
      { encoding: "utf8", cwd: process.cwd() }
    );

    expect(probe.status).not.toBe(0);
    expect(probe.stdout + probe.stderr).toMatch(/24\.6/);
    expect(fs.existsSync(path.join(update, ".codepushrelease"))).toBe(false);
  });
});
