# Changelog

All notable changes to @quixomatic/rpf-core. The public rpf packages are released in lockstep:
every release round gives all of them the same version.

## Unreleased

- `rpforgeIdentity()` and `RPFORGE_IDENTITY=dev`: the dev identity's rpf home defaults to `~/.rpforge-dev` instead of
  `~/.rpforge` (`RPFORGE_HOME` still wins), and `silenceReason()` keeps the npm update notice off for it.
  `rpforgeHome()` takes an optional environment and user folder (tests).

## 1.0.0 (unreleased)

- First release as its own repository, split out of the React Portal tooling with its history. Earlier changes are in
  the history of this repository and in [rpf's changelog](https://github.com/Quixomatic/rpf-cli/blob/main/CHANGELOG.md).
