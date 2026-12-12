import * as crypto from "crypto";
import * as fs from "fs/promises";
import * as path from "path";
import * as jwt from "jsonwebtoken";
import * as semver from "semver";
import { copyFileToTmpDir, isDirectory } from "./utils/file-utils";
import * as hashUtils from "./hash-utils";

const CLAIM_VERSION_RSA = "1.0.0";
const CLAIM_VERSION_NESTED = "1.1.0";
const METADATA_FILE_NAME = ".codepushrelease";
const ML_DSA_65_NODE = "24.6.0";
const ML_DSA_65_OID = Buffer.from("0609608648016503040312", "hex");
const RSA_ENCRYPTION_OID = Buffer.from("06092a864886f70d010101", "hex");

export type SigningKeyKind = "rsa" | "ml-dsa-65";

export interface SignOptions {
  allowPostQuantumOnly?: boolean;
}

interface CodeSigningClaims {
  claimVersion: string;
  contentHash: string;
  sigs?: string[];
}

interface LoadedKey {
  path: string;
  kind: SigningKeyKind;
  privateKey: crypto.KeyObject;
  publicKey: crypto.KeyObject;
  privatePem: Buffer;
}

export function normalizePrivateKeyPaths(value: string | string[] | null | undefined): string[] | null {
  if (value === null || value === undefined || value === "") {
    return null;
  }

  const list = Array.isArray(value) ? value : [value];
  if (list.length === 0) {
    return null;
  }

  if (list.length === 1 && (list[0] === null || list[0] === undefined || list[0] === "")) {
    return null;
  }

  for (const entry of list) {
    if (entry === null || entry === undefined || entry === "") {
      throw new Error(
        "Every --privateKeyPath value must be a non-empty path when more than one signing key is given."
      );
    }
  }

  return list as string[];
}

export function assertNodeSupportsMlDsa(nodeVersion: string = process.versions.node): void {
  if (semver.lt(nodeVersion, ML_DSA_65_NODE)) {
    throw new Error(
      `Signing with an ML-DSA-65 key requires Node.js ${ML_DSA_65_NODE} or later (this process is Node.js ${nodeVersion}).`
    );
  }
}

export function classifyPrivateKeyDer(der: Buffer): SigningKeyKind {
  if (der.indexOf(ML_DSA_65_OID) !== -1) {
    return "ml-dsa-65";
  }
  if (der.indexOf(RSA_ENCRYPTION_OID) !== -1) {
    return "rsa";
  }
  throw new Error("Unsupported signing key type. Only RSA and ML-DSA-65 private keys are accepted.");
}

function base64urlJson(value: object): string {
  return Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
}

function signCompactMlDsa(claims: { claimVersion: string; contentHash: string }, privateKey: crypto.KeyObject): string {
  const header = base64urlJson({ alg: "ML-DSA-65" });
  const body = base64urlJson(claims);
  const signingInput = Buffer.from(`${header}.${body}`, "utf8");
  const signature = crypto.sign(null, signingInput, privateKey);
  return `${header}.${body}.${signature.toString("base64url")}`;
}

function signCompactRsa(claims: { claimVersion: string; contentHash: string }, privatePem: Buffer): Promise<string> {
  return new Promise((resolve, reject) => {
    jwt.sign(claims, privatePem, { algorithm: "RS256" }, (err: Error | null, signedJwt?: string) => {
      if (err || !signedJwt) {
        reject(new Error("The specified signing key file was not valid"));
        return;
      }
      resolve(signedJwt);
    });
  });
}

function verifyCompactMlDsa(token: string, publicKey: crypto.KeyObject): void {
  const parts = token.split(".");
  if (parts.length !== 3) {
    throw new Error("ML-DSA signature verification failed");
  }
  const signingInput = Buffer.from(`${parts[0]}.${parts[1]}`, "utf8");
  const signature = Buffer.from(parts[2], "base64url");
  if (!crypto.verify(null, signingInput, publicKey, signature)) {
    throw new Error("ML-DSA signature verification failed");
  }
}

