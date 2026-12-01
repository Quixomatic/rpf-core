# Changelog

All notable changes to @quixomatic/rpf-core. The public rpf packages are released in lockstep:
every release round gives all of them the same version.

## 1.0.1 (unreleased)

- React Portal sign-in: `checkOAuthClient()` asks the instance anonymously (a GET of `oauth_auth.do`) whether it has
  the oauth-code client and its redirect, so an instance without React Portal's client (`react-portal-forge-mcp`) is
  named before the browser opens: "This instance doesn't have React Portal's sign-in client…; use a custom OAuth client
  or basic auth". `loginWithCode()` runs it first (`check: false` skips it) and throws `oauth_client_missing` /
  `oauth_bad_redirect`; `assertOAuthClient()` and `oauthClientMessage()` are exported. New `FORGE_OAUTH_REDIRECT_URI`,
  `FORGE_OAUTH_CLIENT_LABEL` and `usesBuiltInClient()`; `describeAuth()` shows the built-in client as
  "oauth-code (React Portal sign-in)". A busy port 8765 names the likely cause (another sign-in waiting).
- `profileNameFor()` (a profile name from an instance's host) and `looksLikeInstance()`.
- `rpforgeIdentity()` and `RPFORGE_IDENTITY=dev`: the dev identity's rpf home defaults to `~/.rpforge-dev` instead of
  `~/.rpforge` (`RPFORGE_HOME` still wins), and `silenceReason()` keeps the npm update notice off for it.
  `rpforgeHome()` takes an optional environment and user folder (tests).

## 1.0.0 (2026-11-30)

- First release as its own repository, split out of the React Portal tooling with its history. Earlier changes are in
  the history of this repository and in [rpf's changelog](https://github.com/Quixomatic/rpf-cli/blob/main/CHANGELOG.md).
