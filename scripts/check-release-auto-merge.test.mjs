import test from "node:test";
import assert from "node:assert/strict";
import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  mkdirSync,
  symlinkSync,
  writeFileSync,
  readFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import { REQUIRED_TEST_CHECK } from "./release-auto-merge-gate.mjs";
import {
  headAtTime,
  holdCommentMarker,
  isGitHubSquashCommit,
  isSquashOfHead,
  isWithinPullLifetime,
  squashPullNumberOf,
} from "./check-release-auto-merge.mjs";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const scriptPath = join(scriptDir, "check-release-auto-merge.mjs");
const scriptUrl = pathToFileURL(scriptPath).href;

const REPO = "Monoradioactivo/release-gate-fixture";
const BASE_TAG = "v3.12.27";
const APP_TOKEN = "stub-app-token";
const CHECKS_TOKEN = "stub-checks-token";
const MERGE_SHA = "76b2aee4ded8d5269678645f543e024b98ae51d4";
const HEAD_SHA = "d47ca4779e01583ee51d3426890325ba99232392";
const SPAWN_TIMEOUT_MS = 30_000;

const STUB = [
  "#!/bin/sh",
  'case " $* " in',
  '  *"/git/commits/"*"committedAt"*) printf "%s" "$STUB_SQUASH_COMMIT"; exit 0 ;;',
  '  *"/git/commits/$STUB_HEAD_SHA "*) printf "%s" "$STUB_HEAD_COMMIT"; exit 0 ;;',
  '  *" --paginate repos/"*"/activity?ref=refs%2Fheads%2F$STUB_HEAD_REF&"*) printf "%s" "$STUB_BRANCH_ACTIVITY"; exit 0 ;;',
  '  *"/activity?"*) echo "stub: refusing activity for another ref" >&2; exit 1 ;;',
  '  *"/compare/"*"...$STUB_HEAD_SHA "*"merge_base_commit"*) printf "%s" "$STUB_SQUASH_COMPARE"; exit 0 ;;',
  '  *"/compare/"*) printf "%s" "$STUB_COMPARE"; exit 0 ;;',
  '  *"/releases/latest"*) printf "%s" "$STUB_LATEST_TAG"; exit 0 ;;',
  '  *"/contents/package.json"*)',
  '    if [ "$STUB_PACKAGE_MISSING" = "1" ]; then',
  '      echo "gh: Not Found (HTTP 404)" >&2',
  "      exit 1",
  "    fi",
  '    case " $* " in',
  '      *"ref=main "*) printf "%s" "$STUB_PACKAGE_BASE" ;;',
  '      *) printf "%s" "$STUB_PACKAGE_HEAD" ;;',
  "    esac",
  "    exit 0",
  "    ;;",
  '  *"/contents/"*)',
  '    if [ "$STUB_CONTENTS_FAIL" = "1" ]; then',
  '      echo "stub: refusing contents" >&2',
  "      exit 1",
  "    fi",
  '    if [ "$STUB_MANIFEST_MISSING" = "1" ]; then',
  '      echo "gh: Not Found (HTTP 404)" >&2',
  "      exit 1",
  "    fi",
  '    case " $* " in',
  '      *"ref=main "*) printf "%s" "$STUB_MANIFEST_BASE" ;;',
  '      *) printf "%s" "$STUB_MANIFEST_HEAD" ;;',
  "    esac",
  "    exit 0",
  "    ;;",
  '  *"/issues/"*"/events"*)',
  '    if [ -n "$STUB_EVENTS_FAIL_FOR_TOKEN" ] && [ "$GH_TOKEN" = "$STUB_EVENTS_FAIL_FOR_TOKEN" ]; then',
  '      echo "stub: refusing events for this token" >&2',
  "      exit 1",
  "    fi",
  '    if [ "$STUB_EVENTS_FAIL_ALWAYS" = "1" ]; then',
  '      echo "stub: refusing events" >&2',
  "      exit 1",
  "    fi",
  '    printf "%s" "$STUB_EVENTS"',
  "    exit 0",
  "    ;;",
  '  *"/commits/$STUB_PINNED_CHECK_SHA/check-runs"*) printf "%s" "$STUB_PINNED_CHECK_RUNS"; exit 0 ;;',
  '  *"/check-runs"*)',
  '    if [ "$STUB_CHECK_RUNS_UNEXPECTED" = "1" ]; then',
  '      echo "UNEXPECTED_CHECK_RUNS_CALL" >&2',
  "      exit 1",
  "    fi",
  '    if [ -n "$STUB_CHECK_RUNS_FAIL_FOR_TOKEN" ] && [ "$GH_TOKEN" = "$STUB_CHECK_RUNS_FAIL_FOR_TOKEN" ]; then',
  '      echo "stub: refusing check-runs for this token" >&2',
  "      exit 1",
  "    fi",
  '    printf "%s" "$STUB_CHECK_RUNS"',
  "    exit 0",
  "    ;;",
  '  *"/commits/"*"/pulls"*) printf "%s" "$STUB_COMMIT_PULLS"; exit 0 ;;',
  '  *"/pulls/"*"headRepo"*) printf "%s" "$STUB_SQUASH_PULL"; exit 0 ;;',
  '  *"/pulls/"*)',
  '    if [ "$STUB_RELEASE_PR_FAIL" = "1" ]; then',
  '      echo "stub: refusing the release pull request read" >&2',
  "      exit 1",
  "    fi",
  '    printf "%s" "$STUB_RELEASE_PR"',
  "    exit 0",
  "    ;;",
  "esac",
  'echo "unexpected gh: $*" >&2',
  "exit 1",
  "",
].join("\n");

function compareBody(commits, total = commits.length) {
  return JSON.stringify({ total, commits });
}

function commitPulls(pr) {
  return JSON.stringify([pr]);
}

const SUCCESSFUL_TEST_CHECK = JSON.stringify({
  total: 1,
  runs: [
    {
      name: REQUIRED_TEST_CHECK,
      app: "github-actions",
      status: "completed",
      conclusion: "success",
      completed_at: "2026-09-10T19:43:43Z",
    },
  ],
});

function ndjson(events) {
  return events.map((event) => JSON.stringify(event)).join("\n");
}

function manifest(version) {
  return Buffer.from(JSON.stringify({ ".": version })).toString("base64");
}

function packageJson(version) {
  return Buffer.from(JSON.stringify({ name: "fixture", version })).toString("base64");
}

const RELEASE_PR_REFS = JSON.stringify({
  head: "release-please--branches--main--components--fixture",
  base: "main",
  sha: HEAD_SHA,
});

function runGate({ args = ["0", BASE_TAG], env = {}, repo = REPO } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "release-gate-"));
  const bin = join(dir, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "gh"), STUB, { mode: 0o755 });
  const output = join(dir, "github_output");
  writeFileSync(output, "");

  const childEnv = {
    PATH: bin,
    GITHUB_OUTPUT: output,
    GH_TOKEN: APP_TOKEN,
    STUB_COMPARE: "",
    STUB_LATEST_TAG: "",
    STUB_COMMIT_PULLS: "",
    STUB_SQUASH_COMMIT: "",
    STUB_SQUASH_PULL: "",
    STUB_HEAD_REF: "",
    STUB_BRANCH_ACTIVITY: "",
    STUB_HEAD_SHA: "",
    STUB_HEAD_COMMIT: "",
    STUB_SQUASH_COMPARE: "",
    STUB_PINNED_CHECK_SHA: "",
    STUB_PINNED_CHECK_RUNS: "",
    STUB_EVENTS: "",
    STUB_CHECK_RUNS: SUCCESSFUL_TEST_CHECK,
    STUB_RELEASE_PR: RELEASE_PR_REFS,
    STUB_MANIFEST_BASE: manifest("3.15.1"),
    STUB_MANIFEST_HEAD: manifest("3.15.2"),
    STUB_PACKAGE_BASE: packageJson("1.3.0"),
    STUB_PACKAGE_HEAD: packageJson("1.4.0"),
    ...env,
  };
  if (repo !== null) childEnv.GITHUB_REPOSITORY = repo;

  const result = spawnSync(process.execPath, [scriptPath, ...args], {
    env: childEnv,
    encoding: "utf8",
    timeout: SPAWN_TIMEOUT_MS,
    stdio: ["ignore", "pipe", "pipe"],
  });
  assert.equal(result.error, undefined, `the gate could not be spawned: ${result.error && result.error.message}`);
  assert.notEqual(result.signal, "SIGTERM", "the gate did not finish inside the spawn timeout");
  assert.doesNotMatch(
    result.stderr,
    /unexpected gh:/,
    `the gate asked the stub something it does not answer: ${result.stderr}`,
  );

  return {
    status: result.status,
    stdout: result.stdout,
    stderr: result.stderr,
    output: readFileSync(output, "utf8"),
    verdict: result.stdout.trim() ? JSON.parse(result.stdout) : null,
  };
}

function labelVouchedCommit(overrides = {}) {
  return {
    STUB_COMPARE: compareBody([{ sha: MERGE_SHA, message: "fix(acquisition): bound the redis read" }]),
    STUB_COMMIT_PULLS: commitPulls({
      number: 376,
      labels: ["brief-verified"],
      headSha: HEAD_SHA,
      author: "Monoradioactivo",
    }),
    ...overrides,
  };
}

