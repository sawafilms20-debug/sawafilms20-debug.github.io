import { GH_OWNER, GH_REPO, GH_BRANCH } from "@/app/admin/config";

/* A thin GitHub client for the publish step.

   Everything a publish writes goes out as ONE commit through the Git Data API.
   Writing file-by-file through the contents API means a half-published site
   whenever the third of eleven requests fails. */

const API = `https://api.github.com/repos/${GH_OWNER}/${GH_REPO}`;
export const RAW = `https://raw.githubusercontent.com/${GH_OWNER}/${GH_REPO}/${GH_BRANCH}`;

function headers(token: string) {
  return {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "Content-Type": "application/json",
  };
}

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const e = (await res.json().catch(() => ({}))) as { message?: string };
    throw new Error(e.message || `GitHub ${res.status}`);
  }
  return res.json() as Promise<T>;
}

export type TreeEntry = {
  path: string;
  mode: "100644";
  type: "blob";
  /** Text content, or a sha of null to delete the path. */
  content?: string;
  sha?: null;
};

export async function readRepoFile(path: string): Promise<string | null> {
  const r = await fetch(`${RAW}/${path}`, { cache: "no-store" });
  return r.ok ? r.text() : null;
}

/** Lists a directory. A missing directory is an empty list; ANY other failure
 *  throws. Returning [] on an expired token or a 5xx would tell the publish
 *  step that nothing is published, and it would then compute deletions — or
 *  skip its safety checks — against a picture of the repository that is simply
 *  wrong. */
export async function listDir(
  token: string,
  path: string
): Promise<{ name: string; type: string; path: string }[]> {
  const r = await fetch(`${API}/contents/${path}?ref=${GH_BRANCH}`, {
    headers: headers(token),
  });
  if (r.status === 404) return [];
  if (!r.ok) {
    const e = (await r.json().catch(() => ({}))) as { message?: string };
    throw new Error(`GitHub ${r.status} listing ${path}: ${e.message || r.statusText}`);
  }
  const items = await r.json();
  return Array.isArray(items) ? items : [];
}

/** The files one commit changed, so the search engines can be told exactly
 *  which pages moved. GitHub pages the list; a publish touches a few dozen. */
export async function commitFiles(
  token: string,
  sha: string
): Promise<{ filename: string; status: string }[]> {
  const out: { filename: string; status: string }[] = [];
  for (let page = 1; page <= 30; page++) {
    const r = await json<{ files?: { filename: string; status: string }[] }>(
      await fetch(`${API}/commits/${sha}?per_page=100&page=${page}`, { headers: headers(token) })
    );
    const files = r.files ?? [];
    out.push(...files.map((f) => ({ filename: f.filename, status: f.status })));
    if (files.length < 100) break;
  }
  return out;
}

/** Commits every entry at once and moves the branch. Returns the commit sha. */
export async function commitTree(
  token: string,
  entries: TreeEntry[],
  message: string
): Promise<string> {
  const ref = await json<{ object: { sha: string } }>(
    await fetch(`${API}/git/ref/heads/${GH_BRANCH}`, { headers: headers(token) })
  );
  const parent = ref.object.sha;
  const parentCommit = await json<{ tree: { sha: string } }>(
    await fetch(`${API}/git/commits/${parent}`, { headers: headers(token) })
  );
  const tree = await json<{ sha: string }>(
    await fetch(`${API}/git/trees`, {
      method: "POST",
      headers: headers(token),
      body: JSON.stringify({ base_tree: parentCommit.tree.sha, tree: entries }),
    })
  );
  const commit = await json<{ sha: string }>(
    await fetch(`${API}/git/commits`, {
      method: "POST",
      headers: headers(token),
      body: JSON.stringify({ message, tree: tree.sha, parents: [parent] }),
    })
  );
  await json(
    await fetch(`${API}/git/refs/heads/${GH_BRANCH}`, {
      method: "PATCH",
      headers: headers(token),
      body: JSON.stringify({ sha: commit.sha }),
    })
  );
  return commit.sha;
}
