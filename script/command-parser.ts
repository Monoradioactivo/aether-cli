// Copyright (c) Aether. All rights reserved.

import * as yargs from "yargs";
import * as cli from "../script/types/cli";
import * as chalk from "chalk";
import backslash = require("backslash");
import parseDuration = require("parse-duration");
import { normalizePrivateKeyPaths } from "./sign";

const packageJson = require("../../package.json");
const ROLLOUT_PERCENTAGE_REGEX: RegExp = /^(100|[1-9][0-9]|[1-9])%?$/;
const USAGE_PREFIX = "Usage: aether";

// Commands are the verb following the command category (e.g.:  "add" in "app add").
let isValidCommand = false;
let wasHelpShown = false;
export let parseFailed = false;

export function resetParserState(): void {
  isValidCommand = false;
  wasHelpShown = false;
  parseFailed = false;
}

export function showHelp(showRootDescription?: boolean): void {
  if (!wasHelpShown) {
    if (showRootDescription) {
      console.log(chalk.bold.cyan(" █████╗ ███████╗████████╗██╗  ██╗███████╗██████╗ "));
      console.log(chalk.bold.cyan("██╔══██╗██╔════╝╚══██╔══╝██║  ██║██╔════╝██╔══██╗"));
      console.log(chalk.bold.cyan("███████║█████╗     ██║   ███████║█████╗  ██████╔╝"));
      console.log(chalk.bold.cyan("██╔══██║██╔══╝     ██║   ██╔══██║██╔══╝  ██╔══██╗"));
      console.log(chalk.bold.cyan("██║  ██║███████╗   ██║   ██║  ██║███████╗██║  ██║"));
      console.log(chalk.bold.cyan("╚═╝  ╚═╝╚══════╝   ╚═╝   ╚═╝  ╚═╝╚══════╝╚═╝  ╚═╝") + chalk.dim("    CLI v" + packageJson.version));
      console.log("");
      console.log("Aether is a service that lets you deploy React Native app updates directly to users' devices.\n");
    }

    yargs.showHelp();
    wasHelpShown = true;
  }
}

function isUserFacingParseMessage(msg: string): boolean {
  return msg.length > 0 && !msg.startsWith("Argument check failed");
}

function reportParseFailure(msg: string, showRootDescription?: boolean): void {
  parseFailed = true;
  if (!wasHelpShown && isUserFacingParseMessage(msg) && process.argv.slice(2).length > 0) {
    console.error(chalk.red(msg));
  }
  showHelp(showRootDescription);
}

const ACCESS_KEY_DASHBOARD_NOTE =
  "Access keys are created in the dashboard under Account > CLI access keys; this command is refused from a CLI session.";
const API_KEY_DASHBOARD_NOTE = "API keys are created in the dashboard under API Keys; this command is refused from a CLI session.";
const APP_TRANSFER_SESSION_NOTE =
  "list and accept require a browser login session (`aether login`). API keys and named access keys can create and cancel only.";
const APP_TRANSFER_CROSS_WORKSPACE_NOTE =
  "Same-workspace ownership moves use `aether app transfer`. Cross-workspace pending invites use this command group.";
const APP_TRANSFER_STEP_UP_NOTE =
  "An account with multi-factor authentication confirms each transfer with its own authenticator code: pass --totp, or enter it when asked, and wait for the next code before the next transfer. An account that only uses passkeys creates transfers from the dashboard.";

function accessKeyAdd(commandName: string, yargs: yargs.Argv): void {
  isValidCommand = true;
  yargs
    .usage(USAGE_PREFIX + " access-key " + commandName + " <accessKeyName>\n\n" + ACCESS_KEY_DASHBOARD_NOTE)
    .demand(/*count*/ 1, /*max*/ 1) // Require exactly one non-option arguments
    .option("ttl", {
      default: "60d",
      demand: false,
      description:
        "Duration string (e.g 5m, 60d, 1y). Refused from a CLI session: create the key in the dashboard under Account > CLI access keys",
      type: "string",
    });

  addCommonConfiguration(yargs);
}

function accessKeyPatch(commandName: string, yargs: yargs.Argv): void {
  isValidCommand = true;
  yargs
    .usage(USAGE_PREFIX + " access-key " + commandName + " <accessKeyName>")
    .demand(/*count*/ 1, /*max*/ 1) // Require exactly one non-option arguments
    .example(
      "access-key " + commandName + ' "Key for build server" --name "Key for CI machine"',
      'Renames the access key named "Key for build server" to "Key for CI machine"'
    )
    .option("name", {
      default: null,
      demand: false,
      description: "Display name for the access key",
      type: "string",
    })
    .option("ttl", {
      default: null,
      demand: false,
      description:
        "Duration string (e.g 5m, 60d, 1y). Refused from a CLI session: revoke the key and create a new one in the dashboard under Account > CLI access keys",
      type: "string",
    });
  addCommonConfiguration(yargs);
}

function accessKeyList(commandName: string, yargs: yargs.Argv): void {
  isValidCommand = true;
  yargs
    .usage(USAGE_PREFIX + " access-key " + commandName + " [options]")
    .demand(/*count*/ 0, /*max*/ 0)
    .example("access-key " + commandName, "Lists your access keys in tabular format")
    .example("access-key " + commandName + " --format json", "Lists your access keys in JSON format")
    .option("format", {
      default: "table",
      demand: false,
      description: 'Output format to display your access keys with ("json" or "table")',
      type: "string",
    });

  addCommonConfiguration(yargs);
}

function accessKeyRemove(commandName: string, yargs: yargs.Argv): void {
  isValidCommand = true;
  yargs
    .usage(USAGE_PREFIX + " access-key " + commandName + " <accessKeyName>")
    .demand(/*count*/ 1, /*max*/ 1) // Require exactly one non-option arguments
    .example("access-key " + commandName + ' "VSTS Integration"', 'Removes the "VSTS Integration" access key');

  addCommonConfiguration(yargs);
}

function apiKeyAdd(commandName: string, yargs: yargs.Argv): void {
  isValidCommand = true;
  yargs
    .usage(USAGE_PREFIX + " api-key " + commandName + " <name> --scopes <list>\n\n" + API_KEY_DASHBOARD_NOTE)
    .demand(/*count*/ 1, /*max*/ 1)
    .option("scopes", {
      default: null,
      demand: false,
      description: "Comma-separated list of scopes (deploy, apps, keys, read). Required.",
      type: "string",
    })
    .option("ttl", {
      default: null,
      demand: false,
      description:
        "Duration the key remains valid for (e.g. 5m, 60d, 1y). Refused from a CLI session: create the key in the dashboard under API Keys",
      type: "string",
    });

  addCommonConfiguration(yargs);
}

function apiKeyPatch(commandName: string, yargs: yargs.Argv): void {
  isValidCommand = true;
  yargs
    .usage(USAGE_PREFIX + " api-key " + commandName + " <id> [options]")
    .demand(/*count*/ 1, /*max*/ 1)
    .example("api-key " + commandName + " 5b3f1c8a-... --name renamed-key", "Renames the API key with the given id")
    .example("api-key " + commandName + " 5b3f1c8a-... --scopes deploy", "Narrows the scope set on the API key")
    .option("name", {
      default: null,
      demand: false,
      description: "New display name for the API key",
      type: "string",
    })
    .option("scopes", {
      default: null,
      demand: false,
      description:
        "New comma-separated list of scopes (deploy, apps, keys, read). Only narrowing works; to add a scope, create a new key in the dashboard under API Keys and revoke this one",
      type: "string",
    })
    .option("ttl", {
      default: null,
      demand: false,
      description:
        "New duration the key remains valid for (e.g. 5m, 60d, 1y). Refused: an expiration cannot be changed; create a new key in the dashboard under API Keys and revoke this one",
      type: "string",
    });

  addCommonConfiguration(yargs);
}

function apiKeyList(commandName: string, yargs: yargs.Argv): void {
  isValidCommand = true;
  yargs
    .usage(USAGE_PREFIX + " api-key " + commandName + " [options]")
    .demand(/*count*/ 0, /*max*/ 0)
    .example("api-key " + commandName, "Lists active API keys in tabular format")
    .example("api-key " + commandName + " --format json", "Lists active API keys in JSON format")
    .example("api-key " + commandName + " --include-revoked", "Includes revoked keys in the output")
    .option("format", {
      default: "table",
      demand: false,
      description: 'Output format to display API keys with ("json" or "table")',
      type: "string",
    })
    .option("include-revoked", {
      default: false,
      demand: false,
      description: "Include revoked API keys in the output",
      type: "boolean",
    });

  addCommonConfiguration(yargs);
}

