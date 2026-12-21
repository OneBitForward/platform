# GitHub on the Forward Loop Mac

Use Homebrew Git and GitHub CLI, the existing HTTPS remote and the existing factory-obf account for supervised branch and PR work. The platform Brewfile declares the two tools. [Homebrew Bundle documentation](https://docs.brew.sh/Brew-Bundle-and-Brewfile)

## Select the Homebrew executables

On this Mac Homebrew lives at /opt/homebrew. Both packages are installed. The agent shell initially resolved git to /usr/bin/git. From the platform checkout, run the following in a terminal.

```zsh
eval "$(/opt/homebrew/bin/brew shellenv)"
command -v git gh
brew bundle check --no-upgrade || brew bundle install --no-upgrade
git --version
gh --version
```

Both paths should begin with /opt/homebrew/bin. For login shells, put the shellenv line once in ~/.zprofile. For a service or agent launcher, set its PATH explicitly with /opt/homebrew/bin first and restart it. For a single job, invoke /opt/homebrew/bin/git and /opt/homebrew/bin/gh directly.

## Verify the account and repository

Run these checks in the execution environment that will publish branches. The Mac terminal and a sandboxed agent can have different network and credential access.

```zsh
gh auth status --hostname github.com
gh api user --jq .login
gh repo view OneBitForward/platform --json viewerPermission
git config --get user.name
git config --get user.email
git remote get-url origin
git ls-remote origin HEAD
```

Expect factory-obf, write access or higher, the intended commit author and the platform HTTPS URL. Commit attribution and GitHub login are configured independently. A hostname lookup failure means that environment cannot reach GitHub. Resolve connectivity first. If GitHub is reachable and the session requires authentication, complete browser sign-in as factory-obf and configure Git to use gh for this host. Use the macOS credential store. [GitHub CLI login](https://cli.github.com/manual/gh_auth_login) · [Git credential setup](https://cli.github.com/manual/gh_auth_setup-git)

```zsh
gh auth login --hostname github.com --git-protocol https --web
gh auth setup-git --hostname github.com
```

If authentication already works, only the helper setup is needed when Git cannot authenticate. Repeat the checks above. Keep tokens out of repositories, shell profiles and chat.

## Publish the pending plan

From platform, confirm the branch and clean working tree. Push the named branch. Look up an existing PR before creating one.

```zsh
git status --short --branch
git push --set-upstream origin docs/product-operations
gh pr list --base main --head docs/product-operations
```

If the list is empty, create the PR.

```zsh
gh pr create --base main --head docs/product-operations \
  --title 'Plan Forward Loop and the Reminders pilot' \
  --body 'Defines product ownership, pilot priorities, dependencies, the review dashboard and the Mac development setup.'
```

## Operating permissions

Use a feature branch per task and a worktree per simultaneous change. Give factory-obf write access only to participating repositories. Configure main to require a pull request, and add required CI checks once their jobs exist. Keep merge and production release authority with the director during the pilot.

When the unattended Mac worker comes online, give it a dedicated GitHub App installation limited to pilot repos with contents and pull requests write access. Keep its credentials in the trusted runner outside product worktrees. For GitHub Actions, start with job-scoped read access and grant additional permissions only to jobs that need them. [GitHub App authentication](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/authenticating-as-a-github-app-installation) · [Actions job tokens](https://docs.github.com/en/actions/concepts/security/github_token)
