# Forking and Contributing

Direct write access to the main repository is not provided. Work in a fork and
submit a pull request for review.

## Create and update a fork

1. Use GitHub's **Fork** button to create your copy.
2. Clone your fork and enter the checkout:

   ```sh
   git clone https://github.com/<your-account>/Chrome-Tunnel.git
   cd Chrome-Tunnel
   ```

3. Optionally add the source repository as `upstream` so you can sync changes:

   ```sh
   git remote add upstream https://github.com/Amirmahmoud-Rashidi/Chrome-Tunnel.git
   git fetch upstream
   ```

4. Create a focused branch for each change, run the relevant tests, and push
   the branch to your fork.
5. Open a pull request from that branch to the source repository's default
   branch. Describe the motivation, implementation, security or privacy impact,
   and test results.

## Contribution expectations

- Keep changes focused and consistent with the existing code and test style.
- Add or update tests for behavior changes and bug fixes.
- Do not add telemetry or send user data to unrelated services.
- Never commit generated CA certificates or keys, local host configuration,
  credentials, or unredacted logs.
- Review `git diff` and `git status` before pushing.
- For suspected vulnerabilities, do not open a public pull request or issue;
  follow the private reporting steps in [SECURITY.md](../../SECURITY.md).

See [CONTRIBUTING.md](../../CONTRIBUTING.md) for the contribution workflow and
[Development](Development.md) for test commands.
