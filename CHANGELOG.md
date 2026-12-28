# Changelog

## [0.18.1](https://github.com/Monoradioactivo/aether-cli/compare/v0.18.0...v0.18.1) (2026-12-28)


### Bug Fixes

* **release:** ignore the owner in an app name when guessing its platform ([#253](https://github.com/Monoradioactivo/aether-cli/issues/253)) ([cc9201e](https://github.com/Monoradioactivo/aether-cli/commit/cc9201e3e740f86b5d5fbc6e417208ce8008c026))

## [0.18.0](https://github.com/Monoradioactivo/aether-cli/compare/v0.17.3...v0.18.0) (2026-12-26)


### Features

* **cli:** send the custom hostname acknowledgement from app-transfer create ([#251](https://github.com/Monoradioactivo/aether-cli/issues/251)) ([d1f155b](https://github.com/Monoradioactivo/aether-cli/commit/d1f155b148a0035b0605c17f28d74d82a5f2fba2))

## [0.17.3](https://github.com/Monoradioactivo/aether-cli/compare/v0.17.2...v0.17.3) (2026-12-21)


### Bug Fixes

* **cli:** detect Hermes in iOS apps on Swift Package Manager ([#249](https://github.com/Monoradioactivo/aether-cli/issues/249)) ([d8f037b](https://github.com/Monoradioactivo/aether-cli/commit/d8f037b84b219d1be54117f60f394bbd81ff22e3))

## [0.17.2](https://github.com/Monoradioactivo/aether-cli/compare/v0.17.1...v0.17.2) (2026-12-12)


### Bug Fixes

* **sign:** refuse duplicate signing key paths ([#244](https://github.com/Monoradioactivo/aether-cli/issues/244)) ([ee8adcd](https://github.com/Monoradioactivo/aether-cli/commit/ee8adcdab8775aed9349fe1f88daf876fdc2fd67))

## [0.17.1](https://github.com/Monoradioactivo/aether-cli/compare/v0.17.0...v0.17.1) (2026-12-09)


### Bug Fixes

* **cli:** report an expired access key as expired ([#242](https://github.com/Monoradioactivo/aether-cli/issues/242)) ([39ec3a0](https://github.com/Monoradioactivo/aether-cli/commit/39ec3a0842a04ee616a27a0fcdd2dc90b8255c6d))

## [0.17.0](https://github.com/Monoradioactivo/aether-cli/compare/v0.16.2...v0.17.0) (2026-12-09)


### Features

* **cli:** accept multiple signing keys and write nested ML-DSA tokens ([#240](https://github.com/Monoradioactivo/aether-cli/issues/240)) ([52ed9aa](https://github.com/Monoradioactivo/aether-cli/commit/52ed9aaaff08f2a32f5a3da0f1a3b28952455fb7))

## [Unreleased]

### Features

* **cli:** accept multiple `--privateKeyPath` values and write nested ML-DSA-65 release signatures (`claimVersion` 1.1.0) alongside the existing RSA 1.0.0 path

### Migration

Customers who sign with one RSA key see no change. The CLI still writes 1.0.0 tokens.

To add a post-quantum key, in this order:

1. Generate an ML-DSA-65 key pair.
2. Sign every release with both keys (`-k rsa.pem -k mldsa.pem`). Installed binaries on `@aetherpush/react-native-code-push` keep working because their published verifiers read the outer RS256 token. No shipped SDK verifies the nested ML-DSA signature until SDK-B.
3. Before submitting the first binary that holds the ML-DSA public key, publish two dual-signed releases with changed content to every target binary range that binary matches. The second gives the first a rollback target. Re-releasing the same content with only a new signature is refused as a duplicate.
4. Ship binaries with SDK-B or later and the ML-DSA public key in `AetherAdditionalPublicKeys`, keeping the RSA key in the legacy entry. SDK-A can read the array but cannot verify ML-DSA, so a binary built with it and that key rejects every update.

RSA signing continues for as long as any binary that holds an RSA key is installed. Use `--allowPostQuantumOnly` only for deliberate ML-DSA-only releases; published verifiers reject those today. Signing with an ML-DSA-65 key needs Node.js 24.6.0 or later; RSA-only signing still works on Node 22.

## [0.16.2](https://github.com/Monoradioactivo/aether-cli/compare/v0.16.1...v0.16.2) (2026-12-08)


### Bug Fixes

* **deps:** update dependency @aetherpush/mcp to v0.7.3 ([#227](https://github.com/Monoradioactivo/aether-cli/issues/227)) ([a00918d](https://github.com/Monoradioactivo/aether-cli/commit/a00918dcbd8745db8a15038e29c4b346523b7ad2))

## [0.16.1](https://github.com/Monoradioactivo/aether-cli/compare/v0.16.0...v0.16.1) (2026-12-03)


### Bug Fixes

* **deps:** move xcode to 4.0.0 so installs no longer pull uuid 7 ([#235](https://github.com/Monoradioactivo/aether-cli/issues/235)) ([7fb83fc](https://github.com/Monoradioactivo/aether-cli/commit/7fb83fc0cc8081b0614ef202fdc6a659558f9d82))

## [0.16.0](https://github.com/Monoradioactivo/aether-cli/compare/v0.15.0...v0.16.0) (2026-12-02)


### Features

* **mcp:** pin @aetherpush/mcp 0.7.0 with write tools ([#228](https://github.com/Monoradioactivo/aether-cli/issues/228)) ([dab7943](https://github.com/Monoradioactivo/aether-cli/commit/dab7943359bd2b2b6011e56f98a930061d6648f7))

## [0.15.0](https://github.com/Monoradioactivo/aether-cli/compare/v0.14.2...v0.15.0) (2026-12-01)


### Features

* **cli:** delete a single release and name the rollback target ([#226](https://github.com/Monoradioactivo/aether-cli/issues/226)) ([0d1ab90](https://github.com/Monoradioactivo/aether-cli/commit/0d1ab9079d6ff4f67db2643b30e7d8f1a82d4079))


### Bug Fixes

* **cli:** fail on a closed prompt and keep numeric names as typed ([#224](https://github.com/Monoradioactivo/aether-cli/issues/224)) ([af7e8b8](https://github.com/Monoradioactivo/aether-cli/commit/af7e8b8761aab1dedd1519e22ac1de6ac7977727))

## [0.14.2](https://github.com/Monoradioactivo/aether-cli/compare/v0.14.1...v0.14.2) (2026-11-29)


### Bug Fixes

* **deps:** pin @aetherpush/mcp 0.3.0 for initialize handshake ([#222](https://github.com/Monoradioactivo/aether-cli/issues/222)) ([1dff9a1](https://github.com/Monoradioactivo/aether-cli/commit/1dff9a1c92a360d0e13661534e29d381c7a347f7))

## [0.14.1](https://github.com/Monoradioactivo/aether-cli/compare/v0.14.0...v0.14.1) (2026-11-26)


### Bug Fixes

* **deps:** update dependency @aetherpush/mcp to v0.2.1 ([#211](https://github.com/Monoradioactivo/aether-cli/issues/211)) ([b6849b3](https://github.com/Monoradioactivo/aether-cli/commit/b6849b3da952d3c0571074cc6a83de45202eaf6d))

## [0.14.0](https://github.com/Monoradioactivo/aether-cli/compare/v0.13.1...v0.14.0) (2026-11-25)


### Features

* **cli:** run aether mcp from the @aetherpush/mcp package ([#208](https://github.com/Monoradioactivo/aether-cli/issues/208)) ([980fbf5](https://github.com/Monoradioactivo/aether-cli/commit/980fbf5206b29a948413cabe37c281fea2cb528d))

## [0.13.1](https://github.com/Monoradioactivo/aether-cli/compare/v0.13.0...v0.13.1) (2026-11-24)


### Bug Fixes

* **cli:** pin an exact version in the mcp setup ([#206](https://github.com/Monoradioactivo/aether-cli/issues/206)) ([9ebe6b4](https://github.com/Monoradioactivo/aether-cli/commit/9ebe6b49338d17519656b75652772f646833ab44))

## [0.13.0](https://github.com/Monoradioactivo/aether-cli/compare/v0.12.0...v0.13.0) (2026-11-24)


### Features

* **cli:** add read-only aether mcp stdio server ([#204](https://github.com/Monoradioactivo/aether-cli/issues/204)) ([75c8314](https://github.com/Monoradioactivo/aether-cli/commit/75c8314c75e7cf2ce8d44b310e9512f02054f77f))

## [0.12.0](https://github.com/Monoradioactivo/aether-cli/compare/v0.11.0...v0.12.0) (2026-11-24)


### Features

* **cli:** send a TOTP step-up on app-transfer create ([#202](https://github.com/Monoradioactivo/aether-cli/issues/202)) ([1ec58d2](https://github.com/Monoradioactivo/aether-cli/commit/1ec58d28061261eee851927104af2c7eb17e0098))

## [0.11.0](https://github.com/Monoradioactivo/aether-cli/compare/v0.10.1...v0.11.0) (2026-11-21)


### Features

* **cli:** warn when release-react's platform disagrees with the app name ([#197](https://github.com/Monoradioactivo/aether-cli/issues/197)) ([5558327](https://github.com/Monoradioactivo/aether-cli/commit/5558327122a0891775eb81bd960803908a603d76))

## [0.10.1](https://github.com/Monoradioactivo/aether-cli/compare/v0.10.0...v0.10.1) (2026-11-21)


### Bug Fixes

* **cli:** release each platform to its own app in the release-react help examples ([#195](https://github.com/Monoradioactivo/aether-cli/issues/195)) ([2d2e7e8](https://github.com/Monoradioactivo/aether-cli/commit/2d2e7e8bd3a255257b1a4bdf60f681adb5bf3292))

## [0.10.0](https://github.com/Monoradioactivo/aether-cli/compare/v0.9.5...v0.10.0) (2026-11-14)


### Features

* **cli:** detect Hermes on current React Native templates in release-react ([#193](https://github.com/Monoradioactivo/aether-cli/issues/193)) ([62bd748](https://github.com/Monoradioactivo/aether-cli/commit/62bd74813eb7298ff9b6a089ea19678695e2d46f))

## [0.9.5](https://github.com/Monoradioactivo/aether-cli/compare/v0.9.4...v0.9.5) (2026-10-06)


### Bug Fixes

* **cli:** exit 1 when flags are passed without a command ([#169](https://github.com/Monoradioactivo/aether-cli/issues/169)) ([15ffd93](https://github.com/Monoradioactivo/aether-cli/commit/15ffd93f8558de35b4a90ab31f0b7a887d1d7cb1))

## [0.9.4](https://github.com/Monoradioactivo/aether-cli/compare/v0.9.3...v0.9.4) (2026-10-03)


### Bug Fixes

* **cli:** tell the user when the top-level command is unknown ([#164](https://github.com/Monoradioactivo/aether-cli/issues/164)) ([69b8236](https://github.com/Monoradioactivo/aether-cli/commit/69b8236c5f22d96c7b01f0bb9fce7306ef0a7ad9))

## [0.9.3](https://github.com/Monoradioactivo/aether-cli/compare/v0.9.2...v0.9.3) (2026-09-18)


### Bug Fixes

* **cli:** remove no-op --displayAuthor and releasedBy JSON key ([#154](https://github.com/Monoradioactivo/aether-cli/issues/154)) ([af0d84e](https://github.com/Monoradioactivo/aether-cli/commit/af0d84ee47761f874289aa432a492735daedb7d5))

## [0.9.2](https://github.com/Monoradioactivo/aether-cli/compare/v0.9.1...v0.9.2) (2026-09-16)


### Bug Fixes

* **ci:** count Brief-Verified across Co-authored-by trailers ([#151](https://github.com/Monoradioactivo/aether-cli/issues/151)) ([5a13755](https://github.com/Monoradioactivo/aether-cli/commit/5a13755da9882fc38923b0fa7ff5b39676e53644))
* **cli:** print the yargs parse-failure message above usage ([#149](https://github.com/Monoradioactivo/aether-cli/issues/149)) ([c6d6914](https://github.com/Monoradioactivo/aether-cli/commit/c6d6914a64f54a878966c31b1e828d819cd24fb7))

## [0.9.1](https://github.com/Monoradioactivo/aether-cli/compare/v0.9.0...v0.9.1) (2026-09-11)


### Bug Fixes

* **cli:** accept access keys that start with a dash in login --accessKey ([#141](https://github.com/Monoradioactivo/aether-cli/issues/141)) ([847b97c](https://github.com/Monoradioactivo/aether-cli/commit/847b97c7363127f23519ece18ddf73a0e0315017))
* **cli:** fail on a release 409 that does not name a duplicate ([#139](https://github.com/Monoradioactivo/aether-cli/issues/139)) ([c2f0e19](https://github.com/Monoradioactivo/aether-cli/commit/c2f0e196a2df29e6709a20f8368c7c2f0ea995fc))

## [0.9.0](https://github.com/Monoradioactivo/aether-cli/compare/v0.8.0...v0.9.0) (2026-09-08)


### Features

* **cli:** add app-transfer create list accept cancel ([#133](https://github.com/Monoradioactivo/aether-cli/issues/133)) ([a547ecb](https://github.com/Monoradioactivo/aether-cli/commit/a547ecb7c8a9ecf1b39c618ebab4b200a40799e8))

## [0.8.0](https://github.com/Monoradioactivo/aether-cli/compare/v0.7.4...v0.8.0) (2026-09-04)


### Features

* **cli:** skip only true duplicates under --noDuplicateReleaseError ([#128](https://github.com/Monoradioactivo/aether-cli/issues/128)) ([7092faf](https://github.com/Monoradioactivo/aether-cli/commit/7092faf5547a8a46c3f4e1434fec29f0571d34a5))

## [0.7.4](https://github.com/Monoradioactivo/aether-cli/compare/v0.7.3...v0.7.4) (2026-08-31)


### Bug Fixes

* **cli:** print register error fields and retry wait ([#124](https://github.com/Monoradioactivo/aether-cli/issues/124)) ([0198823](https://github.com/Monoradioactivo/aether-cli/commit/0198823c90518efc058a975c695e3f93dc797767))

## [0.7.3](https://github.com/Monoradioactivo/aether-cli/compare/v0.7.2...v0.7.3) (2026-08-31)


### Bug Fixes

* **cli:** sign release-react bundles once ([#121](https://github.com/Monoradioactivo/aether-cli/issues/121)) ([ac53368](https://github.com/Monoradioactivo/aether-cli/commit/ac53368c45cd1156d93edc4f84d4cf7065d7a7f8))

## [0.7.2](https://github.com/Monoradioactivo/aether-cli/compare/v0.7.1...v0.7.2) (2026-08-31)


### Bug Fixes

* **cli:** print validation fields and retry wait on errors ([#119](https://github.com/Monoradioactivo/aether-cli/issues/119)) ([e9345c2](https://github.com/Monoradioactivo/aether-cli/commit/e9345c2625731d586da0a65d146fa46c916df6b8))

## [0.7.1](https://github.com/Monoradioactivo/aether-cli/compare/v0.7.0...v0.7.1) (2026-08-31)


### Bug Fixes

* **cli:** print required scopes on 403 errors ([#116](https://github.com/Monoradioactivo/aether-cli/issues/116)) ([a676234](https://github.com/Monoradioactivo/aether-cli/commit/a676234e7c0c02bd0f31ee3b513f4335cdc2938d))

## [0.7.0](https://github.com/Monoradioactivo/aether-cli/compare/v0.6.1...v0.7.0) (2026-08-30)


### Features

* **cli:** add a deployment metrics command ([#110](https://github.com/Monoradioactivo/aether-cli/issues/110)) ([d9414bf](https://github.com/Monoradioactivo/aether-cli/commit/d9414bf872796633173fea1e0b4c6c598d297343))


### Bug Fixes

* **cli:** keep signing chatter off --json stdout ([#113](https://github.com/Monoradioactivo/aether-cli/issues/113)) ([847bcb5](https://github.com/Monoradioactivo/aether-cli/commit/847bcb5a540301b2f46457882ba7846e083e6899))

## [0.6.1](https://github.com/Monoradioactivo/aether-cli/compare/v0.6.0...v0.6.1) (2026-08-30)


### Bug Fixes

* **cli:** drop the retired package diffing types ([#108](https://github.com/Monoradioactivo/aether-cli/issues/108)) ([719e3a2](https://github.com/Monoradioactivo/aether-cli/commit/719e3a27d617bbf6349bb86bbbd733ba304d4476))

## [0.6.0](https://github.com/Monoradioactivo/aether-cli/compare/v0.5.2...v0.6.0) (2026-08-27)


### Features

* **ci:** add bitrise CI support ([#102](https://github.com/Monoradioactivo/aether-cli/issues/102)) ([396ee67](https://github.com/Monoradioactivo/aether-cli/commit/396ee67e5f4dbe7a1bc36c9b05f2e0239df3f45c))

## [0.5.2](https://github.com/Monoradioactivo/aether-cli/compare/v0.5.1...v0.5.2) (2026-08-21)


### Bug Fixes

* **cli:** explain dashboard-only key commands in one line ([#100](https://github.com/Monoradioactivo/aether-cli/issues/100)) ([3bf3132](https://github.com/Monoradioactivo/aether-cli/commit/3bf313245b1b1417b274a5b32fa853a1590e29b5))

## [0.5.1](https://github.com/Monoradioactivo/aether-cli/compare/v0.5.0...v0.5.1) (2026-08-20)


### Bug Fixes

* **cli:** make the published bin executable ([9cc07c1](https://github.com/Monoradioactivo/aether-cli/commit/9cc07c164e1f4c6840b371382570e2889e7dc5ca))

## [0.5.0](https://github.com/Monoradioactivo/aether-cli/compare/v0.4.2...v0.5.0) (2026-08-17)


### Features

* **auth:** sign in through the browser ([#95](https://github.com/Monoradioactivo/aether-cli/issues/95)) ([d406762](https://github.com/Monoradioactivo/aether-cli/commit/d406762110c2c289a3d0fd8d4427064445ad2961))


### Bug Fixes

* **auth:** fall back to the production server when none was overridden ([#97](https://github.com/Monoradioactivo/aether-cli/issues/97)) ([acc851d](https://github.com/Monoradioactivo/aether-cli/commit/acc851d4c29dc5dcbc8e14979850bb5b085548d3))

## [0.4.2](https://github.com/Monoradioactivo/aether-cli/compare/v0.4.1...v0.4.2) (2026-08-16)


### Bug Fixes

* **auth:** explain the access-key login path for MFA accounts ([#93](https://github.com/Monoradioactivo/aether-cli/issues/93)) ([f7c2d5f](https://github.com/Monoradioactivo/aether-cli/commit/f7c2d5f3ac0ef5bb5392b7dcc0636c79facc0bcd))

## [0.4.1](https://github.com/Monoradioactivo/aether-cli/compare/v0.4.0...v0.4.1) (2026-07-26)


### Miscellaneous Chores

* release 0.4.1 ([2fa1abc](https://github.com/Monoradioactivo/aether-cli/commit/2fa1abc16a77828d7b26ddb145219ec579973afb))

## [0.4.0](https://github.com/Monoradioactivo/aether-cli/compare/v0.3.4...v0.4.0) (2026-07-20)


### Features

* **cli:** sign releases from the release command ([#78](https://github.com/Monoradioactivo/aether-cli/issues/78)) ([fd98087](https://github.com/Monoradioactivo/aether-cli/commit/fd98087098b435485f4be8f812524b8b6eb12a16))

## [0.3.4](https://github.com/Monoradioactivo/aether-cli/compare/v0.3.3...v0.3.4) (2026-07-20)


### Bug Fixes

* **cli:** default to the production server URL ([#75](https://github.com/Monoradioactivo/aether-cli/issues/75)) ([2ea3737](https://github.com/Monoradioactivo/aether-cli/commit/2ea37372cf93cd62bbfdaa10a3afdd4be32d1a8d))

## [0.3.3](https://github.com/Monoradioactivo/aether-cli/compare/v0.3.2...v0.3.3) (2026-07-19)


### Bug Fixes

* **cli:** resolve hermesc from the hermes-compiler package on RN 0.84+ ([#72](https://github.com/Monoradioactivo/aether-cli/issues/72)) ([691cf1c](https://github.com/Monoradioactivo/aether-cli/commit/691cf1ca81cc47ed2136a7b5f6830dc73d818d04))

## [0.3.2](https://github.com/Monoradioactivo/aether-cli/compare/v0.3.1...v0.3.2) (2026-06-17)


### Bug Fixes

* **cli:** make login idempotent in non-interactive mode ([6e0dae1](https://github.com/Monoradioactivo/aether-cli/commit/6e0dae13fd2b180c07e0640dcc5af77748485152))

## [0.3.1](https://github.com/Monoradioactivo/aether-cli/compare/v0.3.0...v0.3.1) (2026-06-15)


### Bug Fixes

* **cli:** route release-react progress output to stderr in --json mode ([72b825f](https://github.com/Monoradioactivo/aether-cli/commit/72b825fa746d224f4a66d1a9dba9c662764d314a))

## [0.3.0](https://github.com/Monoradioactivo/aether-cli/compare/v0.2.0...v0.3.0) (2026-05-29)


### Features

* **cli:** add --json output mode to release and release-react ([#43](https://github.com/Monoradioactivo/aether-cli/issues/43)) ([d327cec](https://github.com/Monoradioactivo/aether-cli/commit/d327cecdef5b2412d4c343937791ae7c24946d65))
* **cli:** add global --non-interactive flag for headless runs ([#40](https://github.com/Monoradioactivo/aether-cli/issues/40)) ([eed2d7b](https://github.com/Monoradioactivo/aether-cli/commit/eed2d7b566b624a90d0c49b41d345aac1c0a9e9b))
* **cli:** auto-enrich release descriptions with CI metadata ([#42](https://github.com/Monoradioactivo/aether-cli/issues/42)) ([41d4d19](https://github.com/Monoradioactivo/aether-cli/commit/41d4d191c44ce78edbaafb271d4deeb86149b2cb))
* **cli:** exit non-zero on invalid arguments ([#38](https://github.com/Monoradioactivo/aether-cli/issues/38)) ([8e21f66](https://github.com/Monoradioactivo/aether-cli/commit/8e21f66d71ff3379c8ef6d3b109b5f5033d05e4c))
* **cli:** require --force for destructive commands in non-interactive mode ([#41](https://github.com/Monoradioactivo/aether-cli/issues/41)) ([3da4bb0](https://github.com/Monoradioactivo/aether-cli/commit/3da4bb0e8672f47db7e7b05aa34752ba9e28e5ce))

## [0.2.0](https://github.com/Monoradioactivo/aether-cli/compare/v0.1.1...v0.2.0) (2026-05-27)


### Features

* **cli:** add api-key add/patch/list/remove commands ([#33](https://github.com/Monoradioactivo/aether-cli/issues/33)) ([853147f](https://github.com/Monoradioactivo/aether-cli/commit/853147f94175359c511091ba2c9fc9fd5dd57978))