function apiKeyRemove(commandName: string, yargs: yargs.Argv): void {
  isValidCommand = true;
  yargs
    .usage(USAGE_PREFIX + " api-key " + commandName + " <id>")
    .demand(/*count*/ 1, /*max*/ 1)
    .example("api-key " + commandName + " 5b3f1c8a-4d2e-4a7c-9a1b-8e6f3c2d1b0a", "Revokes the API key with the given id");

  addCommonConfiguration(yargs);
}

function parseApiKeyScopes(input: string): string[] {
  return String(input)
    .split(",")
    .map((s: string) => s.trim())
    .filter((s: string) => s.length > 0);
}

function addCommonConfiguration(yargs: yargs.Argv): void {
  yargs
    .wrap(/*columnLimit*/ null)
    .string("_") // Interpret non-hyphenated arguments as strings (e.g. an app version of '1.10').
    .option("non-interactive", {
      alias: "ci",
      demand: false,
      description: 'Run without interactive prompts. Auto-enabled when the CI environment variable is set to "true".',
      type: "boolean",
    })
    .option("force", {
      demand: false,
      description: "Skip confirmation prompts. Required to run destructive commands in non-interactive mode.",
      type: "boolean",
    })
    .option("ci-metadata", {
      demand: false,
      description:
        "Auto-enrich release/promote/patch descriptions with CI metadata when running in a supported CI provider. Pass --no-ci-metadata to opt out.",
      type: "boolean",
    })
    .fail((msg: string) => {
      reportParseFailure(msg);
    });
}

function appList(commandName: string, yargs: yargs.Argv): void {
  isValidCommand = true;
  yargs
    .usage(USAGE_PREFIX + " app " + commandName + " [options]")
    .demand(/*count*/ 0, /*max*/ 0)
    .example("app " + commandName, "List your apps in tabular format")
    .example("app " + commandName + " --format json", "List your apps in JSON format")
    .option("format", {
      default: "table",
      demand: false,
      description: 'Output format to display your apps with ("json" or "table")',
      type: "string",
    });

  addCommonConfiguration(yargs);
}

function appRemove(commandName: string, yargs: yargs.Argv): void {
  isValidCommand = true;
  yargs
    .usage(USAGE_PREFIX + " app " + commandName + " <appName>")
    .demand(/*count*/ 1, /*max*/ 1) // Require exactly one non-option arguments
    .example("app " + commandName + " MyApp", 'Removes app "MyApp"');

  addCommonConfiguration(yargs);
}

function appTransferList(commandName: string, yargs: yargs.Argv): void {
  isValidCommand = true;
  yargs
    .usage(USAGE_PREFIX + " app-transfer " + commandName + " [options]\n\n" + APP_TRANSFER_SESSION_NOTE)
    .demand(/*count*/ 0, /*max*/ 0)
    .example("app-transfer " + commandName, "Lists pending inbound and outbound cross-workspace transfers")
    .example("app-transfer " + commandName + " --format json", "Lists pending transfers in JSON format")
    .option("format", {
      default: "table",
      demand: false,
      description: 'Output format to display transfers with ("json" or "table")',
      type: "string",
    });

  addCommonConfiguration(yargs);
}

function appTransferCancel(commandName: string, yargs: yargs.Argv): void {
  isValidCommand = true;
  yargs
    .usage(USAGE_PREFIX + " app-transfer " + commandName + " <transferId>")
    .demand(/*count*/ 1, /*max*/ 1)
    .example("app-transfer " + commandName + " 22222222-2222-2222-2222-222222222222", "Cancels that pending outbound transfer");

  addCommonConfiguration(yargs);
}

function listCollaborators(commandName: string, yargs: yargs.Argv): void {
  isValidCommand = true;
  yargs
    .usage(USAGE_PREFIX + " collaborator " + commandName + " <appName> [options]")
    .demand(/*count*/ 1, /*max*/ 1) // Require exactly one non-option arguments
    .example("collaborator " + commandName + " MyApp", 'Lists the collaborators for app "MyApp" in tabular format')
    .example("collaborator " + commandName + " MyApp --format json", 'Lists the collaborators for app "MyApp" in JSON format')
    .option("format", {
      default: "table",
      demand: false,
      description: 'Output format to display collaborators with ("json" or "table")',
      type: "string",
    });

  addCommonConfiguration(yargs);
}

function removeCollaborator(commandName: string, yargs: yargs.Argv): void {
  isValidCommand = true;
  yargs
    .usage(USAGE_PREFIX + " collaborator " + commandName + " <appName> <email>")
    .demand(/*count*/ 2, /*max*/ 2) // Require exactly two non-option arguments
    .example("collaborator " + commandName + " MyApp foo@bar.com", 'Removes foo@bar.com as a collaborator from app "MyApp"');

  addCommonConfiguration(yargs);
}

function sessionList(commandName: string, yargs: yargs.Argv): void {
  isValidCommand = true;
  yargs
    .usage(USAGE_PREFIX + " session " + commandName + " [options]")
    .demand(/*count*/ 0, /*max*/ 0)
    .example("session " + commandName, "Lists your sessions in tabular format")
    .example("session " + commandName + " --format json", "Lists your login sessions in JSON format")
    .option("format", {
      default: "table",
      demand: false,
      description: 'Output format to display your login sessions with ("json" or "table")',
      type: "string",
    });

  addCommonConfiguration(yargs);
}

function sessionRemove(commandName: string, yargs: yargs.Argv): void {
  isValidCommand = true;
  yargs
    .usage(USAGE_PREFIX + " session " + commandName + " <machineName>")
    .demand(/*count*/ 1, /*max*/ 1) // Require exactly one non-option arguments
    .example("session " + commandName + ' "John\'s PC"', 'Removes the existing login session from "John\'s PC"');

  addCommonConfiguration(yargs);
}

function deploymentHistoryClear(commandName: string, yargs: yargs.Argv): void {
  isValidCommand = true;
  yargs
    .usage(USAGE_PREFIX + " deployment " + commandName + " <appName> <deploymentName>")
    .demand(/*count*/ 2, /*max*/ 2) // Require exactly two non-option arguments
    .example(
      "deployment " + commandName + " MyApp MyDeployment",
      'Clears the release history associated with deployment "MyDeployment" from app "MyApp"'
    );

  addCommonConfiguration(yargs);
}

function deploymentReleaseDelete(commandName: string, yargs: yargs.Argv): void {
  isValidCommand = true;
  yargs
    .usage(
      USAGE_PREFIX +
        " deployment " +
        commandName +
        " <appName> <deploymentName> <label> [options]\n\n" +
        "Permanently deletes one release. The release must be disabled and must not be the newest of its deployment. " +
        "The server also refuses a release that still decides what one binary version receives. " +
        "You need the Owner or Admin role on the app, and an API key also needs the apps scope."
    )
    .demand(3, 3)
    .example(
      "deployment " + commandName + " MyApp MyDeployment v4",
      'Deletes release v4 from deployment "MyDeployment" of app "MyApp", after asking for confirmation'
    )
    .example(
      "deployment " + commandName + " MyApp MyDeployment v4 --force",
      "Deletes the release without asking, as non-interactive mode requires"
    );

  addCommonConfiguration(yargs);
}

function deploymentList(commandName: string, yargs: yargs.Argv): void {
  isValidCommand = true;
  yargs
    .usage(USAGE_PREFIX + " deployment " + commandName + " <appName> [options]")
    .demand(/*count*/ 1, /*max*/ 1) // Require exactly one non-option arguments
    .example("deployment " + commandName + " MyApp", 'Lists the deployments for app "MyApp" in tabular format')
    .example("deployment " + commandName + " MyApp --format json", 'Lists the deployments for app "MyApp" in JSON format')
    .option("format", {
      default: "table",
      demand: false,
      description: 'Output format to display your deployments with ("json" or "table")',
      type: "string",
    })
    .option("displayKeys", {
      alias: "k",
      default: false,
      demand: false,
      description: "Specifies whether to display the deployment keys",
      type: "boolean",
    });
  addCommonConfiguration(yargs);
}