test("a label-vouched commit with a successful Test check is blessed", () => {
  const run = runGate({
    env: labelVouchedCommit({
      STUB_EVENTS: ndjson([{ actor: "Monoradioactivo", at: "2026-09-10T19:49:24Z" }]),
    }),
  });

  assert.equal(run.status, 0);
  assert.equal(run.verdict.ok, true);
  assert.equal(run.verdict.commits[0].via, "brief-verified label");
  assert.match(run.output, /^ok=true$/m);
  assert.match(run.output, /^reasons<<GATE_[0-9a-f]{32}$/m);
  assert.match(run.output, /^marker=<!-- release-auto-merge-gate:[0-9a-f]{16} -->$/m);
  assert.match(run.output, /^head=$/m);
});

test("a gate run for a release pull request writes the evaluated head for the hold step", () => {
  const run = runGate({
    args: ["448", BASE_TAG],
    env: labelVouchedCommit({
      STUB_EVENTS: ndjson([{ actor: "Monoradioactivo", at: "2026-09-10T19:49:24Z" }]),
    }),
  });
  assert.equal(run.status, 0);
  assert.match(run.output, new RegExp(`^head=${HEAD_SHA}$`, "m"));
});

function markerOf(run) {
  const line = run.output.match(/^marker=(.*)$/m);
  assert.ok(line, "the gate wrote no marker line, so the hold step falls back to once per pull request");
  return line[1];
}

function reasonsOf(run) {
  const block = run.output.match(/^reasons<<(GATE_[0-9a-f]{32})\n([\s\S]*?)\n\1$/m);
  assert.ok(block, "the gate wrote no reasons block");
  return block[2];
}

function heldBy(actor) {
  return runGate({ env: labelVouchedCommit({ STUB_EVENTS: ndjson([{ actor, at: "2026-09-11T08:00:00Z" }]) }) });
}

test("the marker the gate writes digests the reason list it wrote beside it", () => {
  const held = heldBy("drive-by");
  assert.equal(held.verdict.ok, false);
  assert.match(reasonsOf(held), /applied by drive-by/);
  assert.equal(markerOf(held), holdCommentMarker(reasonsOf(held)));
});

test("two different held reason lists carry two different markers", () => {
  const one = heldBy("drive-by");
  const other = heldBy("someone-else");
  assert.equal(one.verdict.ok, false);
  assert.equal(other.verdict.ok, false);
  assert.notEqual(one.verdict.reasons[0], other.verdict.reasons[0]);
  assert.notEqual(markerOf(one), markerOf(other));
});

test("the same held reason list carries the same marker on a later run", () => {
  assert.equal(markerOf(heldBy("drive-by")), markerOf(heldBy("drive-by")));
});

test("every line of a multi-page NDJSON body is parsed, not just the first", () => {
  const run = runGate({
    env: labelVouchedCommit({
      STUB_EVENTS: ndjson([
        { actor: "Monoradioactivo", at: "2026-09-01T10:00:00Z" },
        { actor: "Monoradioactivo", at: "2026-09-02T10:00:00Z" },
        { actor: "Monoradioactivo", at: "2026-09-03T10:00:00Z" },
        { actor: "Monoradioactivo", at: "2026-09-04T10:00:00Z" },
        { actor: "Monoradioactivo", at: "2026-09-05T10:00:00Z" },
        { actor: "Monoradioactivo", at: "2026-09-06T10:00:00Z" },
        { actor: "drive-by", at: "2026-09-07T10:00:00Z" },
      ]),
    }),
  });

  assert.equal(run.verdict.ok, false);
  assert.equal(run.verdict.commits[0].refusedLabel, true);
  assert.equal(run.verdict.commits[0].labelActor, "drive-by");
});

test("the newest labeled event decides, even when it arrives first in the stream", () => {
  const run = runGate({
    env: labelVouchedCommit({
      STUB_EVENTS: ndjson([
        { actor: "drive-by", at: "2026-09-11T08:00:00Z" },
        { actor: "Monoradioactivo", at: "2026-09-10T19:49:24Z" },
      ]),
    }),
  });

  assert.equal(run.verdict.ok, false);
  assert.equal(run.verdict.commits[0].labelActor, "drive-by");
  assert.match(run.verdict.reasons[0], /applied by drive-by, whose vouch this gate does not accept/);
});

test("the newest labeled event decides when it arrives last in the stream too", () => {
  const run = runGate({
    env: labelVouchedCommit({
      STUB_EVENTS: ndjson([
        { actor: "drive-by", at: "2026-09-10T19:49:24Z" },
        { actor: "Monoradioactivo", at: "2026-09-11T08:00:00Z" },
      ]),
    }),
  });

  assert.equal(run.verdict.ok, true);
  assert.equal(run.verdict.commits[0].via, "brief-verified label");
});

