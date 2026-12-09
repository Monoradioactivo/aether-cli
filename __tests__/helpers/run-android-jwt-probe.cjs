const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const NIMBUS_VERSIONS = ["9.37.4", "10.0.2", "10.9.1", "10.10"];
const MAVEN = "https://repo1.maven.org/maven2/com/nimbusds/nimbus-jose-jwt";

function ensureJar(version, cacheDir) {
  const jarName = `nimbus-jose-jwt-${version}.jar`;
  const jarPath = path.join(cacheDir, jarName);
  if (fs.existsSync(jarPath) && fs.statSync(jarPath).size > 0) {
    return jarPath;
  }
  fs.mkdirSync(cacheDir, { recursive: true });
  const url = `${MAVEN}/${version}/${jarName}`;
  const result = spawnSync("curl", ["-fsSL", "-o", jarPath, url], { encoding: "utf8" });
  if (result.status !== 0) {
    throw new Error(`Failed to download ${url}: ${result.stderr || result.error}`);
  }
  return jarPath;
}

function runAndroidJwtProbe({ contentHash, rsaPublicPem, tokens, cacheDir }) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "aether-android-jwt-"));
  const outDir = path.join(work, "out");
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(work, "content-hash.txt"), contentHash);
  fs.writeFileSync(path.join(work, "rsa-public.pem"), rsaPublicPem);
  fs.writeFileSync(
    path.join(work, "tokens.tsv"),
    Object.entries(tokens)
      .map(([name, token]) => `${name}\t${token}`)
      .join("\n") + "\n"
  );

  const probeSrc = path.join(__dirname, "android-jwt-probe", "ProbeAndroidVerifier.java");
  const results = {};
  const jarCache =
    cacheDir ||
    process.env.AETHER_NIMBUS_CACHE ||
    path.join(os.homedir(), "dev", "scratchpad", "cli-dual-release-signing", "nimbus-cache");

  for (const version of NIMBUS_VERSIONS) {
    const jar = ensureJar(version, jarCache);
    const compile = spawnSync("javac", ["-cp", jar, "-d", outDir, probeSrc], { encoding: "utf8" });
    if (compile.status !== 0) {
      throw new Error(`javac failed for nimbus ${version}: ${compile.stderr}`);
    }
    const run = spawnSync("java", ["-cp", `${outDir}${path.delimiter}${jar}`, "ProbeAndroidVerifier", work], {
      encoding: "utf8",
    });
    if (run.status !== 0) {
      throw new Error(`java probe failed for nimbus ${version}: ${run.stderr}`);
    }
    const parsed = {};
    for (const line of run.stdout.split("\n")) {
      const idx = line.indexOf(": ");
      if (idx === -1) continue;
      parsed[line.slice(0, idx)] = line.slice(idx + 2).trim();
    }
    results[version] = parsed;
  }

  fs.rmSync(work, { recursive: true, force: true });
  return results;
}

module.exports = { runAndroidJwtProbe, NIMBUS_VERSIONS };