function deploymentMetrics(commandName: string, yargs: yargs.Argv): void {
  isValidCommand = true;
  yargs
    .usage(USAGE_PREFIX + " deployment " + commandName + " <appName> <deploymentName> [options]")
    .demand(2, 2)
    .example(
      "deployment " + commandName + " MyApp MyDeployment",
      'Displays the last 30 days of daily metrics for deployment "MyDeployment" from app "MyApp"'
    )
    .example(
      "deployment " + commandName + " MyApp MyDeployment --from 2026-08-01 --to 2026-08-15",
      "Displays the daily metrics recorded between the two dates"
    )
    .example(
      "deployment " + commandName + " MyApp MyDeployment --format json",
      "Displays the daily metrics in JSON format, for scripting"
    )
    .option("format", {
      default: "table",
      demand: false,
      description: 'Output format to display the metrics history with ("json" or "table")',
      type: "string",
    })
    .option("from", {
      default: null,
      demand: false,
      description: "First UTC day to report, as YYYY-MM-DD. Defaults to 29 days before the end of the range",
      type: "string",
    })
    .option("to", {
      default: null,
      demand: false,
      description: "Last UTC day to report, as YYYY-MM-DD. Defaults to today",
      type: "string",
    });

  addCommonConfiguration(yargs);
}

function deploymentRemove(commandName: string, yargs: yargs.Argv): void {
  isValidCommand = true;
  yargs
    .usage(USAGE_PREFIX + " deployment " + commandName + " <appName> <deploymentName>")
    .demand(/*count*/ 2, /*max*/ 2) // Require exactly two non-option arguments
    .example("deployment " + commandName + " MyApp MyDeployment", 'Removes deployment "MyDeployment" from app "MyApp"');

  addCommonConfiguration(yargs);
}

function deploymentHistory(commandName: string, yargs: yargs.Argv): void {
  isValidCommand = true;
  yargs
    .usage(USAGE_PREFIX + " deployment " + commandName + " <appName> <deploymentName> [options]")
    .demand(/*count*/ 2, /*max*/ 2) // Require exactly two non-option arguments
    .example(
      "deployment " + commandName + " MyApp MyDeployment",
      'Displays the release history for deployment "MyDeployment" from app "MyApp" in tabular format'
    )
    .example(
      "deployment " + commandName + " MyApp MyDeployment --format json",
      'Displays the release history for deployment "MyDeployment" from app "MyApp" in JSON format'
    )
    .option("format", {
      default: "table",
      demand: false,
      description: 'Output format to display the release history with ("json" or "table")',
      type: "string",
    });

  addCommonConfiguration(yargs);
}