function verifyCompactRsa(token: string, publicKey: crypto.KeyObject): void {
  jwt.verify(token, publicKey.export({ type: "spki", format: "pem" }), { algorithms: ["RS256"] });
}

async function loadKey(privateKeyPath: string): Promise<LoadedKey> {
  let privatePem: Buffer;
  try {
    privatePem = await fs.readFile(privateKeyPath);
  } catch (_err) {
    throw new Error(`The path specified for the signing key ("${privateKeyPath}") was not valid.`);
  }

  let privateKey: crypto.KeyObject;
  try {
    privateKey = crypto.createPrivateKey(privatePem);
  } catch (_err) {
    throw new Error("The specified signing key file was not valid");
  }

  const der = privateKey.export({ type: "pkcs8", format: "der" }) as Buffer;
  const kind = classifyPrivateKeyDer(der);
  if (kind === "ml-dsa-65") {
    assertNodeSupportsMlDsa();
  }

  return {
    path: privateKeyPath,
    kind,
    privateKey,
    publicKey: crypto.createPublicKey(privateKey),
    privatePem,
  };
}

async function signNestedJws(key: LoadedKey, claims: { claimVersion: string; contentHash: string }): Promise<string> {
  if (key.kind === "ml-dsa-65") {
    const token = signCompactMlDsa(claims, key.privateKey);
    verifyCompactMlDsa(token, key.publicKey);
    return token;
  }
  const token = await signCompactRsa(claims, key.privatePem);
  verifyCompactRsa(token, key.publicKey);
  return token;
}

export async function validateSigningKeys(
  privateKeyPath: string | string[] | null | undefined,
  options: SignOptions = {}
): Promise<string[] | null> {
  const keyPaths = normalizePrivateKeyPaths(privateKeyPath);
  if (!keyPaths) {
    return null;
  }

  const keys: LoadedKey[] = [];
  for (const keyPath of keyPaths) {
    keys.push(await loadKey(keyPath));
  }

  for (let i = 0; i < keys.length; i++) {
    const leftSpki = keys[i].publicKey.export({ type: "spki", format: "der" }) as Buffer;
    for (let j = i + 1; j < keys.length; j++) {
      const rightSpki = keys[j].publicKey.export({ type: "spki", format: "der" }) as Buffer;
      if (Buffer.compare(leftSpki, rightSpki) === 0) {
        throw new Error(
          `Duplicate signing key: "${keys[i].path}" and "${keys[j].path}" load to the same public key.`
        );
      }
    }
  }

  const hasRsa = keys.some((key) => key.kind === "rsa");
  const hasMlDsa = keys.some((key) => key.kind === "ml-dsa-65");
  if (hasMlDsa) {
    assertNodeSupportsMlDsa();
  }
  if (!hasRsa && !options.allowPostQuantumOnly) {
    throw new Error(
      "A release without an RSA signing key needs --allowPostQuantumOnly. Published SDK verifiers reject an ML-DSA-only token."
    );
  }
  if (!hasRsa && options.allowPostQuantumOnly && keys.length > 1) {
    throw new Error("A post-quantum-only release accepts exactly one ML-DSA-65 private key.");
  }
  if (!hasRsa && !hasMlDsa) {
    throw new Error("No supported signing keys were provided.");
  }

  return keyPaths;
}

