# Mac development toolchain

## Node.js and npm

This checkout pins an exact Node LTS release in [.nvmrc](../../.nvmrc). Use the upstream nvm release under the Mac user's home directory and the npm version bundled with Node. The Mac setup was verified on 2026-12-21 with nvm 0.42.0, Node 26.15.1 and npm 11.21.3 on Apple Silicon. [nvm installation and usage](https://github.com/nvm-sh/nvm#installing-and-updating) · [Node release lifecycle](https://nodejs.org/en/about/previous-releases)

In a fresh login or interactive zsh shell, run these from the checkout root. The first command installs the pinned release if needed.

```zsh
nvm install
nvm use
node --version
npm --version
```

On a new Mac, clone the chosen upstream release once and load nvm. Put the export and source lines in login shell initialization and load nvm in interactive non-login shells as needed. Non-interactive jobs that skip shell initialization should source nvm explicitly and run from the checkout root.

```zsh
git clone --branch v0.42.0 --depth 1 https://github.com/nvm-sh/nvm.git "$HOME/.nvm"
export NVM_DIR="$HOME/.nvm"
source "$NVM_DIR/nvm.sh"
nvm install
nvm alias default "$(node --version)"
```

For maintenance, review Node security releases promptly and check LTS updates during monthly maintenance. Use `nvm ls-remote --lts` to select an exact version, update `.nvmrc` on a branch, run `nvm install` and exercise project checks with that runtime. Update the Mac default with `nvm alias default "$(node --version)"` after the change is accepted. Keep the prior runtime available for rollback. CI should read the same pin. To update nvm itself, fetch and check out the chosen upstream release tag in `$NVM_DIR`, then open a fresh shell and verify `nvm --version`.

## Passwords, secrets and SSH keys

The Mac has the 1Password desktop app and CLI. `op --version` reported 2.44.0 during setup. Use 1Password to manage passwords, service credentials and SSH keys. Use the desktop SSH agent for authorized SSH operations and pass secrets to the process that needs them through `op run` with secret references. Store only references in configuration. The harness fixture needs no vault access. Desktop integration and SSH-agent authorization are user settings and were not tested during tool installation. [1Password secret references](https://developer.1password.com/docs/cli/secret-references/) · [1Password SSH agent](https://developer.1password.com/docs/ssh/agent/)