yargs
  .usage(USAGE_PREFIX + " <command>")
  .parserConfiguration({ "nargs-eats-options": true, "parse-positional-numbers": false })
  .demand(/*count*/ 1, /*max*/ 1) // Require exactly one non-option argument.
  .command("access-key", "View and manage the access keys associated with your account", (yargs: yargs.Argv) => {
    yargs
      .usage(USAGE_PREFIX + " access-key <command>")
      .demand(/*count*/ 2, /*max*/ 2) // Require exactly two non-option arguments.
      .command("add", "Create a new access key (dashboard only, under Account > CLI access keys)", (yargs: yargs.Argv) =>
        accessKeyAdd("add", yargs)
      )
      .command("patch", "Rename an existing access key (its lifetime cannot be changed; revoke and recreate)", (yargs: yargs.Argv) =>
        accessKeyPatch("patch", yargs)
      )
      .command("remove", "Remove an existing access key", (yargs: yargs.Argv) => accessKeyRemove("remove", yargs))
      .command("rm", "Remove an existing access key", (yargs: yargs.Argv) => accessKeyRemove("rm", yargs))
      .command("list", "List the access keys associated with your account", (yargs: yargs.Argv) => accessKeyList("list", yargs))
      .command("ls", "List the access keys associated with your account", (yargs: yargs.Argv) => accessKeyList("ls", yargs))
      .check((_argv: any, _aliases: { [aliases: string]: string }): any => isValidCommand); // Report unrecognized, non-hyphenated command category.

    addCommonConfiguration(yargs);
  })
  .command("api-key", "View and manage the API keys associated with your tenant (for CI/CD)", (yargs: yargs.Argv) => {
    yargs
      .usage(USAGE_PREFIX + " api-key <command>")
      .demand(/*count*/ 2, /*max*/ 2)
      .command("add", "Create a new API key for CI/CD use (dashboard only, under API Keys)", (yargs: yargs.Argv) =>
        apiKeyAdd("add", yargs)
      )
      .command(
        "patch",
        "Rename an existing API key or narrow its scopes (a new expiration or wider scopes need a new key)",
        (yargs: yargs.Argv) => apiKeyPatch("patch", yargs)
      )
      .command("list", "List the API keys associated with your tenant", (yargs: yargs.Argv) => apiKeyList("list", yargs))
      .command("ls", "List the API keys associated with your tenant", (yargs: yargs.Argv) => apiKeyList("ls", yargs))
      .command("remove", "Revoke an existing API key", (yargs: yargs.Argv) => apiKeyRemove("remove", yargs))
      .command("rm", "Revoke an existing API key", (yargs: yargs.Argv) => apiKeyRemove("rm", yargs))
      .check((_argv: any, _aliases: { [aliases: string]: string }): any => isValidCommand);

    addCommonConfiguration(yargs);
  })
  .command("app", "View and manage your apps", (yargs: yargs.Argv) => {
    yargs
      .usage(USAGE_PREFIX + " app <command>")
      .demand(/*count*/ 2, /*max*/ 2) // Require exactly two non-option arguments.
      .command("add", "Add a new app to your account", (yargs: yargs.Argv): void => {
        isValidCommand = true;
        yargs
          .usage(USAGE_PREFIX + " app add <appName>")
          .demand(/*count*/ 1, /*max*/ 1) // Require exactly one non-option arguments
          .example("app add MyApp", 'Adds app "MyApp"');

        addCommonConfiguration(yargs);
      })
      .command("remove", "Remove an app from your account", (yargs: yargs.Argv) => appRemove("remove", yargs))
      .command("rm", "Remove an app from your account", (yargs: yargs.Argv) => appRemove("rm", yargs))
      .command("rename", "Rename an existing app", (yargs: yargs.Argv) => {
        isValidCommand = true;
        yargs
          .usage(USAGE_PREFIX + " app rename <currentAppName> <newAppName>")
          .demand(/*count*/ 2, /*max*/ 2) // Require exactly two non-option arguments
          .example("app rename CurrentName NewName", 'Renames app "CurrentName" to "NewName"');

        addCommonConfiguration(yargs);
      })
      .command("list", "Lists the apps associated with your account", (yargs: yargs.Argv) => appList("list", yargs))
      .command("ls", "Lists the apps associated with your account", (yargs: yargs.Argv) => appList("ls", yargs))
      .command("transfer", "Transfer ownership to another account in the same workspace", (yargs: yargs.Argv) => {
        isValidCommand = true;
        yargs
          .usage(
            USAGE_PREFIX +
              " app transfer <appName> <email>\n\n" +
              "Moves ownership immediately within the same workspace. For a different workspace, use `aether app-transfer create`."
          )
          .demand(/*count*/ 2, /*max*/ 2) // Require exactly two non-option arguments
          .example("app transfer MyApp foo@bar.com", 'Transfers the ownership of app "MyApp" to an account with email "foo@bar.com"');

        addCommonConfiguration(yargs);
      })
      .check((_argv: any, _aliases: { [aliases: string]: string }): any => isValidCommand); // Report unrecognized, non-hyphenated command category.

    addCommonConfiguration(yargs);
  })
  .command("app-transfer", "Create and manage cross-workspace app transfer invites", (yargs: yargs.Argv) => {
    yargs
      .usage(USAGE_PREFIX + " app-transfer <command>\n\n" + APP_TRANSFER_CROSS_WORKSPACE_NOTE + "\n" + APP_TRANSFER_SESSION_NOTE)
      .demand(/*count*/ 2, /*max*/ 2)
      .command("create", "Create a pending cross-workspace transfer invite", (yargs: yargs.Argv): void => {
        isValidCommand = true;
        yargs
          .usage(USAGE_PREFIX + " app-transfer create <appName> <email>\n\n" + APP_TRANSFER_STEP_UP_NOTE)
          .demand(2, 2)
          .example(
            "app-transfer create MyApp other@example.com",
            'Creates a pending invite to move app "MyApp" to the account with that email'
          )
          .example(
            "app-transfer create MyApp other@example.com --totp 123456",
            "Sends a current authenticator code with the request, for accounts with multi-factor authentication"
          )
          .example(
            "app-transfer create MyApp other@example.com --acknowledge-custom-hostnames",
            "Creates the invite from a workspace that has a custom hostname in use"
          )
          .option("totp", {
            demand: false,
            description:
              "Current six-digit authenticator code of the account this credential belongs to, required when it has multi-factor authentication. Each code confirms one transfer",
            nargs: 1,
            type: "string",
          })
          .option("acknowledge-custom-hostnames", {
            default: false,
            demand: false,
            description:
              "Confirm the transfer when your workspace has a custom hostname in use. Installed copies of the app that check for updates on that hostname stop getting them once the transfer is accepted",
            type: "boolean",
          });

        addCommonConfiguration(yargs);
      })
      .command("list", "List pending inbound and outbound transfers", (yargs: yargs.Argv) => appTransferList("list", yargs))
      .command("ls", "List pending inbound and outbound transfers", (yargs: yargs.Argv) => appTransferList("ls", yargs))
      .command("accept", "Accept a pending inbound transfer", (yargs: yargs.Argv): void => {
        isValidCommand = true;
        yargs
          .usage(USAGE_PREFIX + " app-transfer accept <transferId>\n\n" + APP_TRANSFER_SESSION_NOTE)
          .demand(/*count*/ 1, /*max*/ 1)
          .example(
            "app-transfer accept 22222222-2222-2222-2222-222222222222",
            "Accepts that pending transfer into your workspace"
          );

        addCommonConfiguration(yargs);
      })
      .command("cancel", "Cancel a pending outbound transfer", (yargs: yargs.Argv) => appTransferCancel("cancel", yargs))
      .command("rm", "Cancel a pending outbound transfer", (yargs: yargs.Argv) => appTransferCancel("rm", yargs))
      .check((_argv: any, _aliases: { [aliases: string]: string }): any => isValidCommand);

    addCommonConfiguration(yargs);
  })
  .command("collaborator", "View and manage app collaborators", (yargs: yargs.Argv) => {
    yargs
      .usage(USAGE_PREFIX + " collaborator <command>")
      .demand(/*count*/ 2, /*max*/ 2) // Require exactly two non-option arguments.
      .command("add", "Add a new collaborator to an app", (yargs: yargs.Argv): void => {
        isValidCommand = true;
        yargs
          .usage(USAGE_PREFIX + " collaborator add <appName> <email>")
          .demand(/*count*/ 2, /*max*/ 2) // Require exactly two non-option arguments
          .example("collaborator add MyApp foo@bar.com", 'Adds foo@bar.com as a collaborator to app "MyApp"');

        addCommonConfiguration(yargs);
      })
      .command("remove", "Remove a collaborator from an app", (yargs: yargs.Argv) => removeCollaborator("remove", yargs))
      .command("rm", "Remove a collaborator from an app", (yargs: yargs.Argv) => removeCollaborator("rm", yargs))
      .command("list", "List the collaborators for an app", (yargs: yargs.Argv) => listCollaborators("list", yargs))
      .command("ls", "List the collaborators for an app", (yargs: yargs.Argv) => listCollaborators("ls", yargs))
      .check((_argv: any, _aliases: { [aliases: string]: string }): any => isValidCommand); // Report unrecognized, non-hyphenated command category.

    addCommonConfiguration(yargs);
  })
  .command("debug", "View the Aether debug logs for a running app", (yargs: yargs.Argv) => {
    isValidCommand = true;
    yargs
      .usage(USAGE_PREFIX + " debug <platform>")
      .demand(/*count*/ 1, /*max*/ 1) // Require exactly one non-option arguments
      .example("debug android", "View the Aether debug logs for an Android emulator or device")
      .example("debug ios", "View the Aether debug logs for the iOS simulator");

    addCommonConfiguration(yargs);
  })
  .command("deployment", "View and manage your app deployments", (yargs: yargs.Argv) => {
    yargs
      .usage(USAGE_PREFIX + " deployment <command>")
      .demand(/*count*/ 2, /*max*/ 2) // Require exactly two non-option arguments.
      .command("add", "Add a new deployment to an app", (yargs: yargs.Argv): void => {
        isValidCommand = true;
        yargs
          .usage(USAGE_PREFIX + " deployment add <appName> <deploymentName>")
          .demand(/*count*/ 2, /*max*/ 2) // Require exactly two non-option arguments
          .example("deployment add MyApp MyDeployment", 'Adds deployment "MyDeployment" to app "MyApp"')
          .example("deployment add MyApp MyDeployment -k=abc123", 'Adds deployment key "abc123"')
          .option("key", {
            alias: "k",
            demand: false,
            description: "Specify deployment key",
            nargs: 1,
            type: "string",
          });

        addCommonConfiguration(yargs);
      })
      .command("clear", "Clear the release history associated with a deployment", (yargs: yargs.Argv) =>
        deploymentHistoryClear("clear", yargs)
      )
      .command("delete-release", "Delete one disabled release from a deployment", (yargs: yargs.Argv) =>
        deploymentReleaseDelete("delete-release", yargs)
      )
      .command("remove", "Remove a deployment from an app", (yargs: yargs.Argv) => deploymentRemove("remove", yargs))
      .command("rm", "Remove a deployment from an app", (yargs: yargs.Argv) => deploymentRemove("rm", yargs))
      .command("rename", "Rename an existing deployment", (yargs: yargs.Argv) => {
        isValidCommand = true;
        yargs
          .usage(USAGE_PREFIX + " deployment rename <appName> <currentDeploymentName> <newDeploymentName>")
          .demand(/*count*/ 3, /*max*/ 3) // Require exactly three non-option arguments
          .example(
            "deployment rename MyApp CurrentDeploymentName NewDeploymentName",
            'Renames deployment "CurrentDeploymentName" to "NewDeploymentName"'
          );

        addCommonConfiguration(yargs);
      })
      .command("list", "List the deployments associated with an app", (yargs: yargs.Argv) => deploymentList("list", yargs))
      .command("ls", "List the deployments associated with an app", (yargs: yargs.Argv) => deploymentList("ls", yargs))
      .command("history", "Display the release history for a deployment", (yargs: yargs.Argv) => deploymentHistory("history", yargs))
      .command("h", "Display the release history for a deployment", (yargs: yargs.Argv) => deploymentHistory("h", yargs))
      .command("metrics", "Display the daily metrics history for a deployment", (yargs: yargs.Argv) =>
        deploymentMetrics("metrics", yargs)
      )
      .command("m", "Display the daily metrics history for a deployment", (yargs: yargs.Argv) => deploymentMetrics("m", yargs))
      .check((_argv: any, _aliases: { [aliases: string]: string }): any => isValidCommand); // Report unrecognized, non-hyphenated command category.

    addCommonConfiguration(yargs);
  })
  .command("login", "Authenticate with the Aether server to begin managing your apps", (yargs: yargs.Argv) => {
    isValidCommand = true;
    yargs
      .usage(USAGE_PREFIX + " login [options]")
      .demand(/*count*/ 0, /*max*/ 0)
      .example("login", "Opens your browser to authorize this machine")
      .example("login --device", "Prints a code to enter in a browser elsewhere (SSH, headless)")
      .example("login --accessKey=mykey", 'Logs in non-interactively using access key "mykey" (for CI/CD)')
      .option("accessKey", {
        alias: "key",
        default: null,
        demand: false,
        description: "Access key to authenticate non-interactively, instead of opening a browser",
        nargs: 1,
        type: "string",
      })
      .option("device", {
        default: false,
        demand: false,
        description: "Authorize with a printed code instead of a local browser callback",
        type: "boolean",
      })
      .option("password", {
        default: false,
        demand: false,
        description: "Deprecated. Sign in with email and password; fails on accounts with MFA",
        type: "boolean",
      })
      .option("serverUrl", {
        default: null,
        demand: false,
        description: "Override the default Aether server URL (advanced)",
        type: "string",
      })
      .check((_argv: any, _aliases: { [aliases: string]: string }): any => isValidCommand);

    addCommonConfiguration(yargs);
  })
  .command("logout", "Log out of the current session", (yargs: yargs.Argv) => {
    isValidCommand = true;
    yargs
      .usage(USAGE_PREFIX + " logout")
      .demand(/*count*/ 0, /*max*/ 0)
      .example("logout", "Logs out and ends your current session");
    addCommonConfiguration(yargs);
  })
  .command("patch", "Update the metadata for an existing release", (yargs: yargs.Argv) => {
    yargs
      .usage(USAGE_PREFIX + " patch <appName> <deploymentName> [options]")
      .demand(/*count*/ 2, /*max*/ 2) // Require exactly two non-option arguments
      .example(
        'patch MyApp Production --des "Updated description" -r 50%',
        'Updates the description of the latest release for "MyApp" app\'s "Production" deployment and updates the rollout value to 50%'
      )
      .example(
        'patch MyApp Production -l v3 --des "Updated description for v3"',
        'Updates the description of the release with label v3 for "MyApp" app\'s "Production" deployment'
      )
      .option("label", {
        alias: "l",
        default: null,
        demand: false,
        description: "Label of the release to update. Defaults to the latest release within the specified deployment",
        type: "string",
      })
      .option("description", {
        alias: "des",
        default: null,
        demand: false,
        description: "Description of the changes made to the app with this release",
        type: "string",
      })
      .option("disabled", {
        alias: "x",
        default: null,
        demand: false,
        description: "Specifies whether this release should be immediately downloadable",
        type: "boolean",
      })
      .option("mandatory", {
        alias: "m",
        default: null,
        demand: false,
        description: "Specifies whether this release should be considered mandatory",
        type: "boolean",
      })
      .option("rollout", {
        alias: "r",
        default: null,
        demand: false,
        description:
          "Percentage of users this release should be immediately available to. This attribute can only be increased from the current value.",
        type: "string",
      })
      .option("targetBinaryVersion", {
        alias: "t",
        default: null,
        demand: false,
        description: "Semver expression that specifies the binary app version(s) this release is targeting (e.g. 1.1.0, ~1.2.3).",
        type: "string",
      })
      .check((argv: any, _aliases: { [aliases: string]: string }): any => {
        return isValidRollout(argv);
      });

    addCommonConfiguration(yargs);
  })
  .command("promote", "Promote the latest release from one app deployment to another", (yargs: yargs.Argv) => {
    yargs
      .usage(USAGE_PREFIX + " promote <appName> <sourceDeploymentName> <destDeploymentName> [options]")
      .demand(/*count*/ 3, /*max*/ 3) // Require exactly three non-option arguments
      .example(
        "promote MyApp Staging Production",
        'Promotes the latest release within the "Staging" deployment of "MyApp" to "Production"'
      )
      .example(
        'promote MyApp Staging Production --des "Production rollout" -r 25',
        'Promotes the latest release within the "Staging" deployment of "MyApp" to "Production", with an updated description, and targeting only 25% of the users'
      )
      .option("description", {
        alias: "des",
        default: null,
        demand: false,
        description:
          "Description of the changes made to the app with this release. If omitted, the description from the release being promoted will be used.",
        type: "string",
      })
      .option("label", {
        alias: "l",
        default: null,
        demand: false,
        description: "Label of the source release that will be taken. If omitted, the latest release being promoted will be used.",
        type: "string",
      })
      .option("disabled", {
        alias: "x",
        default: null,
        demand: false,
        description:
          "Specifies whether this release should be immediately downloadable. If omitted, the disabled attribute from the release being promoted will be used.",
        type: "boolean",
      })
      .option("mandatory", {
        alias: "m",
        default: null,
        demand: false,
        description:
          "Specifies whether this release should be considered mandatory. If omitted, the mandatory property from the release being promoted will be used.",
        type: "boolean",
      })
      .option("noDuplicateReleaseError", {
        default: false,
        demand: false,
        description:
          "When this flag is set, promoting a package that is identical to the latest release on the target deployment will produce a warning instead of an error",
        type: "boolean",
      })
      .option("rollout", {
        alias: "r",
        default: "100%",
        demand: false,
        description: "Percentage of users this update should be immediately available to",
        type: "string",
      })
      .option("targetBinaryVersion", {
        alias: "t",
        default: null,
        demand: false,
        description:
          "Semver expression that specifies the binary app version(s) this release is targeting (e.g. 1.1.0, ~1.2.3). If omitted, the target binary version property from the release being promoted will be used.",
        type: "string",
      })
      .check((argv: any, _aliases: { [aliases: string]: string }): any => {
        return isValidRollout(argv);
      });

    addCommonConfiguration(yargs);
  })
  .command("register", "Register a new Aether account", (yargs: yargs.Argv) => {
    isValidCommand = true;
    yargs
      .usage(USAGE_PREFIX + " register")
      .demand(/*count*/ 0, /*max*/ 0)
      .example("register", "Prompts for email, name, and password to register a new account")
      .option("serverUrl", {
        default: null,
        demand: false,
        description: "Override the default Aether server URL (advanced)",
        type: "string",
      })
      .check((_argv: any, _aliases: { [aliases: string]: string }): any => isValidCommand);

    addCommonConfiguration(yargs);
  })
  .command("release", "Release an update to an app deployment", (yargs: yargs.Argv) => {
    yargs
      .usage(USAGE_PREFIX + " release <appName> <updateContentsPath> <targetBinaryVersion> [options]")
      .demand(/*count*/ 3, /*max*/ 3) // Require exactly three non-option arguments.
      .example(
        'release MyApp app.js "*"',
        'Releases the "app.js" file to the "MyApp" app\'s "Staging" deployment, targeting any binary version using the "*" wildcard range syntax.'
      )
      .example(
        "release MyApp ./platforms/ios/www 1.0.3 -d Production",
        'Releases the "./platforms/ios/www" folder and all its contents to the "MyApp" app\'s "Production" deployment, targeting only the 1.0.3 binary version'
      )
      .example(
        "release MyApp ./platforms/ios/www 1.0.3 -d Production -r 20",
        'Releases the "./platforms/ios/www" folder and all its contents to the "MyApp" app\'s "Production" deployment, targeting the 1.0.3 binary version and rolling out to about 20% of the users'
      )
      .option("deploymentName", {
        alias: "d",
        default: "Staging",
        demand: false,
        description: "Deployment to release the update to",
        type: "string",
      })
      .option("description", {
        alias: "des",
        default: null,
        demand: false,
        description: "Description of the changes made to the app in this release",
        type: "string",
      })
      .option("disabled", {
        alias: "x",
        default: false,
        demand: false,
        description: "Specifies whether this release should be immediately downloadable",
        type: "boolean",
      })
      .option("mandatory", {
        alias: "m",
        default: false,
        demand: false,
        description: "Specifies whether this release should be considered mandatory",
        type: "boolean",
      })
      .option("noDuplicateReleaseError", {
        default: false,
        demand: false,
        description:
          "When this flag is set, releasing a package that is identical to the latest release will produce a warning instead of an error",
        type: "boolean",
      })
      .option("privateKeyPath", {
        alias: "k",
        default: null,
        demand: false,
        description:
          "Path to a private key used for code signing. Repeat for each key. The update contents must be a directory named CodePush.",
        type: "array",
        nargs: 1,
      })
      .option("allowPostQuantumOnly", {
        default: false,
        demand: false,
        description: "Allow a release signed only with ML-DSA-65 keys (no RSA outer token).",
        type: "boolean",
      })
      .option("rollout", {
        alias: "r",
        default: "100%",
        demand: false,
        description: "Percentage of users this release should be available to",
        type: "string",
      })
      .option("json", {
        demand: false,
        description:
          "Emit a JSON object describing the released package as the last line of stdout. Progress messages route to stderr.",
        type: "boolean",
      })
      .check((argv: any, _aliases: { [aliases: string]: string }): any => {
        return checkValidReleaseOptions(argv);
      });

    addCommonConfiguration(yargs);
  })
  .command("release-react", "Release a React Native update to an app deployment", (yargs: yargs.Argv) => {
    yargs
      .usage(USAGE_PREFIX + " release-react <appName> <platform> [options]")
      .demand(/*count*/ 2, /*max*/ 2) // Require exactly two non-option arguments
      .example(
        "release-react MyApp-iOS ios",
        'Releases the React Native iOS project in the current working directory to the "MyApp-iOS" app\'s "Staging" deployment'
      )
      .example(
        "release-react MyApp-Android android -d Production",
        'Releases the React Native Android project in the current working directory to the "MyApp-Android" app\'s "Production" deployment'
      )
      .option("bundleName", {
        alias: "b",
        default: null,
        demand: false,
        description:
          'Name of the generated JS bundle file. If unspecified, the standard bundle name will be used, depending on the specified platform: "main.jsbundle" (iOS) or "index.android.bundle" (Android)',
        type: "string",
      })
      .option("deploymentName", {
        alias: "d",
        default: "Staging",
        demand: false,
        description: "Deployment to release the update to",
        type: "string",
      })
      .option("description", {
        alias: "des",
        default: null,
        demand: false,
        description: "Description of the changes made to the app with this release",
        type: "string",
      })
      .option("development", {
        alias: "dev",
        default: false,
        demand: false,
        description: "Specifies whether to generate a dev or release build",
        type: "boolean",
      })
      .option("disabled", {
        alias: "x",
        default: false,
        demand: false,
        description: "Specifies whether this release should be immediately downloadable",
        type: "boolean",
      })
      .option("entryFile", {
        alias: "e",
        default: null,
        demand: false,
        description:
          'Path to the app\'s entry Javascript file. If omitted, "index.<platform>.js" and then "index.js" will be used (if they exist)',
        type: "string",
      })
      .option("gradleFile", {
        alias: "g",
        default: null,
        demand: false,
        description: "Path to the gradle file which specifies the binary version you want to target this release at (android only).",
      })
      .option("mandatory", {
        alias: "m",
        default: false,
        demand: false,
        description: "Specifies whether this release should be considered mandatory",
        type: "boolean",
      })
      .option("noDuplicateReleaseError", {
        default: false,
        demand: false,
        description:
          "When this flag is set, releasing a package that is identical to the latest release will produce a warning instead of an error",
        type: "boolean",
      })
      .option("plistFile", {
        alias: "p",
        default: null,
        demand: false,
        description: "Path to the plist file which specifies the binary version you want to target this release at (iOS only).",
      })
      .option("plistFilePrefix", {
        alias: "pre",
        default: null,
        demand: false,
        description: "Prefix to append to the file name when attempting to find your app's Info.plist file (iOS only).",
      })
      .option("rollout", {
        alias: "r",
        default: "100%",
        demand: false,
        description: "Percentage of users this release should be immediately available to",
        type: "string",
      })
      .option("sourcemapOutput", {
        alias: "s",
        default: null,
        demand: false,
        description:
          "Path to where the sourcemap for the resulting bundle should be written. If omitted, a sourcemap will not be generated.",
        type: "string",
      })
      .option("targetBinaryVersion", {
        alias: "t",
        default: null,
        demand: false,
        description:
          'Semver expression that specifies the binary app version(s) this release is targeting (e.g. 1.1.0, ~1.2.3). If omitted, the release will target the exact version specified in the "Info.plist" (iOS) or "build.gradle" (Android) files.',
        type: "string",
      })
      .option("outputDir", {
        alias: "o",
        default: null,
        demand: false,
        description:
          "Path to where the bundle and sourcemap should be written. If omitted, a bundle and sourcemap will not be written.",
        type: "string",
      })
      .option("useHermes", {
        alias: "h",
        demand: false,
        description:
          "Compile to Hermes bytecode without checking the project. Pass --useHermes false to release plain JavaScript even when Hermes is detected",
        type: "boolean",
      })
      .option("podFile", {
        alias: "pod",
        default: null,
        demand: false,
        description: "Path to the cocopods config file (iOS only).",
        type: "string",
      })
      .option("extraHermesFlags", {
        alias: "hf",
        default: [],
        demand: false,
        description: "Flags that get passed to Hermes, JavaScript to bytecode compiler. Can be specified multiple times.",
        type: "array",
      })
      .option("privateKeyPath", {
        alias: "k",
        default: null,
        demand: false,
        description: "Path to a private key used for code signing. Repeat for each key.",
        type: "array",
        nargs: 1,
      })
      .option("allowPostQuantumOnly", {
        default: false,
        demand: false,
        description: "Allow a release signed only with ML-DSA-65 keys (no RSA outer token).",
        type: "boolean",
      })
      .option("xcodeProjectFile", {
        alias: "xp",
        default: null,
        demand: false,
        description: "Path to the Xcode project or project.pbxproj file",
        type: "string",
      })
      .option("xcodeTargetName", {
        alias: "xt",
        default: undefined,
        demand: false,
        description:
          "Name of target (PBXNativeTarget) which specifies the binary version you want to target this release at (iOS only)",
        type: "string",
      })
      .option("buildConfigurationName", {
        alias: "c",
        default: undefined,
        demand: false,
        description:
          "Name of build configuration which specifies the binary version you want to target this release at. For example, 'Debug' or 'Release' (iOS only)",
        type: "string",
      })
      .option("json", {
        demand: false,
        description:
          "Emit a JSON object describing the released package as the last line of stdout. Progress messages route to stderr.",
        type: "boolean",
      })
      .check((argv: any, _aliases: { [aliases: string]: string }): any => {
        return checkValidReleaseOptions(argv);
      });

    addCommonConfiguration(yargs);
  })
  .command("rollback", "Rollback the latest release for an app deployment", (yargs: yargs.Argv) => {
    yargs
      .usage(USAGE_PREFIX + " rollback <appName> <deploymentName> [options]")
      .demand(/*count*/ 2, /*max*/ 2) // Require exactly two non-option arguments
      .example("rollback MyApp Production", 'Performs a rollback on the "Production" deployment of "MyApp"')
      .example(
        "rollback MyApp Production --targetRelease v4",
        'Performs a rollback on the "Production" deployment of "MyApp" to the v4 release'
      )
      .option("targetRelease", {
        alias: "r",
        default: null,
        demand: false,
        description:
          "Label of the release to roll the specified deployment back to (e.g. v4). If omitted, the deployment will roll back to the previous release.",
        type: "string",
      });

    addCommonConfiguration(yargs);
  })
  .command("session", "View and manage the current login sessions associated with your account", (yargs: yargs.Argv) => {
    yargs
      .usage(USAGE_PREFIX + " session <command>")
      .demand(/*count*/ 2, /*max*/ 2) // Require exactly two non-option arguments.
      .command("remove", "Remove an existing login session", (yargs: yargs.Argv) => sessionRemove("remove", yargs))
      .command("rm", "Remove an existing login session", (yargs: yargs.Argv) => sessionRemove("rm", yargs))
      .command("list", "List the current login sessions associated with your account", (yargs: yargs.Argv) =>
        sessionList("list", yargs)
      )
      .command("ls", "List the current login sessions associated with your account", (yargs: yargs.Argv) => sessionList("ls", yargs))
      .check((_argv: any, _aliases: { [aliases: string]: string }): any => isValidCommand); // Report unrecognized, non-hyphenated command category.

    addCommonConfiguration(yargs);
  })
  .command("whoami", "Display the account info for the current login session", (yargs: yargs.Argv) => {
    isValidCommand = true;
    yargs
      .usage(USAGE_PREFIX + " whoami")
      .demand(/*count*/ 0, /*max*/ 0)
      .example("whoami", "Display the account info for the current login session");
    addCommonConfiguration(yargs);
  })
  .alias("v", "version")
  .version(packageJson.version)
  .wrap(/*columnLimit*/ null)
  .fail((msg: string) => {
    reportParseFailure(msg, true);
  }).argv;