export default async function sign(
  privateKeyPath: string | string[] | null | undefined,
  updateContentsPath: string,
  log: (message: string) => void = console.log,
  options: SignOptions = {}
): Promise<void> {
  let keyPaths: string[] | null;
  try {
    keyPaths = await validateSigningKeys(privateKeyPath, options);
  } catch (error) {
    return Promise.reject(error);
  }

  if (!keyPaths) {
    return Promise.resolve<void>(null);
  }

  try {
    if (!isDirectory(updateContentsPath)) {
      updateContentsPath = copyFileToTmpDir(updateContentsPath);
    }
  } catch (error) {
    return Promise.reject(error);
  }

  const signatureFilePath: string = path.join(updateContentsPath, METADATA_FILE_NAME);
  let prevSignatureExists = true;
  try {
    await fs.access(signatureFilePath, fs.constants.F_OK);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      prevSignatureExists = false;
    } else {
      return Promise.reject<void>(
        new Error(
          `Could not delete previous release signature at ${signatureFilePath}.
                Please, check your access rights.`
        )
      );
    }
  }

  if (prevSignatureExists) {
    log(`Deleting previous release signature at ${signatureFilePath}`);
    await fs.unlink(signatureFilePath);
  }

  const hash: string = await hashUtils.generatePackageHashFromDirectory(
    updateContentsPath,
    path.join(updateContentsPath, "..")
  );

  let keys: LoadedKey[];
  try {
    keys = [];
    for (const keyPath of keyPaths) {
      keys.push(await loadKey(keyPath));
    }
  } catch (error) {
    return Promise.reject(error);
  }

  const rsaKeys = keys.filter((key) => key.kind === "rsa");
  const hasMlDsa = keys.some((key) => key.kind === "ml-dsa-65");
  if (hasMlDsa) {
    try {
      assertNodeSupportsMlDsa();
    } catch (error) {
      return Promise.reject(error);
    }
  }

  if (rsaKeys.length === 0) {
    if (!options.allowPostQuantumOnly) {
      return Promise.reject(
        new Error(
          "A release without an RSA signing key needs --allowPostQuantumOnly. Published SDK verifiers reject an ML-DSA-only token."
        )
      );
    }
    if (!hasMlDsa) {
      return Promise.reject(new Error("No supported signing keys were provided."));
    }

    try {
      const innerClaims = { claimVersion: CLAIM_VERSION_NESTED, contentHash: hash };
      const token = await signNestedJws(keys[0], innerClaims);
      await fs.writeFile(signatureFilePath, token);
      log(`Generated a post-quantum-only release signature with ${keys[0].path} and wrote it to ${signatureFilePath}`);
      return;
    } catch (error) {
      return Promise.reject(error);
    }
  }

  const outerKey = rsaKeys[0];
  const otherKeys = keys.filter((key) => key !== outerKey);

  try {
    let signedJwt: string;
    if (otherKeys.length === 0) {
      const claims: CodeSigningClaims = {
        claimVersion: CLAIM_VERSION_RSA,
        contentHash: hash,
      };
      signedJwt = await signCompactRsa(claims, outerKey.privatePem);
      verifyCompactRsa(signedJwt, outerKey.publicKey);
      log(`Generated a release signature with ${outerKey.path} and wrote it to ${signatureFilePath}`);
    } else {
      const nestedClaims = { claimVersion: CLAIM_VERSION_NESTED, contentHash: hash };
      const sigs: string[] = [];
      for (const key of otherKeys) {
        sigs.push(await signNestedJws(key, nestedClaims));
      }
      const claims: CodeSigningClaims = {
        claimVersion: CLAIM_VERSION_NESTED,
        contentHash: hash,
        sigs,
      };
      signedJwt = await new Promise<string>((resolve, reject) => {
        jwt.sign(claims, outerKey.privatePem, { algorithm: "RS256" }, (err: Error | null, token?: string) => {
          if (err || !token) {
            reject(new Error("The specified signing key file was not valid"));
            return;
          }
          resolve(token);
        });
      });
      verifyCompactRsa(signedJwt, outerKey.publicKey);
      log(
        `Generated a nested release signature; outer RS256 key is ${outerKey.path}; wrote it to ${signatureFilePath}`
      );
    }

    await fs.writeFile(signatureFilePath, signedJwt);
  } catch (error) {
    return Promise.reject(error);
  }
}
