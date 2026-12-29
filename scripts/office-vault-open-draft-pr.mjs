/**
 * Open a Draft PR office-vault-v2-02 → main using git's existing GitHub credentials.
 * Never prints the token. Does not merge. Does not deploy.
 */
import { execFileSync } from 'node:child_process';

const OWNER = 'NodexPro';
const REPO = 'nodexpro';
const HEAD = 'office-vault-v2-02';
const BASE = 'main';

function gitCredential() {
  const raw = execFileSync('git', ['credential', 'fill'], {
    input: 'protocol=https\nhost=github.com\n\n',
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const map = Object.fromEntries(
    raw
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => {
        const i = line.indexOf('=');
        return [line.slice(0, i), line.slice(i + 1)];
      }),
  );
  const token = map.password;
  if (!token) throw new Error('git credential helper returned no password for github.com');
  return token;
}

const body = `## Summary
Draft only. Do **not** merge. Office Vault V2-02B server implementation (\`e32f50bb\`) plus V2-02C isolated-test follow-up.

- Permanent VAULT-01 release NO-GO (Architecture Enforcer + GitHub CI).
- Migrations **308–309** only. **304–306 forbidden**.
- Production file-grant and seal reuse stay blocked (D5).

## Deploy
This PR must **not** start production API/Web deploy. GitHub \`CI\` and \`Architecture Enforcer\` run on \`pull_request\`. Render/Vercel workflows in this repo are \`schedule\` / \`workflow_dispatch\` only.

## Test plan
- [ ] GitHub CI + Architecture Enforcer green on this draft
- [ ] Isolated SQL IT on localhost Postgres (not production)
- [ ] Isolated API IT once GoTrue+PostgREST exist
- [ ] Live Client Operations browser pixels
- [ ] D5 Storage probe on owner-provided Free project

Merge main — NO.
`;

const token = gitCredential();
const payload = {
  title: 'Draft: Office Vault V2-02 (do not merge)',
  head: HEAD,
  base: BASE,
  draft: true,
  body,
};

const res = await fetch(`https://api.github.com/repos/${OWNER}/${REPO}/pulls`, {
  method: 'POST',
  headers: {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'nodexpro-office-vault-v2-02c',
  },
  body: JSON.stringify(payload),
});
const text = await res.text();
let json;
try {
  json = JSON.parse(text);
} catch {
  json = { message: text.slice(0, 200) };
}

if (!res.ok) {
  console.log(
    JSON.stringify(
      {
        ok: false,
        status: res.status,
        message: json.message ?? json.error ?? 'GitHub API error',
        errors: json.errors ?? null,
      },
      null,
      2,
    ),
  );
  process.exit(1);
}

console.log(
  JSON.stringify(
    {
      ok: true,
      draft: json.draft === true,
      number: json.number,
      url: json.html_url,
      head: json.head?.ref,
      base: json.base?.ref,
      sha: json.head?.sha,
    },
    null,
    2,
  ),
);