export function createCommand(): cli.ICommand {
  let cmd: cli.ICommand;

  const argv = yargs.parseSync();

  if (!wasHelpShown && argv._ && argv._.length > 0) {
    // Create a command object
    const arg0: any = argv._[0];
    const arg1: any = argv._[1];
    const arg2: any = argv._[2];
    const arg3: any = argv._[3];
    const arg4: any = argv._[4];

    switch (arg0) {
      case "access-key":
        switch (arg1) {
          case "add":
            if (arg2) {
              cmd = { type: cli.CommandType.accessKeyAdd };
              const accessKeyAddCmd = <cli.IAccessKeyAddCommand>cmd;
              accessKeyAddCmd.name = arg2;
              const ttlOption: string = argv["ttl"] as any;
              if (isDefined(ttlOption)) {
                accessKeyAddCmd.ttl = parseDurationMilliseconds(ttlOption);
              }
            }
            break;

          case "patch":
            if (arg2) {
              cmd = { type: cli.CommandType.accessKeyPatch };
              const accessKeyPatchCmd = <cli.IAccessKeyPatchCommand>cmd;
              accessKeyPatchCmd.oldName = arg2;

              const newNameOption: string = argv["name"] as any;
              const ttlOption: string = argv["ttl"] as any;
              if (isDefined(newNameOption)) {
                accessKeyPatchCmd.newName = newNameOption;
              }

              if (isDefined(ttlOption)) {
                accessKeyPatchCmd.ttl = parseDurationMilliseconds(ttlOption);
              }
            }
            break;

          case "list":
          case "ls":
            cmd = { type: cli.CommandType.accessKeyList };

            (<cli.IAccessKeyListCommand>cmd).format = argv["format"] as any;
            break;

          case "remove":
          case "rm":
            if (arg2) {
              cmd = { type: cli.CommandType.accessKeyRemove };

              (<cli.IAccessKeyRemoveCommand>cmd).accessKey = arg2;
            }
            break;
        }
        break;

      case "api-key":
        switch (arg1) {
          case "add":
            if (arg2 && isDefined(argv["scopes"])) {
              cmd = { type: cli.CommandType.apiKeyAdd };
              const apiKeyAddCmd = <cli.IApiKeyAddCommand>cmd;
              apiKeyAddCmd.name = arg2;
              apiKeyAddCmd.scopes = parseApiKeyScopes(argv["scopes"] as any) as any;
              const ttlOption: string = argv["ttl"] as any;
              if (isDefined(ttlOption)) {
                apiKeyAddCmd.ttl = parseDurationMilliseconds(ttlOption);
              }
            }
            break;

          case "patch":
            if (arg2) {
              cmd = { type: cli.CommandType.apiKeyPatch };
              const apiKeyPatchCmd = <cli.IApiKeyPatchCommand>cmd;
              apiKeyPatchCmd.id = arg2;

              const nameOption: string = argv["name"] as any;
              const scopesOption: string = argv["scopes"] as any;
              const ttlOption: string = argv["ttl"] as any;
              if (isDefined(nameOption)) {
                apiKeyPatchCmd.newName = nameOption;
              }
              if (isDefined(scopesOption)) {
                apiKeyPatchCmd.scopes = parseApiKeyScopes(scopesOption) as any;
              }
              if (isDefined(ttlOption)) {
                apiKeyPatchCmd.ttl = parseDurationMilliseconds(ttlOption);
              }
            }
            break;

          case "list":
          case "ls":
            cmd = { type: cli.CommandType.apiKeyList };
            (<cli.IApiKeyListCommand>cmd).format = argv["format"] as any;
            (<cli.IApiKeyListCommand>cmd).includeRevoked = argv["include-revoked"] as any;
            break;

          case "remove":
          case "rm":
            if (arg2) {
              cmd = { type: cli.CommandType.apiKeyRemove };
              (<cli.IApiKeyRemoveCommand>cmd).id = arg2;
            }
            break;
        }
        break;

      case "app":
        switch (arg1) {
          case "add":
            if (arg2) {
              cmd = { type: cli.CommandType.appAdd };

              (<cli.IAppAddCommand>cmd).appName = arg2;
            }
            break;

          case "list":
          case "ls":
            cmd = { type: cli.CommandType.appList };

            (<cli.IAppListCommand>cmd).format = argv["format"] as any;
            break;

          case "remove":
          case "rm":
            if (arg2) {
              cmd = { type: cli.CommandType.appRemove };

              (<cli.IAppRemoveCommand>cmd).appName = arg2;
            }
            break;

          case "rename":
            if (arg2 && arg3) {
              cmd = { type: cli.CommandType.appRename };

              const appRenameCommand = <cli.IAppRenameCommand>cmd;

              appRenameCommand.currentAppName = arg2;
              appRenameCommand.newAppName = arg3;
            }
            break;

          case "transfer":
            if (arg2 && arg3) {
              cmd = { type: cli.CommandType.appTransfer };

              const appTransferCommand = <cli.IAppTransferCommand>cmd;

              appTransferCommand.appName = arg2;
              appTransferCommand.email = arg3;
            }
            break;
        }
        break;

      case "app-transfer":
        switch (arg1) {
          case "create":
            if (arg2 && arg3) {
              cmd = { type: cli.CommandType.appTransferCreate };
              (<cli.IAppTransferCreateCommand>cmd).appName = arg2;
              (<cli.IAppTransferCreateCommand>cmd).email = arg3;
              if (typeof argv["totp"] === "string") {
                (<cli.IAppTransferCreateCommand>cmd).totp = argv["totp"];
              }
              if (argv["acknowledge-custom-hostnames"] === true) {
                (<cli.IAppTransferCreateCommand>cmd).acknowledgeCustomHostnames = true;
              }
            }
            break;

          case "list":
          case "ls":
            cmd = { type: cli.CommandType.appTransferList };
            (<cli.IAppTransferListCommand>cmd).format = argv["format"] as any;
            break;

          case "accept":
            if (arg2) {
              cmd = { type: cli.CommandType.appTransferAccept };
              (<cli.IAppTransferAcceptCommand>cmd).transferId = arg2;
            }
            break;

          case "cancel":
          case "rm":
            if (arg2) {
              cmd = { type: cli.CommandType.appTransferCancel };
              (<cli.IAppTransferCancelCommand>cmd).transferId = arg2;
            }
            break;
        }
        break;

      case "collaborator":
        switch (arg1) {
          case "add":
            if (arg2 && arg3) {
              cmd = { type: cli.CommandType.collaboratorAdd };

              (<cli.ICollaboratorAddCommand>cmd).appName = arg2;
              (<cli.ICollaboratorAddCommand>cmd).email = arg3;
            }
            break;

          case "list":
          case "ls":
            if (arg2) {
              cmd = { type: cli.CommandType.collaboratorList };

              (<cli.ICollaboratorListCommand>cmd).appName = arg2;
              (<cli.ICollaboratorListCommand>cmd).format = argv["format"] as any;
            }
            break;

          case "remove":
          case "rm":
            if (arg2 && arg3) {
              cmd = { type: cli.CommandType.collaboratorRemove };

              (<cli.ICollaboratorRemoveCommand>cmd).appName = arg2;
              (<cli.ICollaboratorRemoveCommand>cmd).email = arg3;
            }
            break;
        }
        break;

      case "debug":
        cmd = <cli.IDebugCommand>{
          type: cli.CommandType.debug,
          platform: arg1,
        };

        break;

      case "deployment":
        switch (arg1) {
          case "add":
            if (arg2 && arg3) {
              cmd = { type: cli.CommandType.deploymentAdd };

              const deploymentAddCommand = <cli.IDeploymentAddCommand>cmd;

              deploymentAddCommand.appName = arg2;
              deploymentAddCommand.deploymentName = arg3;
              if (argv["key"]) {
                deploymentAddCommand.key = argv["key"] as any;
              }
            }
            break;

          case "clear":
            if (arg2 && arg3) {
              cmd = { type: cli.CommandType.deploymentHistoryClear };

              const deploymentHistoryClearCommand = <cli.IDeploymentHistoryClearCommand>cmd;

              deploymentHistoryClearCommand.appName = arg2;
              deploymentHistoryClearCommand.deploymentName = arg3;
            }
            break;

          case "delete-release":
            if (arg2 && arg3 && isDefined(arg4)) {
              cmd = { type: cli.CommandType.deploymentReleaseDelete };

              const deploymentReleaseDeleteCommand = <cli.IDeploymentReleaseDeleteCommand>cmd;

              deploymentReleaseDeleteCommand.appName = arg2;
              deploymentReleaseDeleteCommand.deploymentName = arg3;
              deploymentReleaseDeleteCommand.label = arg4;
            }
            break;

          case "list":
          case "ls":
            if (arg2) {
              cmd = { type: cli.CommandType.deploymentList };

              const deploymentListCommand = <cli.IDeploymentListCommand>cmd;

              deploymentListCommand.appName = arg2;
              deploymentListCommand.format = argv["format"] as any;
              deploymentListCommand.displayKeys = argv["displayKeys"] as any;
            }
            break;

          case "remove":
          case "rm":
            if (arg2 && arg3) {
              cmd = { type: cli.CommandType.deploymentRemove };

              const deploymentRemoveCommand = <cli.IDeploymentRemoveCommand>cmd;

              deploymentRemoveCommand.appName = arg2;
              deploymentRemoveCommand.deploymentName = arg3;
            }
            break;

          case "rename":
            if (arg2 && arg3 && arg4) {
              cmd = { type: cli.CommandType.deploymentRename };

              const deploymentRenameCommand = <cli.IDeploymentRenameCommand>cmd;

              deploymentRenameCommand.appName = arg2;
              deploymentRenameCommand.currentDeploymentName = arg3;
              deploymentRenameCommand.newDeploymentName = arg4;
            }
            break;

          case "history":
          case "h":
            if (arg2 && arg3) {
              cmd = { type: cli.CommandType.deploymentHistory };

              const deploymentHistoryCommand = <cli.IDeploymentHistoryCommand>cmd;

              deploymentHistoryCommand.appName = arg2;
              deploymentHistoryCommand.deploymentName = arg3;
              deploymentHistoryCommand.format = argv["format"] as any;
            }
            break;

          case "metrics":
          case "m":
            if (arg2 && arg3) {
              cmd = { type: cli.CommandType.deploymentMetrics };

              const deploymentMetricsCommand = <cli.IDeploymentMetricsCommand>cmd;

              deploymentMetricsCommand.appName = arg2;
              deploymentMetricsCommand.deploymentName = arg3;
              deploymentMetricsCommand.format = argv["format"] as any;
              if (argv["from"]) {
                deploymentMetricsCommand.from = argv["from"] as any;
              }
              if (argv["to"]) {
                deploymentMetricsCommand.to = argv["to"] as any;
              }
            }
            break;
        }
        break;

      case "login":
        cmd = { type: cli.CommandType.login };

        const loginCommand = <cli.ILoginCommand>cmd;

        loginCommand.serverUrl = getServerUrl(argv["serverUrl"] as any);
        loginCommand.accessKey = argv["accessKey"] as any;
        loginCommand.device = argv["device"] as any;
        loginCommand.password = argv["password"] as any;
        break;

      case "logout":
        cmd = { type: cli.CommandType.logout };
        break;

      case "patch":
        if (arg1 && arg2) {
          cmd = { type: cli.CommandType.patch };

          const patchCommand = <cli.IPatchCommand>cmd;

          patchCommand.appName = arg1;
          patchCommand.deploymentName = arg2;
          patchCommand.label = argv["label"] as any;
          // Description must be set to null to indicate that it is not being patched.
          patchCommand.description = argv["description"] ? backslash(argv["description"]) : null;
          patchCommand.disabled = argv["disabled"] as any;
          patchCommand.mandatory = argv["mandatory"] as any;
          patchCommand.rollout = getRolloutValue(argv["rollout"] as any);
          patchCommand.appStoreVersion = argv["targetBinaryVersion"] as any;
        }
        break;

      case "promote":
        if (arg1 && arg2 && arg3) {
          cmd = { type: cli.CommandType.promote };

          const deploymentPromoteCommand = <cli.IPromoteCommand>cmd;

          deploymentPromoteCommand.appName = arg1;
          deploymentPromoteCommand.sourceDeploymentName = arg2;
          deploymentPromoteCommand.destDeploymentName = arg3;
          deploymentPromoteCommand.description = argv["description"] ? backslash(argv["description"]) : "";
          deploymentPromoteCommand.label = argv["label"] as any;
          deploymentPromoteCommand.disabled = argv["disabled"] as any;
          deploymentPromoteCommand.mandatory = argv["mandatory"] as any;
          deploymentPromoteCommand.noDuplicateReleaseError = argv["noDuplicateReleaseError"] as any;
          deploymentPromoteCommand.rollout = getRolloutValue(argv["rollout"] as any);
          deploymentPromoteCommand.appStoreVersion = argv["targetBinaryVersion"] as any;
        }
        break;

      case "register":
        cmd = { type: cli.CommandType.register };

        const registerCommand = <cli.IRegisterCommand>cmd;

        registerCommand.serverUrl = getServerUrl(argv["serverUrl"] as any);
        break;

      case "release":
        if (arg1 && arg2 && arg3) {
          cmd = { type: cli.CommandType.release };

          const releaseCommand = <cli.IReleaseCommand>cmd;

          releaseCommand.appName = arg1;
          releaseCommand.package = arg2;
          releaseCommand.appStoreVersion = arg3;
          releaseCommand.deploymentName = argv["deploymentName"] as any;
          releaseCommand.description = argv["description"] ? backslash(argv["description"]) : "";
          releaseCommand.disabled = argv["disabled"] as any;
          releaseCommand.mandatory = argv["mandatory"] as any;
          releaseCommand.noDuplicateReleaseError = argv["noDuplicateReleaseError"] as any;
          releaseCommand.privateKeyPath = normalizePrivateKeyPaths(argv["privateKeyPath"] as any);
          releaseCommand.allowPostQuantumOnly = argv["allowPostQuantumOnly"] as any;
          releaseCommand.rollout = getRolloutValue(argv["rollout"] as any);
          releaseCommand.json = argv["json"] as any;
        }
        break;

      case "release-react":
        if (arg1 && arg2) {
          cmd = { type: cli.CommandType.releaseReact };

          const releaseReactCommand = <cli.IReleaseReactCommand>cmd;

          releaseReactCommand.appName = arg1;
          releaseReactCommand.platform = arg2;

          releaseReactCommand.appStoreVersion = argv["targetBinaryVersion"] as any;
          releaseReactCommand.bundleName = argv["bundleName"] as any;
          releaseReactCommand.deploymentName = argv["deploymentName"] as any;
          releaseReactCommand.disabled = argv["disabled"] as any;
          releaseReactCommand.description = argv["description"] ? backslash(argv["description"]) : "";
          releaseReactCommand.development = argv["development"] as any;
          releaseReactCommand.entryFile = argv["entryFile"] as any;
          releaseReactCommand.gradleFile = argv["gradleFile"] as any;
          releaseReactCommand.mandatory = argv["mandatory"] as any;
          releaseReactCommand.noDuplicateReleaseError = argv["noDuplicateReleaseError"] as any;
          releaseReactCommand.plistFile = argv["plistFile"] as any;
          releaseReactCommand.plistFilePrefix = argv["plistFilePrefix"] as any;
          releaseReactCommand.rollout = getRolloutValue(argv["rollout"] as any);
          releaseReactCommand.sourcemapOutput = argv["sourcemapOutput"] as any;
          releaseReactCommand.outputDir = argv["outputDir"] as any;
          releaseReactCommand.useHermes = argv["useHermes"] as any;
          releaseReactCommand.extraHermesFlags = argv["extraHermesFlags"] as any;
          releaseReactCommand.podFile = argv["podFile"] as any;
          releaseReactCommand.privateKeyPath = normalizePrivateKeyPaths(argv["privateKeyPath"] as any);
          releaseReactCommand.allowPostQuantumOnly = argv["allowPostQuantumOnly"] as any;
          releaseReactCommand.xcodeProjectFile = argv["xcodeProjectFile"] as any;
          releaseReactCommand.xcodeTargetName = argv["xcodeTargetName"] as any;
          releaseReactCommand.buildConfigurationName = argv["buildConfigurationName"] as any;
          releaseReactCommand.json = argv["json"] as any;
        }
        break;

      case "rollback":
        if (arg1 && arg2) {
          cmd = { type: cli.CommandType.rollback };

          const rollbackCommand = <cli.IRollbackCommand>cmd;

          rollbackCommand.appName = arg1;
          rollbackCommand.deploymentName = arg2;
          rollbackCommand.targetRelease = argv["targetRelease"] as any;
        }
        break;

      case "session":
        switch (arg1) {
          case "list":
          case "ls":
            cmd = { type: cli.CommandType.sessionList };

            (<cli.ISessionListCommand>cmd).format = argv["format"] as any;
            break;

          case "remove":
          case "rm":
            if (arg2) {
              cmd = { type: cli.CommandType.sessionRemove };

              (<cli.ISessionRemoveCommand>cmd).machineName = arg2;
            }
            break;
        }
        break;

      case "whoami":
        cmd = { type: cli.CommandType.whoami };
        break;

      default:
        reportParseFailure(`Unknown command: ${arg0}`, true);
        break;
    }

    if (cmd) {
      const nonInteractiveOption: boolean = argv["non-interactive"] as any;
      if (isDefined(nonInteractiveOption)) {
        cmd.nonInteractive = nonInteractiveOption;
      }

      const forceOption: boolean = argv["force"] as any;
      if (isDefined(forceOption)) {
        cmd.force = forceOption;
      }

      const ciMetadataOption: boolean = argv["ci-metadata"] as any;
      if (isDefined(ciMetadataOption)) {
        cmd.ciMetadata = ciMetadataOption;
      }
    }

    parseFailed = wasHelpShown || cmd === undefined;
    return cmd;
  }

  parseFailed = wasHelpShown && process.argv.slice(2).length > 0;
  return cmd;
}

function isValidRollout(args: any): boolean {
  const rollout: string = args["rollout"];
  if (rollout && !ROLLOUT_PERCENTAGE_REGEX.test(rollout)) {
    return false;
  }

  return true;
}

function checkValidReleaseOptions(args: any): boolean {
  normalizePrivateKeyPaths(args["privateKeyPath"]);
  return isValidRollout(args) && !!args["deploymentName"];
}

function getRolloutValue(input: string): number {
  return input ? parseInt(input.replace("%", "")) : null;
}

function getServerUrl(url: string): string {
  if (!url) return null;

  // Trim whitespace and a trailing slash (/) character.
  url = url.trim();
  if (url[url.length - 1] === "/") {
    url = url.substring(0, url.length - 1);
  }

  url = url.replace(/^(https?):\\/, "$1://"); // Replace 'http(s):\' with 'http(s)://' for Windows Git Bash

  return url;
}

function isDefined(object: any): boolean {
  return object !== undefined && object !== null;
}

function parseDurationMilliseconds(durationString: string): number {
  return Math.floor(parseDuration.default(durationString));
}
