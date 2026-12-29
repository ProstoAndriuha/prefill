# GitHub App setup for Prefill Code

Create a GitHub App in your account or organization. Set its callback URL to
`<CODE_PUBLIC_ORIGIN>/api/github/callback`, where `CODE_PUBLIC_ORIGIN` is the
Code service's externally reachable base URL, including its mount path (for
example `https://prefill.here/code`). Set the setup URL to
`<CODE_PUBLIC_ORIGIN>/` so users return to Code after installing the app.
Leave automatic user authorization during installation disabled. The Code connection flow uses GitHub App user authorization.

Grant repository permissions **Contents: Read and write**, **Pull requests:
Read and write**, **Checks: Read-only**, and **Metadata: Read-only**.
Existing installations must approve the Checks permission before PR status refreshes can read check runs. Install the app on the
repositories users should access. GitHub organization approval may be required.
Users must connect their own GitHub account in Code. Read access allows a
cloud clone. Publishing a PR requires write access to the repository.

Generate an app private key and client secret. Configure the Code service with
these environment settings:

- `GITHUB_APP_ID` — numeric GitHub App ID
- `GITHUB_APP_SLUG` — app URL slug
- `GITHUB_APP_CLIENT_ID` — GitHub App OAuth client ID
- `GITHUB_APP_CLIENT_SECRET` — OAuth client secret
- `GITHUB_APP_PRIVATE_KEY` — PEM private key, with literal newlines or escaped
  `\n` sequences
- `PUBLIC_ORIGIN` — Code's public base URL, including its mount path

Use the deployment's secret manager for the secret and private key. Keep
`VAULT_MASTER_KEY` stable across Code instances and restarts, since user
authorization tokens are encrypted with that key. Code applies its database
migration at startup. Missing or invalid app configuration disables the
connection UI. No webhook is required for repository discovery. GitHub
permissions are checked again when a workspace starts and when a PR is opened.

Code requests a short-lived installation token restricted to the selected
repository for cloud clone and push. The token is supplied to Git through an
HTTP header and the remote URL remains credential-free. PR publication obtains
a fresh token. Existing personal-token connections remain available when the
GitHub App is not connected. The service-wide `GITHUB_TOKEN` fallback has been removed so a workspace cannot inherit shared credentials.

To verify, connect from Code, install the app on a test repository, refresh the
picker, select the repository, start a cloud workspace, and publish a PR.
Disconnecting removes the stored user authorization from Code. To remove the
app's GitHub permissions, uninstall it in GitHub settings.