test("a malformed NDJSON line refuses the release instead of blessing it", () => {
  const run = runGate({
    env: labelVouchedCommit({
      STUB_EVENTS: [
        JSON.stringify({ actor: "Monoradioactivo", at: "2026-09-10T19:49:24Z" }),
        "not json at all",
      ].join("\n"),
    }),
  });

  assert.equal(run.verdict.ok, false);
  assert.equal(run.verdict.commits[0].unresolved, true);
  assert.match(run.stderr, /reading brief-verified events on #376 with token 1 of 1 failed/);
  assert.match(run.verdict.reasons[0], /could not establish whether/);
});

test("an empty labeled-event read refuses the release and says why", () => {
  const run = runGate({
    env: labelVouchedCommit({ STUB_EVENTS: "" }),
  });

  assert.equal(run.verdict.ok, false);
  assert.equal(run.verdict.commits[0].unresolved, true);
  assert.match(run.stderr, /#376 carries the brief-verified label but no labeled event names it/);
});

test("the second token is tried when the first fails, and its read decides", () => {
  const run = runGate({
    env: labelVouchedCommit({
      CHECKS_GH_TOKEN: CHECKS_TOKEN,
      STUB_EVENTS_FAIL_FOR_TOKEN: APP_TOKEN,
      STUB_EVENTS: ndjson([{ actor: "Monoradioactivo", at: "2026-09-10T19:49:24Z" }]),
    }),
  });

  assert.match(run.stderr, /with token 1 of 2 failed/);
  assert.doesNotMatch(run.stderr, /with token 2 of 2 failed/);
  assert.equal(run.verdict.ok, true);
  assert.equal(run.verdict.commits[0].via, "brief-verified label");
});

test("both tokens failing refuses the release", () => {
  const run = runGate({
    env: labelVouchedCommit({
      CHECKS_GH_TOKEN: CHECKS_TOKEN,
      STUB_EVENTS_FAIL_ALWAYS: "1",
    }),
  });

  assert.match(run.stderr, /with token 1 of 2 failed/);
  assert.match(run.stderr, /with token 2 of 2 failed/);
  assert.equal(run.verdict.ok, false);
  assert.equal(run.verdict.commits[0].unresolved, true);
});

test("only one token is tried when CHECKS_GH_TOKEN is unset", () => {
  const run = runGate({
    env: labelVouchedCommit({ STUB_EVENTS_FAIL_ALWAYS: "1" }),
  });

  assert.match(run.stderr, /with token 1 of 1 failed/);
  assert.doesNotMatch(run.stderr, /token 2 of/);
  assert.equal(run.verdict.ok, false);
});

test("a check-runs read the API says is truncated refuses the release", () => {
  const run = runGate({
    env: labelVouchedCommit({
      STUB_EVENTS: ndjson([{ actor: "Monoradioactivo", at: "2026-09-10T19:49:24Z" }]),
      STUB_CHECK_RUNS: JSON.stringify({
        total: 2,
        runs: [
          {
            name: REQUIRED_TEST_CHECK,
            app: "github-actions",
            status: "completed",
            conclusion: "success",
            completed_at: "2026-09-10T19:43:43Z",
          },
        ],
      }),
    }),
  });

  assert.equal(run.verdict.ok, false);
  assert.equal(run.verdict.commits[0].unresolved, true);
  assert.doesNotMatch(run.stderr, /no labeled event names it/);
  assert.doesNotMatch(run.stderr, /reading brief-verified events/);
});

test("a failed Test check refuses the release and names the conclusion", () => {
  const run = runGate({
    env: labelVouchedCommit({
      STUB_EVENTS: ndjson([{ actor: "Monoradioactivo", at: "2026-09-10T19:49:24Z" }]),
      STUB_CHECK_RUNS: JSON.stringify({
        total: 1,
        runs: [
          {
            name: REQUIRED_TEST_CHECK,
            app: "github-actions",
            status: "completed",
            conclusion: "failure",
            completed_at: "2026-09-10T19:43:43Z",
          },
        ],
      }),
    }),
  });

  assert.equal(run.verdict.ok, false);
  assert.equal(run.verdict.commits[0].missingTest, true);
  assert.equal(run.verdict.commits[0].testConclusion, "failure");
});

test("a Brief-Verified trailer is vouched without reading labeled events", () => {
  const run = runGate({
    env: {
      STUB_COMPARE: compareBody([
        {
          sha: MERGE_SHA,
          message: "fix(acquisition): bound the redis read\n\nBrief-Verified: acquisition-redis-read-bound",
        },
      ]),
      STUB_COMMIT_PULLS: commitPulls({
        number: 376,
        labels: ["brief-verified"],
        headSha: HEAD_SHA,
        author: "Monoradioactivo",
      }),
      STUB_EVENTS_FAIL_ALWAYS: "1",
    },
  });

  assert.equal(run.verdict.ok, true);
  assert.equal(run.verdict.commits[0].via, "Brief-Verified trailer");
  assert.doesNotMatch(run.stderr, /reading brief-verified events/);
});

test("an unlabelled Renovate pull request is refused without any Test check being read", () => {
  const run = runGate({
    env: {
      STUB_COMPARE: compareBody([{ sha: MERGE_SHA, message: "chore(deps): bump pg to 8.16.4" }]),
      STUB_COMMIT_PULLS: commitPulls({
        number: 376,
        labels: [],
        headSha: HEAD_SHA,
        author: "renovate[bot]",
      }),
      STUB_CHECK_RUNS_UNEXPECTED: "1",
    },
  });

  assert.equal(run.verdict.ok, false);
  assert.match(run.verdict.reasons[0], /#376 .*carries neither a Brief-Verified trailer nor the brief-verified label/);
  assert.doesNotMatch(run.stderr, /UNEXPECTED_CHECK_RUNS_CALL/);
});

test("a Renovate pull request labelled by the release vouch bot is blessed", () => {
  const run = runGate({
    env: {
      STUB_COMPARE: compareBody([{ sha: MERGE_SHA, message: "chore(deps): bump pg to 8.16.4" }]),
      STUB_COMMIT_PULLS: commitPulls({
        number: 376,
        labels: ["brief-verified"],
        headSha: HEAD_SHA,
        author: "renovate[bot]",
      }),
      STUB_EVENTS: ndjson([{ actor: "aether-release-vouch[bot]", at: "2026-10-19T13:20:00Z" }]),
    },
  });

  assert.equal(run.verdict.ok, true);
  assert.equal(run.verdict.commits[0].via, "brief-verified label");
});

test("an unvouched commit is refused without any Test check being read", () => {
  const run = runGate({
    env: {
      STUB_COMPARE: compareBody([{ sha: MERGE_SHA, message: "fix(acquisition): bound the redis read" }]),
      STUB_COMMIT_PULLS: commitPulls({
        number: 376,
        labels: [],
        headSha: HEAD_SHA,
        author: "Monoradioactivo",
      }),
      STUB_CHECK_RUNS_UNEXPECTED: "1",
    },
  });

  assert.equal(run.verdict.ok, false);
  assert.match(run.verdict.reasons[0], /carries neither a Brief-Verified trailer nor the brief-verified label/);
  assert.doesNotMatch(run.stderr, /UNEXPECTED_CHECK_RUNS_CALL/);
});

test("a commit belonging to no merged pull request is refused", () => {
  const run = runGate({
    env: {
      STUB_COMPARE: compareBody([{ sha: MERGE_SHA, message: "fix(acquisition): bound the redis read" }]),
      STUB_COMMIT_PULLS: "[]",
    },
  });

  assert.equal(run.verdict.ok, false);
  assert.match(run.verdict.reasons[0], /carries no Brief-Verified trailer and belongs to no pull request/);
});

const SQUASH_SHA = "962cee93413532128dcdc347b720011d430cca94";
const SQUASH_PARENT = "28db0e6fa000000000000000000000000000beef";
const SQUASH_TREE = "f695ab75230be548e1a01f8bcb8a298fe967fcd0";
const SQUASHED_HEAD = "93c5944aa000000000000000000000000000cafe";
const SQUASH_MESSAGE = "feat(api): dry-run routes (#613)\n\nBrief-Verified: server-rollback-dry-run-release-audit";

function testCheckConcluded(conclusion) {
  return JSON.stringify({
    total: 1,
    runs: [
      {
        name: REQUIRED_TEST_CHECK,
        app: "github-actions",
        status: "completed",
        conclusion,
        completed_at: "2026-11-25T15:40:00Z",
      },
    ],
  });
}

const SQUASH_BRANCH_UPDATE = "25abf2e6951872892a244d48cb45fa1ea7d8a1cd";
const SQUASH_HEAD_REF = "feat/server-rollback-dry-run-release-audit";
const SQUASH_WRITTEN_AT = "2026-11-25T15:44:05Z";
const DELETED_HEAD = "0000000000000000000000000000000000000000";

function squashPull(overrides = {}) {
  return JSON.stringify({
    number: 613,
    base: "main",
    headRef: SQUASH_HEAD_REF,
    headRepo: REPO,
    createdAt: "2026-11-25T15:37:42Z",
    closedAt: "2026-11-25T21:55:13Z",
    labels: [],
    author: "Monoradioactivo",
    ...overrides,
  });
}

function squashCommit(overrides = {}) {
  return JSON.stringify({
    tree: SQUASH_TREE,
    parents: [SQUASH_PARENT],
    verified: true,
    committerEmail: "noreply@github.com",
    committedAt: SQUASH_WRITTEN_AT,
    ...overrides,
  });
}

function unlinkedSquash(overrides = {}) {
  return {
    STUB_CHECK_RUNS: testCheckConcluded("failure"),
    STUB_PINNED_CHECK_SHA: SQUASHED_HEAD,
    STUB_PINNED_CHECK_RUNS: testCheckConcluded("success"),
    STUB_COMPARE: compareBody([{ sha: SQUASH_SHA, message: SQUASH_MESSAGE }]),
    STUB_COMMIT_PULLS: "[]",
    STUB_SQUASH_COMMIT: squashCommit(),
    STUB_SQUASH_PULL: squashPull(),
    STUB_HEAD_REF: encodeURIComponent(SQUASH_HEAD_REF),
    STUB_BRANCH_ACTIVITY: ndjson([
      { timestamp: "2026-11-25T21:55:15Z", after: DELETED_HEAD },
      { timestamp: "2026-11-25T21:47:52Z", after: SQUASH_BRANCH_UPDATE },
      { timestamp: "2026-11-25T15:37:22Z", after: SQUASHED_HEAD },
    ]),
    STUB_HEAD_SHA: SQUASHED_HEAD,
    STUB_HEAD_COMMIT: JSON.stringify({ tree: SQUASH_TREE }),
    STUB_SQUASH_COMPARE: JSON.stringify({ status: "diverged", mergeBase: SQUASH_PARENT }),
    ...overrides,
  };
}

test("GitHub's squash of a merged pull request it left unlinked is judged as that pull request", () => {
  const run = runGate({ env: unlinkedSquash() });

  assert.equal(run.verdict.ok, true, run.stdout);
  assert.deepEqual(run.verdict.commits[0], {
    sha: SQUASH_SHA.slice(0, 7),
    pr: 613,
    subject: "feat(api): dry-run routes (#613)",
    blessed: true,
    via: "Brief-Verified trailer",
  });
  assert.match(run.stderr, /GitHub wrote it as the squash of #613, whose head 93c5944 at that moment has the same tree on the same base/);
});

test("an unlinked squash whose matching head failed its test check is refused", () => {
  const run = runGate({ env: unlinkedSquash({ STUB_PINNED_CHECK_RUNS: testCheckConcluded("failure") }) });

  assert.equal(run.verdict.ok, false);
  assert.match(run.verdict.reasons[0], /#613 \(962cee9\) has no successful .* check \(conclusion: failure\)/);
});

test("an unlinked squash is judged on the head its branch had when GitHub wrote it, whatever came later", () => {
  const rewritten = "a1b2c3d4e5f60000000000000000000000000000";
  const run = runGate({
    env: unlinkedSquash({
      STUB_BRANCH_ACTIVITY: ndjson([
        { timestamp: "2026-11-25T18:00:00Z", after: rewritten },
        { timestamp: "2026-11-25T15:44:05Z", after: SQUASHED_HEAD },
        { timestamp: "2026-11-25T15:30:00Z", after: "b2c3d4e5f6a10000000000000000000000000000" },
      ]),
    }),
  });

  assert.equal(run.verdict.ok, true, run.stdout);
  assert.match(run.stderr, /whose head 93c5944 at that moment/);
});

test("an unlinked squash of a pull request closed without merging is still judged as that pull request", () => {
  const run = runGate({ env: unlinkedSquash({ STUB_SQUASH_PULL: squashPull({ merged: false, state: "closed" }) }) });

  assert.equal(run.verdict.ok, true, run.stdout);
  assert.equal(run.verdict.commits[0].pr, 613);
});

test("an unlinked squash vouched by its pull request's label needs an allowed label actor", () => {
  const unlabelledMessage = "chore(deps): bump pg to 8.16.4 (#613)";
  const labelled = (actor) =>
    runGate({
      env: unlinkedSquash({
        STUB_COMPARE: compareBody([{ sha: SQUASH_SHA, message: unlabelledMessage }]),
        STUB_SQUASH_PULL: squashPull({ labels: ["brief-verified"], author: "renovate[bot]" }),
        STUB_EVENTS: ndjson([{ actor, at: "2026-11-25T15:30:00Z" }]),
      }),
    });

  assert.equal(labelled("aether-release-vouch[bot]").verdict.ok, true);
  const refused = labelled("someone-else");
  assert.equal(refused.verdict.ok, false);
  assert.match(refused.verdict.reasons[0], /applied by someone-else, whose vouch this gate does not accept/);
});

const UNLINKED_REFUSALS = [
  ["a subject naming no pull request", { STUB_COMPARE: compareBody([{ sha: SQUASH_SHA, message: "feat(api): dry-run routes\n\nBrief-Verified: x" }]) }],
  ["an unsigned commit", { STUB_SQUASH_COMMIT: squashCommit({ verified: false }) }],
  ["a commit someone else committed", { STUB_SQUASH_COMMIT: squashCommit({ committerEmail: "someone@example.com" }) }],
  ["a merge commit", { STUB_SQUASH_COMMIT: squashCommit({ parents: [SQUASH_PARENT, SQUASHED_HEAD] }) }],
  ["a commit with no readable commit time", { STUB_SQUASH_COMMIT: squashCommit({ committedAt: "not a date" }) }],
  ["a pull request merged into another branch", { STUB_SQUASH_PULL: squashPull({ base: "develop" }) }],
  ["a pull request read that answers another number", { STUB_SQUASH_PULL: squashPull({ number: 612 }) }],
  ["a pull request from a fork", { STUB_SQUASH_PULL: squashPull({ headRepo: "someone/fork" }) }],
  ["a pull request whose fork is gone", { STUB_SQUASH_PULL: squashPull({ headRepo: null }) }],
  ["a pull request opened after the commit was written", { STUB_SQUASH_PULL: squashPull({ createdAt: "2026-11-25T16:00:00Z" }) }],
  ["a pull request closed before the commit was written", { STUB_SQUASH_PULL: squashPull({ closedAt: "2026-11-25T15:40:00Z" }) }],
  ["a branch with two heads in the second before the commit", { STUB_BRANCH_ACTIVITY: ndjson([{ timestamp: "2026-11-25T15:40:00Z", after: SQUASHED_HEAD }, { timestamp: "2026-11-25T15:40:00Z", after: "c3d4e5f6a1b20000000000000000000000000000" }]) }],
  ["a branch with no activity before the commit", { STUB_BRANCH_ACTIVITY: ndjson([{ timestamp: "2026-11-25T16:00:00Z", after: SQUASHED_HEAD }]) }],
  ["a branch deleted before the commit", { STUB_BRANCH_ACTIVITY: ndjson([{ timestamp: "2026-11-25T15:40:00Z", after: DELETED_HEAD }, { timestamp: "2026-11-25T15:37:22Z", after: SQUASHED_HEAD }]) }],
  ["a head at that moment with another tree", { STUB_HEAD_COMMIT: JSON.stringify({ tree: "0000000000000000000000000000000000000002" }) }],
  ["a head at that moment that already contains the commit", { STUB_SQUASH_COMPARE: JSON.stringify({ status: "ahead", mergeBase: SQUASH_SHA }) }],
  ["a head at that moment on another base", { STUB_SQUASH_COMPARE: JSON.stringify({ status: "diverged", mergeBase: "1111111111111111111111111111111111111111" }) }],
];

for (const [shape, overrides] of UNLINKED_REFUSALS) {
  test(`an unlinked commit is still refused as belonging to no pull request when it is ${shape}`, () => {
    const run = runGate({
      env: unlinkedSquash({ STUB_CHECK_RUNS_UNEXPECTED: "1", STUB_PINNED_CHECK_SHA: "", ...overrides }),
    });

    assert.equal(run.verdict.ok, false);
    assert.equal(run.verdict.commits[0].pr, null);
    assert.match(run.verdict.reasons[0], /belongs to no pull request/);
    assert.doesNotMatch(run.stderr, /UNEXPECTED_CHECK_RUNS_CALL/);
  });
}

for (const [read, overrides] of [
  ["the commit", { STUB_SQUASH_COMMIT: "" }],
  ["the pull request", { STUB_SQUASH_PULL: "" }],
  ["the head commit", { STUB_HEAD_COMMIT: "" }],
  ["the comparison", { STUB_SQUASH_COMPARE: "" }],
  ["the branch activity", { STUB_HEAD_REF: "" }],
]) {
  test(`an unlinked squash is unresolved, never accepted, when ${read} cannot be read`, () => {
    const run = runGate({ env: unlinkedSquash(overrides) });

    assert.equal(run.verdict.ok, false);
    assert.match(run.verdict.reasons[0], /could not establish whether 962cee9 was verified/);
  });
}

test("the squash pull request number is the one the subject ends with", () => {
  assert.equal(squashPullNumberOf("feat(api): x (#613)\n\nbody (#1)"), 613);
  assert.equal(squashPullNumberOf("feat(api): x (#613) "), 613);
  assert.equal(squashPullNumberOf("feat(api): x (#613) and more"), null);
  assert.equal(squashPullNumberOf("feat(api): x (#0)"), null);
  assert.equal(squashPullNumberOf("feat(api): x"), null);
  assert.equal(squashPullNumberOf(null), null);
});

test("only a single-parent commit GitHub signed counts as its squash", () => {
  const signed = { tree: SQUASH_TREE, parents: [SQUASH_PARENT], verified: true, committerEmail: "noreply@github.com" };
  assert.equal(isGitHubSquashCommit(signed), true);
  assert.equal(isGitHubSquashCommit({ ...signed, verified: "true" }), false);
  assert.equal(isGitHubSquashCommit({ ...signed, tree: "" }), false);
  assert.equal(isGitHubSquashCommit({ ...signed, parents: [] }), false);
  assert.equal(isGitHubSquashCommit(null), false);
});

test("a head matches the squash only when it diverged from it at the squash's parent", () => {
  const squash = { parents: [SQUASH_PARENT] };
  assert.equal(isSquashOfHead({ status: "diverged", mergeBase: SQUASH_PARENT }, squash), true);
  assert.equal(isSquashOfHead({ status: "identical", mergeBase: SQUASH_PARENT }, squash), false);
  assert.equal(isSquashOfHead({ status: "behind", mergeBase: SQUASH_PARENT }, squash), false);
  assert.equal(isSquashOfHead(null, squash), false);
});

test("the head at a moment is the newest ref update at or before it, and a deletion means none", () => {
  const events = [
    { timestamp: "2026-11-25T21:55:15Z", after: DELETED_HEAD },
    { timestamp: "2026-11-25T15:44:05Z", after: "b" },
    { timestamp: "2026-11-25T15:37:22Z", after: "a" },
  ];
  assert.equal(headAtTime(events, "2026-11-25T15:44:05Z"), "b");
  assert.equal(headAtTime(events, "2026-11-25T15:44:04Z"), "a");
  assert.equal(headAtTime(events, "2026-11-25T22:00:00Z"), null);
  assert.equal(headAtTime(events, "2026-11-25T15:00:00Z"), null);
  assert.equal(headAtTime(events, "not a date"), null);
  assert.equal(headAtTime(null, "2026-11-25T15:44:05Z"), null);
  const tied = [
    { timestamp: "2026-11-25T15:40:00Z", after: "older" },
    { timestamp: "2026-11-25T15:40:00Z", after: "newer" },
  ];
  assert.equal(headAtTime(tied, "2026-11-25T15:44:05Z"), null);
  assert.equal(headAtTime(tied.slice().reverse(), "2026-11-25T15:44:05Z"), null);
  assert.equal(headAtTime([...tied, { timestamp: "2026-11-25T15:41:00Z", after: "c" }], "2026-11-25T15:44:05Z"), "c");
});

test("a moment counts for a pull request only between its opening and its closing", () => {
  const pull = { createdAt: "2026-11-25T15:37:42Z", closedAt: "2026-11-25T21:55:13Z" };
  assert.equal(isWithinPullLifetime(pull, "2026-11-25T15:44:05Z"), true);
  assert.equal(isWithinPullLifetime(pull, "2026-11-25T21:55:13Z"), true);
  assert.equal(isWithinPullLifetime(pull, "2026-11-25T15:37:41Z"), false);
  assert.equal(isWithinPullLifetime(pull, "2026-11-25T21:55:14Z"), false);
  assert.equal(isWithinPullLifetime({ ...pull, closedAt: null }, "2026-12-01T00:00:00Z"), true);
  assert.equal(isWithinPullLifetime({ ...pull, closedAt: "garbage" }, "2026-11-25T15:44:05Z"), false);
  assert.equal(isWithinPullLifetime({ ...pull, createdAt: null }, "2026-11-25T15:44:05Z"), false);
  assert.equal(isWithinPullLifetime(null, "2026-11-25T15:44:05Z"), false);
});

test("the base tag is read from the latest release when no tag argument is given", () => {
  const run = runGate({
    args: [],
    env: labelVouchedCommit({
      STUB_LATEST_TAG: BASE_TAG,
      STUB_EVENTS: ndjson([{ actor: "Monoradioactivo", at: "2026-09-10T19:49:24Z" }]),
    }),
  });

  assert.equal(run.verdict.baseTag, BASE_TAG);
  assert.equal(run.verdict.ok, true);
});

test("a release with no readable previous tag is refused", () => {
  const run = runGate({ args: [], env: { STUB_LATEST_TAG: "" } });

  assert.equal(run.verdict.ok, false);
  assert.equal(run.verdict.baseTag, null);
  assert.match(run.verdict.reasons[0], /no previous release tag was found/);
});

test("the release pull request shape reads a version from both sides", () => {
  const run = runGate({
    args: ["448", BASE_TAG],
    env: labelVouchedCommit({
      STUB_EVENTS: ndjson([{ actor: "Monoradioactivo", at: "2026-09-10T19:49:24Z" }]),
    }),
  });

  assert.equal(run.verdict.ok, true);
  assert.equal(run.verdict.releaseVersion, "3.15.2");
});

test("a major bump always needs a human", () => {
  const run = runGate({
    args: ["448", BASE_TAG],
    env: labelVouchedCommit({
      STUB_EVENTS: ndjson([{ actor: "Monoradioactivo", at: "2026-09-10T19:49:24Z" }]),
      STUB_MANIFEST_HEAD: manifest("4.0.0"),
    }),
  });

  assert.equal(run.verdict.ok, false);
  assert.match(run.verdict.reasons[0], /a major bump, 3\.15\.1 to 4\.0\.0, always needs a human/);
});

test("a manifest that cannot be read refuses the release", () => {
  const run = runGate({
    args: ["448", BASE_TAG],
    env: labelVouchedCommit({
      STUB_EVENTS: ndjson([{ actor: "Monoradioactivo", at: "2026-09-10T19:49:24Z" }]),
      STUB_CONTENTS_FAIL: "1",
    }),
  });

  assert.equal(run.verdict.ok, false);
  assert.equal(run.verdict.releaseVersion, null);
  assert.match(run.verdict.reasons[0], /could not read a valid version on both sides/);
});

test("a missing manifest falls back to package.json on both sides", () => {
  const run = runGate({
    args: ["448", BASE_TAG],
    env: labelVouchedCommit({
      STUB_EVENTS: ndjson([{ actor: "Monoradioactivo", at: "2026-09-10T19:49:24Z" }]),
      STUB_MANIFEST_MISSING: "1",
    }),
  });

  assert.equal(run.verdict.ok, true);
  assert.equal(run.verdict.releaseVersion, "1.4.0");
});

test("a major bump read from package.json still needs a human", () => {
  const run = runGate({
    args: ["448", BASE_TAG],
    env: labelVouchedCommit({
      STUB_EVENTS: ndjson([{ actor: "Monoradioactivo", at: "2026-09-10T19:49:24Z" }]),
      STUB_MANIFEST_MISSING: "1",
      STUB_PACKAGE_HEAD: packageJson("2.0.0"),
    }),
  });

  assert.equal(run.verdict.ok, false);
  assert.match(run.verdict.reasons[0], /a major bump, 1\.3\.0 to 2\.0\.0, always needs a human/);
});

test("a missing manifest and a missing package.json refuse the release", () => {
  const run = runGate({
    args: ["448", BASE_TAG],
    env: labelVouchedCommit({
      STUB_EVENTS: ndjson([{ actor: "Monoradioactivo", at: "2026-09-10T19:49:24Z" }]),
      STUB_MANIFEST_MISSING: "1",
      STUB_PACKAGE_MISSING: "1",
    }),
  });

  assert.equal(run.verdict.ok, false);
  assert.equal(run.verdict.releaseVersion, null);
  assert.match(run.verdict.reasons[0], /could not read a valid version on both sides/);
});

test("a manifest read that fails for another reason does not fall back to package.json", () => {
  const run = runGate({
    args: ["448", BASE_TAG],
    env: labelVouchedCommit({
      STUB_EVENTS: ndjson([{ actor: "Monoradioactivo", at: "2026-09-10T19:49:24Z" }]),
      STUB_CONTENTS_FAIL: "1",
    }),
  });

  assert.equal(run.verdict.ok, false);
  assert.equal(run.verdict.releaseVersion, null);
  assert.doesNotMatch(run.stderr, /Not Found/);
});

test("the Test check is read with the checks token, not the app token", () => {
  const run = runGate({
    env: labelVouchedCommit({
      CHECKS_GH_TOKEN: CHECKS_TOKEN,
      STUB_EVENTS: ndjson([{ actor: "Monoradioactivo", at: "2026-09-10T19:49:24Z" }]),
      STUB_CHECK_RUNS_FAIL_FOR_TOKEN: APP_TOKEN,
    }),
  });

  assert.equal(run.verdict.ok, true);
  assert.equal(run.verdict.commits[0].via, "brief-verified label");
});

test("a compare range the API says it truncated refuses the release", () => {
  const run = runGate({
    env: labelVouchedCommit({
      STUB_COMPARE: compareBody([{ sha: MERGE_SHA, message: "fix(acquisition): bound the redis read" }], 2),
      STUB_EVENTS: ndjson([{ actor: "Monoradioactivo", at: "2026-09-10T19:49:24Z" }]),
    }),
  });

  assert.equal(run.verdict.ok, false);
  assert.equal(run.verdict.commits[0].blessed, true);
  assert.match(run.verdict.reasons[0], /the compare range was truncated by the API/);
});

test("an unreadable compare range refuses the release without inspecting commits", () => {
  const run = runGate({ env: { STUB_COMPARE: "" } });

  assert.equal(run.verdict.ok, false);
  assert.deepEqual(run.verdict.commits, []);
  assert.match(run.verdict.reasons[0], /the compare range was truncated by the API/);
});

test("a failed release pull request read exits loudly rather than writing a verdict", () => {
  const run = runGate({
    args: ["448", BASE_TAG],
    env: labelVouchedCommit({
      STUB_EVENTS: ndjson([{ actor: "Monoradioactivo", at: "2026-09-10T19:49:24Z" }]),
      STUB_RELEASE_PR_FAIL: "1",
    }),
  });

  assert.notEqual(run.status, 0);
  assert.equal(run.verdict, null);
  assert.equal(run.output, "");
});

test("release-please's own commit is vouched by its author", () => {
  const run = runGate({
    env: {
      STUB_COMPARE: compareBody([{ sha: MERGE_SHA, message: "chore(main): release 3.15.2 (#448)" }]),
      STUB_COMMIT_PULLS: commitPulls({
        number: 448,
        labels: ["autorelease: tagged"],
        headSha: HEAD_SHA,
        author: "aetherpush-release-bot[bot]",
      }),
      STUB_EVENTS_FAIL_ALWAYS: "1",
      STUB_CHECK_RUNS_UNEXPECTED: "1",
    },
  });

  assert.equal(run.verdict.ok, true);
  assert.equal(run.verdict.commits[0].via, "release-please pull request");
  assert.doesNotMatch(run.stderr, /UNEXPECTED_CHECK_RUNS_CALL/);
});

test("a release-shaped commit from another author is refused by name", () => {
  const run = runGate({
    env: {
      STUB_COMPARE: compareBody([{ sha: MERGE_SHA, message: "chore(main): release 3.15.2 (#448)" }]),
      STUB_COMMIT_PULLS: commitPulls({
        number: 448,
        labels: ["autorelease: tagged"],
        headSha: HEAD_SHA,
        author: "not-the-release-bot",
      }),
      STUB_EVENTS_FAIL_ALWAYS: "1",
    },
  });

  assert.equal(run.verdict.ok, false);
  assert.equal(run.verdict.commits[0].blessed, false);
  assert.equal(run.verdict.commits[0].via, null);
  assert.equal(run.verdict.commits[0].refusedReleaseAuthor, true);
  assert.match(
    run.verdict.reasons[0],
    /looks like a release-please commit, but its author is not-the-release-bot, not aetherpush-release-bot\[bot\]/,
  );
});

test("running without GITHUB_REPOSITORY still exits 2 and says so", () => {
  const run = runGate({ repo: null });

  assert.equal(run.status, 2);
  assert.match(run.stderr, /GITHUB_REPOSITORY is required/);
  assert.equal(run.stdout.trim(), "");
});

test("importing the module runs no gate and writes no output", () => {
  const dir = mkdtempSync(join(tmpdir(), "release-gate-import-"));
  const bin = join(dir, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "gh"), STUB, { mode: 0o755 });
  const output = join(dir, "github_output");
  writeFileSync(output, "");

  const result = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `const mod = await import(${JSON.stringify(scriptUrl)});\nconsole.log("IMPORTED " + JSON.stringify(Object.keys(mod)));`,
    ],
    {
      env: {
        PATH: bin,
        GITHUB_OUTPUT: output,
        GITHUB_REPOSITORY: REPO,
        GH_TOKEN: APP_TOKEN,
      },
      encoding: "utf8",
      timeout: SPAWN_TIMEOUT_MS,
      stdio: ["ignore", "pipe", "pipe"],
    },
  );

  assert.equal(result.status, 0);
  assert.match(
    result.stdout,
    /IMPORTED \["HOLD_COMMENT_MARKER_PREFIX","contentsFetchFailedAsMissing","headAtTime","holdCommentMarker","isGitHubSquashCommit","isSquashOfHead","isWithinPullLifetime","squashPullNumberOf","versionFromPayloads"\]/,
  );
  assert.doesNotMatch(result.stdout, /"ok":/);
  assert.equal(readFileSync(output, "utf8"), "");
});

test("importing the module without GITHUB_REPOSITORY does not exit the process", () => {
  const dir = mkdtempSync(join(tmpdir(), "release-gate-import-bare-"));
  const bin = join(dir, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "gh"), STUB, { mode: 0o755 });

  const result = spawnSync(
    process.execPath,
    ["--input-type=module", "-e", `await import(${JSON.stringify(scriptUrl)});\nconsole.log("STILL ALIVE");`],
    {
      env: { PATH: bin },
      encoding: "utf8",
      timeout: SPAWN_TIMEOUT_MS,
      stdio: ["ignore", "pipe", "pipe"],
    },
  );

  assert.equal(result.status, 0);
  assert.match(result.stdout, /STILL ALIVE/);
  assert.doesNotMatch(result.stderr, /GITHUB_REPOSITORY is required/);
});

function entryFixture() {
  const dir = mkdtempSync(join(tmpdir(), "release-gate-entry-"));
  const output = join(dir, "github_output");
  writeFileSync(output, "");
  return { dir, output };
}

function runEntry(args, output) {
  const result = spawnSync(process.execPath, args, {
    env: { PATH: "", GITHUB_OUTPUT: output },
    encoding: "utf8",
    timeout: SPAWN_TIMEOUT_MS,
    stdio: ["ignore", "pipe", "pipe"],
  });
  assert.equal(result.error, undefined, `node could not be spawned: ${result.error && result.error.message}`);
  assert.notEqual(result.signal, "SIGTERM", "the run did not finish inside the spawn timeout");

  return {
    status: result.status,
    stdout: result.stdout,
    stderr: result.stderr,
    output: readFileSync(output, "utf8"),
  };
}

function assertEntryPathFailure(run) {
  assert.equal(run.status, 1);
  assert.match(run.stderr, /ENOENT/);
  assert.match(run.stderr, /realpathSync/);
  assert.match(run.stderr, /check-release-auto-merge\.mjs:\d+/);
  assert.doesNotMatch(run.stderr, /GITHUB_REPOSITORY is required/);
  assert.equal(run.stdout, "");
  assert.equal(run.output, "");
}

test("a symlinked entry runs the gate", () => {
  const { dir, output } = entryFixture();
  const link = join(dir, "gate-link.mjs");
  symlinkSync(scriptPath, link);

  const run = runEntry([link], output);

  assert.equal(run.status, 2);
  assert.match(run.stderr, /GITHUB_REPOSITORY is required/);
});

test("a symlinked entry that stops resolving fails the run instead of exiting 0 without a verdict", () => {
  const { dir, output } = entryFixture();
  const link = join(dir, "gate-link.mjs");
  symlinkSync(scriptPath, link);
  const preload = join(dir, "remove-entry.mjs");
  writeFileSync(preload, `import { unlinkSync } from "node:fs";\nunlinkSync(${JSON.stringify(link)});\n`);

  const run = runEntry(["--import", pathToFileURL(preload).href, link], output);

  assert.equal(existsSync(link), false, "the preload left the entry in place, so the guard never met a path it could not resolve");
  assertEntryPathFailure(run);
});

test("a module whose own path stops resolving fails the import instead of passing as one", () => {
  const { dir, output } = entryFixture();
  const copy = join(dir, "check-release-auto-merge.mjs");
  copyFileSync(scriptPath, copy);
  copyFileSync(join(scriptDir, "release-auto-merge-gate.mjs"), join(dir, "release-auto-merge-gate.mjs"));
  writeFileSync(
    join(dir, "remove-module.mjs"),
    `import { unlinkSync } from "node:fs";\nunlinkSync(${JSON.stringify(copy)});\n`,
  );
  const importer = join(dir, "importer.mjs");
  writeFileSync(
    importer,
    'import "./remove-module.mjs";\nimport "./check-release-auto-merge.mjs";\nconsole.log("IMPORTED");\n',
  );

  const run = runEntry([importer], output);

  assert.equal(existsSync(copy), false, "the importer left the module in place, so the guard never met a path it could not resolve");
  assertEntryPathFailure(run);
});

const gateWorkflowPath = join(scriptDir, "..", ".github", "workflows", "auto-merge-release.yml");

function gateWorkflowSource() {
  return readFileSync(gateWorkflowPath, "utf8");
}

function concurrencyGroup(source = gateWorkflowSource()) {
  const lines = source.split("\n");
  const start = lines.indexOf("concurrency:");
  assert.notEqual(
    start,
    -1,
    "the gate workflow declares no top-level concurrency block, so every run of it queues behind every other",
  );
  for (let index = start + 1; index < lines.length; index += 1) {
    const line = lines[index];
    if (!/^[ \t]/.test(line)) break;
    const group = line.match(/^[ \t]+group:[ \t]*(.+)$/);
    if (group) return group[1].trim();
  }
  return assert.fail("the gate workflow's concurrency block declares no group");
}

const PR_KEYED =
  /^github\.event_name == '([^']+)' && github\.event\.pull_request\.number \|\| '([^']*)'$/;

function renderGroup(template, context) {
  return String(template).replace(/\$\{\{(.*?)\}\}/g, (_match, expression) => {
    const source = expression.trim();
    const keyed = source.match(PR_KEYED);
    if (!keyed) {
      assert.fail(
        `unrecognised concurrency expression \`${source}\`: teach this test what it renders to before changing the workflow`,
      );
    }
    return context.event === keyed[1] ? String(context.prNumber) : keyed[2];
  });
}

function assertPerPullRequestGroup(template) {
  const one = renderGroup(template, { event: "pull_request", prNumber: 170 });
  const another = renderGroup(template, { event: "pull_request", prNumber: 171 });
  assert.notEqual(
    one,
    another,
    "two pull requests share one concurrency group, so one pull request's event cancels the gate run another pull request is waiting on, and a cancelled pending run leaves no check behind",
  );
  const sameTwice = renderGroup(template, { event: "pull_request", prNumber: 170 });
  assert.equal(one, sameTwice, "the group is not a function of the pull request number alone");
  const scheduled = renderGroup(template, { event: "schedule", prNumber: null });
  assert.notEqual(
    one,
    scheduled,
    "a pull request event shares the scheduled group, so the recheck run queues behind the cron run that asked for it",
  );
  assert.equal(
    scheduled,
    renderGroup(template, { event: "workflow_dispatch", prNumber: null }),
    "schedule and dispatch runs land in different groups, so a hotfix dispatch can run beside the cron run it duplicates",
  );
}

function gateStepBody(name, source = gateWorkflowSource()) {
  const lines = source.split("\n");
  const start = lines.findIndex((line) => line.trim() === `- name: ${name}`);
  assert.notEqual(start, -1, `the gate workflow has no '${name}' step`);
  const indent = lines[start].search(/\S/);
  const body = [];
  for (let index = start + 1; index < lines.length; index += 1) {
    const line = lines[index];
    if (line.trim() !== "" && line.search(/\S/) <= indent) break;
    body.push(line);
  }
  return body.join("\n");
}

function assertArmSurvivesAParallelRun(body) {
  const read = body.search(/autoMergeRequest/);
  const merge = body.search(/gh pr merge/);
  assert.notEqual(merge, -1, "the arm step no longer merges anything");
  assert.notEqual(
    read,
    -1,
    "the arm step never reads autoMergeRequest, so it calls gh pr merge --auto on a pull request another run armed a second earlier, and GitHub refuses that call",
  );
  assert.ok(
    read < merge,
    "the arm step merges before it reads autoMergeRequest, so a parallel run's arm reds this step and 'Disarm if this run failed' then takes that arm away",
  );
  assert.match(
    body,
    /if \[ "\$ARMED" = "true" \]; then\n\s*echo "result=auto" >> "\$GITHUB_OUTPUT"/,
    "the arm step does not leave a pull request another run already armed alone, so the loser of the race calls gh pr merge --auto on an armed pull request",
  );
  const lines = body.split("\n");
  const mergeIndexes = [];
  lines.forEach((candidate, index) => {
    if (!candidate.includes("gh pr merge")) return;
    if (candidate.includes("--disable-auto")) {
      assert.match(
        candidate,
        /^\s*if\s+(!\s+)?gh pr merge/,
        `the arm step runs \`${candidate.trim()}\` outside an if, so a refused disarm fails the step instead of re-reading the pull request`,
      );
      return;
    }
    assert.match(
      candidate,
      /^\s*if\s+gh pr merge/,
      `the arm step runs \`${candidate.trim()}\` outside an if, so a refusal from a race it cannot see fails the step instead of re-reading the pull request`,
    );
    mergeIndexes.push(index);
  });
  mergeIndexes.forEach((start, position) => {
    const end = position + 1 < mergeIndexes.length ? mergeIndexes[position + 1] : lines.length;
    assert.ok(
      lines.slice(start + 1, end).some((candidate) => /^\s*(settled_elsewhere|recovery_settled) && exit 0$/.test(candidate)),
      "a gh pr merge call in the arm step has no re-read behind it, so its refusal reds the step even when another run merged or armed the pull request a second earlier",
    );
  });
}

function assertFailureDisarmSparesAnotherRunsArm(workflow = gateWorkflowSource()) {
  const lines = workflow.split("\n");
  const start = lines.findIndex((line) => line.trim() === "- name: Disarm if this run failed");
  assert.notEqual(start, -1, "the gate workflow has no 'Disarm if this run failed' step");
  const condition = lines[start + 1];
  assert.match(
    condition,
    /steps\.arm\.outputs\.result == 'auto' \|\| steps\.gate\.outputs\.ok == 'false'/,
    "a run that failed before it armed anything still disarms, so one transient read in this workflow takes away the arm another run placed",
  );
}

test("a pull request event keys the gate's concurrency group by its own pull request", () => {
  assertPerPullRequestGroup(concurrencyGroup());
});

test("the shared group this card replaced fails the per-pull-request check", () => {
  assert.throws(
    () => assertPerPullRequestGroup("auto-merge-release"),
    /two pull requests share one concurrency group/,
  );
});

test("a group expression this test cannot render stops the suite instead of passing blind", () => {
  assert.throws(
    () =>
      assertPerPullRequestGroup(
        "auto-merge-release-${{ github.event_name == 'pull_request' && github.event.pull_request.number || github.event_name }}",
      ),
    /unrecognised concurrency expression/,
  );
});

test("the arm step reads the pull request before it merges, so parallel runs cannot disarm each other", () => {
  assertArmSurvivesAParallelRun(gateStepBody("Arm the merge"));
});

test("an arm step that merges before reading the pull request fails that check", () => {
  const planted = [
    "        run: |",
    '          STATUS=$(gh pr view "$PR" --json mergeStateStatus --jq .mergeStateStatus)',
    '          if gh pr merge "$PR" --squash --auto; then',
    '            echo "armed"',
    "          fi",
    '          echo "$STATUS autoMergeRequest"',
  ].join("\n");
  assert.throws(() => assertArmSurvivesAParallelRun(planted), /merges before it reads autoMergeRequest/);
});

test("an arm step whose merge is not guarded by an if fails that check", () => {
  const planted = [
    "        run: |",
    '          FACTS=$(gh pr view "$PR" --json autoMergeRequest)',
    '          if [ "$ARMED" = "true" ]; then',
    '            echo "result=auto" >> "$GITHUB_OUTPUT"',
    "            exit 0",
    "          fi",
    '          gh pr merge "$PR" --squash --auto',
  ].join("\n");
  assert.throws(() => assertArmSurvivesAParallelRun(planted), /outside an if/);
});

test("an arm step that drops the already-armed exit or a re-read fails that check", () => {
  const body = gateStepBody("Arm the merge");
  const withoutEarlyExit = body.replace(/if \[ "\$ARMED" = "true" \]; then\n\s*echo "result=auto" >> "\$GITHUB_OUTPUT"/, 'if [ "$ARMED" = "false" ]; then\n            echo "result=none" >> "$GITHUB_OUTPUT"');
  assert.throws(
    () => assertArmSurvivesAParallelRun(withoutEarlyExit),
    /does not leave a pull request another run already armed alone/,
  );
  const withoutReRead = body.replace(/^\s*settled_elsewhere && exit 0$/m, "          exit 1");
  assert.throws(
    () => assertArmSurvivesAParallelRun(withoutReRead),
    /has no re-read behind it/,
  );
});

test("the failure disarm fires only where this run armed the pull request or its own gate refused it", () => {
  assertFailureDisarmSparesAnotherRunsArm();
});

test("a disarm-on-failure that fires before this run armed anything fails that check", () => {
  const planted = gateWorkflowSource().replace(
    "if: failure() && steps.pr.outputs.number != '' && (steps.arm.outputs.result == 'auto' || steps.gate.outputs.ok == 'false')",
    "if: failure() && steps.pr.outputs.number != ''",
  );
  assert.throws(() => assertFailureDisarmSparesAnotherRunsArm(planted), /still disarms/);
});

const ARM_STEP_PR = "225";
const ARM_STEP_WEBHOOK = "https://discord.test/ops-hook";

const ARM_STEP_GH_SHIM = [
  "#!/bin/sh",
  'printf "gh %s\\n" "$*" >> "$SHIM_DIR/calls"',
  'JQ=""',
  'PREVIOUS=""',
  'for ARG in "$@"; do',
  '  if [ "$PREVIOUS" = "--jq" ]; then JQ="$ARG"; fi',
  '  PREVIOUS="$ARG"',
  "done",
  'case "$1 $2" in',
  '  "pr view")',
  '    n=$(cat "$SHIM_DIR/view-count" 2>/dev/null || echo 0)',
  "    n=$((n + 1))",
  '    echo "$n" > "$SHIM_DIR/view-count"',
  '    VIEW="$SHIM_DIR/view-last"',
  '    if [ -f "$SHIM_DIR/view-$n" ]; then VIEW="$SHIM_DIR/view-$n"; fi',
  '    jq -r "$JQ" "$VIEW"',
  "    exit $?",
  "    ;;",
  '  "pr merge")',
  '    case " $* " in *" --disable-auto "*) exit "${SHIM_DISARM_EXIT:-0}" ;; esac',
  '    m=$(cat "$SHIM_DIR/merge-count" 2>/dev/null || echo 0)',
  "    m=$((m + 1))",
  '    echo "$m" > "$SHIM_DIR/merge-count"',
  '    if [ -f "$SHIM_DIR/merge-exit-$m" ]; then exit "$(cat "$SHIM_DIR/merge-exit-$m")"; fi',
  "    exit 0",
  "    ;;",
  '  "api repos/"*)',
  '    case "$2" in',
  '      *"/commits/$SHIM_CHECKED_SHA/check-runs"*)',
  '        if [ "$GH_TOKEN" != "$SHIM_CHECKS_TOKEN" ]; then echo "shim: check runs read with the wrong token" >&2; exit 1; fi',
  '        if [ "$SHIM_CHECKS_FAIL" = "1" ]; then echo "shim: refusing check runs" >&2; exit 1; fi',
  '        jq -r "$JQ" "$SHIM_DIR/check-runs"',
  "        exit $?",
  "        ;;",
  "    esac",
  "    ;;",
  "esac",
  'echo "unexpected gh: $*" >&2',
  "exit 1",
  "",
].join("\n");

const ARM_STEP_CURL_SHIM = [
  "#!/bin/sh",
  'printf "curl %s\\n" "$(printf "%s " "$@" | tr "\\n" " ")" >> "$SHIM_DIR/calls"',
  'exit "${SHIM_CURL_EXIT:-0}"',
  "",
].join("\n");

function stepRunScript(name, source = gateWorkflowSource()) {
  const lines = gateStepBody(name, source).split("\n");
  const start = lines.findIndex((line) => line.trim() === "run: |");
  assert.notEqual(start, -1, `the '${name}' step has no run block`);
  const script = lines.slice(start + 1);
  const indent = Math.min(...script.filter((line) => line.trim() !== "").map((line) => line.search(/\S/)));
  return script.map((line) => line.slice(indent)).join("\n");
}

function workflowEnvValue(key, source = gateWorkflowSource()) {
  const match = source.match(new RegExp(`^  ${key}: "?([^"\\n]*)"?$`, "m"));
  assert.ok(match, `the gate workflow sets no ${key}`);
  return match[1];
}

function minutesAgo(minutes) {
  return new Date(Date.now() - minutes * 60_000).toISOString().replace(/\.\d{3}Z$/, "Z");
}

function prFacts({ state = "OPEN", status = "CLEAN", armed = true, enabledAt = minutesAgo(120), head = HEAD_SHA } = {}) {
  return JSON.stringify({
    state,
    mergeStateStatus: status,
    autoMergeRequest: armed ? { enabledAt, mergeMethod: "SQUASH" } : null,
    headRefOid: head,
  });
}

function checkRuns(lastCheck) {
  return JSON.stringify({
    total_count: 3,
    check_runs: [
      { name: "Release auto-merge gate", completed_at: minutesAgo(240) },
      { name: REQUIRED_TEST_CHECK, completed_at: lastCheck },
      { name: "still running", completed_at: null },
    ],
  });
}

function runArmStep({ views, mergeExits = [], disarmExit = 0, curlExit = 0, event = "schedule", evaluatedHead = HEAD_SHA, lastCheck = minutesAgo(118), checksFail = false, webhook = ARM_STEP_WEBHOOK }) {
  const dir = mkdtempSync(join(tmpdir(), "release-gate-arm-"));
  const bin = join(dir, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "gh"), ARM_STEP_GH_SHIM, { mode: 0o755 });
  writeFileSync(join(bin, "curl"), ARM_STEP_CURL_SHIM, { mode: 0o755 });
  writeFileSync(join(dir, "calls"), "");
  writeFileSync(join(dir, "check-runs"), checkRuns(lastCheck));
  views.forEach((view, index) => writeFileSync(join(dir, `view-${index + 1}`), `${view}\n`));
  writeFileSync(join(dir, "view-last"), `${views[views.length - 1]}\n`);
  mergeExits.forEach((code, index) => writeFileSync(join(dir, `merge-exit-${index + 1}`), String(code)));
  const script = join(dir, "arm-step.sh");
  writeFileSync(script, stepRunScript("Arm the merge"));
  const output = join(dir, "github_output");
  const summary = join(dir, "step_summary");
  writeFileSync(output, "");
  writeFileSync(summary, "");

  const result = spawnSync("bash", ["-e", script], {
    env: {
      PATH: `${bin}:${process.env.PATH}`,
      SHIM_DIR: dir,
      SHIM_DISARM_EXIT: String(disarmExit),
      SHIM_CURL_EXIT: String(curlExit),
      SHIM_CHECKED_SHA: HEAD_SHA,
      SHIM_CHECKS_TOKEN: CHECKS_TOKEN,
      SHIM_CHECKS_FAIL: checksFail ? "1" : "0",
      GITHUB_REPOSITORY: REPO,
      GITHUB_OUTPUT: output,
      GITHUB_STEP_SUMMARY: summary,
      GH_TOKEN: APP_TOKEN,
      CHECKS_TOKEN,
      PR: ARM_STEP_PR,
      EVENT: event,
      EVALUATED_HEAD: evaluatedHead,
      WEBHOOK_URL: webhook,
      RUN_URL: "https://github.com/Monoradioactivo/release-gate-fixture/actions/runs/1",
      STALLED_ARM_MINUTES: workflowEnvValue("STALLED_ARM_MINUTES"),
    },
    encoding: "utf8",
    timeout: SPAWN_TIMEOUT_MS,
  });
  assert.equal(result.error, undefined, `the arm step could not be spawned: ${result.error && result.error.message}`);
  assert.doesNotMatch(result.stderr, /unexpected gh:/, `the arm step asked the shim something it does not answer: ${result.stderr}`);
  const calls = readFileSync(join(dir, "calls"), "utf8").split("\n").filter(Boolean);
  return {
    status: result.status,
    stdout: result.stdout,
    stderr: result.stderr,
    output: readFileSync(output, "utf8"),
    summary: readFileSync(summary, "utf8"),
    merges: calls.filter((call) => call.startsWith("gh pr merge") && !call.includes("--disable-auto")),
    disarms: calls.filter((call) => call.startsWith("gh pr merge") && call.includes("--disable-auto")),
    posts: calls.filter((call) => call.startsWith("curl ")),
  };
}

const PINNED_MERGE = `gh pr merge ${ARM_STEP_PR} --repo ${REPO} --squash --match-head-commit ${HEAD_SHA}`;

test("a scheduled run merges an armed, CLEAN release pull request whose arm stalled, pinned to the head it evaluated, and tells the ops channel", () => {
  const run = runArmStep({ views: [prFacts()] });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(run.merges, [PINNED_MERGE]);
  assert.deepEqual(run.disarms, []);
  assert.match(run.output, /^result=merged$/m);
  assert.equal(run.posts.length, 1);
  assert.match(run.posts[0], /merged it directly/);
  assert.ok(run.posts[0].includes(`${ARM_STEP_WEBHOOK}?wait=true`), run.posts[0]);
});

test("an arm younger than the stall limit is left for GitHub to fire", () => {
  const run = runArmStep({ views: [prFacts({ enabledAt: minutesAgo(2) })], lastCheck: minutesAgo(3) });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(run.merges, []);
  assert.match(run.output, /^result=auto$/m);
  assert.deepEqual(run.posts, []);
});

test("the stall clock starts when the head's checks last finished, not when the arm was placed", () => {
  const run = runArmStep({ views: [prFacts({ enabledAt: minutesAgo(120) })], lastCheck: minutesAgo(2) });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(run.merges, []);
  assert.match(run.output, /^result=auto$/m);
});

test("a pull request event never recovers an arm, so it cannot race the scheduled run", () => {
  const run = runArmStep({ views: [prFacts()], event: "pull_request" });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(run.merges, []);
  assert.deepEqual(run.disarms, []);
  assert.match(run.output, /^result=auto$/m);
});

test("a head other than the one the gate evaluated is never merged by the recovery", () => {
  const moved = runArmStep({ views: [prFacts({ head: MERGE_SHA })] });
  assert.equal(moved.status, 0, moved.stderr);
  assert.deepEqual(moved.merges, []);
  assert.match(moved.stdout, /::warning::/);
  const unknown = runArmStep({ views: [prFacts()], evaluatedHead: "" });
  assert.equal(unknown.status, 0, unknown.stderr);
  assert.deepEqual(unknown.merges, []);
  assert.match(unknown.stdout, /::warning::/);
});

test("a merge refused while armed disarms and merges again, still pinned", () => {
  const run = runArmStep({ views: [prFacts(), prFacts()], mergeExits: [1, 0] });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(run.merges, [PINNED_MERGE, PINNED_MERGE]);
  assert.equal(run.disarms.length, 1);
  assert.match(run.output, /^result=merged$/m);
  assert.equal(run.posts.length, 1);
  assert.match(run.posts[0], /disarmed it and merged it directly/);
});

test("a recovery that cannot merge reds the run and tells the ops channel once", () => {
  const run = runArmStep({ views: [prFacts(), prFacts(), prFacts({ armed: false })], mergeExits: [1, 1] });
  assert.equal(run.status, 1);
  assert.equal(run.disarms.length, 1);
  assert.match(run.output, /^result=stalled$/m);
  assert.doesNotMatch(run.output, /^result=auto$/m);
  assert.equal(run.posts.length, 1);
  assert.match(run.posts[0], /needs a person/);
});

test("a refused merge on a pull request that merged meanwhile ends green with no disarm and no post", () => {
  const run = runArmStep({ views: [prFacts(), prFacts({ state: "MERGED" })], mergeExits: [1] });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(run.disarms, []);
  assert.deepEqual(run.posts, []);
  assert.match(run.output, /^result=merged$/m);
});

test("a refused merge after the head moved leaves the pull request to the run for the new head", () => {
  const run = runArmStep({ views: [prFacts(), prFacts({ head: MERGE_SHA })], mergeExits: [1] });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(run.disarms, []);
  assert.deepEqual(run.posts, []);
});

test("an armed release pull request that is not CLEAN is left to its arm", () => {
  const run = runArmStep({ views: [prFacts({ status: "BLOCKED" })] });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(run.merges, []);
  assert.deepEqual(run.posts, []);
  assert.match(run.output, /^result=auto$/m);
});

test("an unreadable stall clock leaves the arm alone with a warning", () => {
  const unreadable = runArmStep({ views: [prFacts()], checksFail: true });
  assert.equal(unreadable.status, 0, unreadable.stderr);
  assert.deepEqual(unreadable.merges, []);
  assert.match(unreadable.stdout, /::warning::Could not tell how long/);
  const malformed = runArmStep({ views: [prFacts({ enabledAt: "not a time" })] });
  assert.equal(malformed.status, 0, malformed.stderr);
  assert.deepEqual(malformed.merges, []);
  assert.match(malformed.stdout, /::warning::Could not tell how long/);
});

test("a refused merge on a pull request that stopped being CLEAN keeps its arm and pages nobody", () => {
  const run = runArmStep({ views: [prFacts(), prFacts({ status: "BEHIND" })], mergeExits: [1] });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(run.disarms, []);
  assert.deepEqual(run.posts, []);
});

test("a refused merge whose re-read fails keeps the arm and pages nobody", () => {
  const run = runArmStep({ views: [prFacts(), "not json"], mergeExits: [1] });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(run.disarms, []);
  assert.deepEqual(run.posts, []);
  assert.match(run.stdout, /::warning::Could not re-read/);
});

test("after this run disarmed, a re-read that is not CLEAN still reds the run and pages", () => {
  const run = runArmStep({ views: [prFacts(), prFacts(), prFacts({ armed: false, status: "BEHIND" })], mergeExits: [1, 1] });
  assert.equal(run.status, 1);
  assert.equal(run.disarms.length, 1);
  assert.match(run.output, /^result=stalled$/m);
  assert.equal(run.posts.length, 1);
  assert.match(run.posts[0], /needs a person/);
});

test("after this run disarmed, an unreadable re-read still reds the run and pages", () => {
  const run = runArmStep({ views: [prFacts(), prFacts(), "not json"], mergeExits: [1, 1] });
  assert.equal(run.status, 1);
  assert.match(run.output, /^result=stalled$/m);
  assert.equal(run.posts.length, 1);
  assert.match(run.stdout, /::warning::Could not re-read .* after this run disarmed it/);
});

test("a refused disarm on a pull request that merged meanwhile ends green without a second merge", () => {
  const run = runArmStep({ views: [prFacts(), prFacts(), prFacts({ state: "MERGED" })], mergeExits: [1], disarmExit: 1 });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(run.merges, [PINNED_MERGE]);
  assert.equal(run.disarms.length, 1);
  assert.deepEqual(run.posts, []);
  assert.match(run.output, /^result=merged$/m);
});

test("a refused disarm on a pull request still open tries the pinned merge once more", () => {
  const run = runArmStep({ views: [prFacts(), prFacts(), prFacts()], mergeExits: [1, 0], disarmExit: 1 });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(run.merges, [PINNED_MERGE, PINNED_MERGE]);
  assert.match(run.output, /^result=merged$/m);
});

test("a refused merge on a pull request another run armed again is left to that arm", () => {
  const run = runArmStep({ views: [prFacts(), prFacts({ enabledAt: minutesAgo(1) })], mergeExits: [1] });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(run.disarms, []);
  assert.deepEqual(run.posts, []);
  assert.match(run.output, /^result=auto$/m);
});

test("a failed recovery whose post is refused says so in the summary", () => {
  const run = runArmStep({ views: [prFacts(), prFacts(), prFacts({ armed: false })], mergeExits: [1, 1], curlExit: 22 });
  assert.equal(run.status, 1);
  assert.match(run.summary, /the ops channel could not be told/);
  assert.doesNotMatch(run.summary, /the ops channel was told/);
});

test("a missing ops webhook still reds a recovery that failed", () => {
  const run = runArmStep({ views: [prFacts(), prFacts(), prFacts({ armed: false })], mergeExits: [1, 1], webhook: "" });
  assert.equal(run.status, 1);
  assert.deepEqual(run.posts, []);
  assert.match(run.stdout, /DISCORD_OPS_WEBHOOK_URL is not set/);
});

test("an ops channel that refuses the post does not turn a recovered merge red", () => {
  const run = runArmStep({ views: [prFacts()], curlExit: 22 });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.output, /^result=merged$/m);
  assert.match(run.stdout, /ops channel could not be reached/);
});

test("label-actor allowlist is code-only and not wired to a repository variable", () => {
  const scriptSource = readFileSync(scriptPath, "utf8");
  const workflowSource = readFileSync(
    join(scriptDir, "..", ".github", "workflows", "auto-merge-release.yml"),
    "utf8",
  );
  assert.doesNotMatch(scriptSource, /VERIFIED_LABEL_ACTORS/);
  assert.doesNotMatch(workflowSource, /VERIFIED_LABEL_ACTORS/);
  assert.match(scriptSource, /LABEL_ACTORS = DEFAULT_LABEL_ACTOR_ALLOWLIST/);
});
