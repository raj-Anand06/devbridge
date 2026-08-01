import {
  DashboardPageHeader,
  EmptyState,
  SafePanel,
  StatusBadge,
} from "@/components/dashboard/page-frame";
import { isAppError } from "@/lib/errors/app-error";
import { generateRequestId } from "@/server/http/request-context";
import {
  listGithubRepositories,
  listGithubRecentCommits,
  listGithubPullRequests,
  listGithubRepositoryBranches,
  type GithubRecentCommits,
  type GithubPullRequestList,
  type GithubRepositoryBranches,
  type GithubRepositoryList,
} from "@/server/providers/github/read-adapter";
import { requireDashboardTenantForRoute } from "../_lib/require-dashboard-tenant";

const SORT_OPTIONS = ["updated", "pushed", "created", "full_name"] as const;
const PULL_REQUEST_STATE_OPTIONS = ["open", "closed", "all"] as const;

export default async function GithubPage({
  params,
  searchParams,
}: Readonly<{
  params: Promise<{ slug: string }>;
  searchParams: Promise<{
    owner?: string | string[];
    repo?: string | string[];
    sort?: string | string[];
    pr_state?: string | string[];
  }>;
}>) {
  const { slug } = await params;
  const query = await searchParams;
  const tenant = await requireDashboardTenantForRoute(slug, generateRequestId());
  const owner = firstSearchParam(query.owner);
  const repo = firstSearchParam(query.repo);
  const sort = parseSort(firstSearchParam(query.sort));
  const pullRequestState = parsePullRequestState(firstSearchParam(query.pr_state));
  const repositories = await getRepositories(tenant.ctx, sort);
  const branches = owner && repo ? await getBranches(tenant.ctx, owner, repo) : null;
  const commits = owner && repo ? await getRecentCommits(tenant.ctx, owner, repo) : null;
  const pullRequests =
    owner && repo
      ? await getPullRequests(tenant.ctx, owner, repo, pullRequestState)
      : null;

  return (
    <div className="space-y-8">
      <DashboardPageHeader
        eyebrow="GitHub"
        title="Read-only repository browser"
        description="Browse safe repository and branch metadata through the workspace GitHub connection. This page cannot create repositories, change branches, or write to GitHub."
      />

      <SafePanel
        title="Repository connections"
        description="DevBridge fetches one bounded page of safe repository metadata. GitHub credentials, raw API responses, and repository file contents are never rendered."
      >
        {repositories.data ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge>github</StatusBadge>
                <StatusBadge>{repositories.data.repositories.length} shown</StatusBadge>
                {repositories.data.mayHaveMore ? <StatusBadge>bounded result</StatusBadge> : null}
              </div>
              <form method="get" action={`/w/${encodeURIComponent(slug)}/github`}>
                <label className="flex items-center gap-2 text-sm text-muted-foreground">
                  Sort
                  <select
                    name="sort"
                    defaultValue={sort}
                    className="rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground outline-none focus:border-ring"
                  >
                    {SORT_OPTIONS.map((option) => (
                      <option key={option} value={option}>
                        {option}
                      </option>
                    ))}
                  </select>
                  <button
                    type="submit"
                    className="rounded-full border border-border px-3 py-2 text-sm font-medium text-foreground transition hover:bg-muted"
                  >
                    Refresh
                  </button>
                </label>
              </form>
            </div>

            {repositories.data.repositories.length === 0 ? (
              <div className="mt-5">
                <EmptyState
                  title="No GitHub repositories visible"
                  description="The connected GitHub account did not return accessible repositories for this workspace connection."
                />
              </div>
            ) : (
              <div className="mt-5 overflow-hidden rounded-2xl border border-border">
                <table className="w-full border-collapse text-left text-sm">
                  <caption className="sr-only">GitHub repositories visible to this workspace</caption>
                  <thead className="bg-background/70 text-muted-foreground">
                    <tr>
                      <th scope="col" className="px-4 py-3 font-medium">Repository</th>
                      <th scope="col" className="px-4 py-3 font-medium">Visibility</th>
                      <th scope="col" className="px-4 py-3 font-medium">Default branch</th>
                      <th scope="col" className="px-4 py-3 font-medium">Updated</th>
                      <th scope="col" className="px-4 py-3 font-medium">Branches</th>
                    </tr>
                  </thead>
                  <tbody>
                    {repositories.data.repositories.map((item) => {
                      const [repositoryOwner, repositoryName] = item.fullName.split("/", 2);
                      return (
                        <tr key={item.fullName} className="border-t border-border align-top">
                          <td className="px-4 py-3">
                            <a
                              href={item.htmlUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="font-medium underline-offset-4 hover:underline"
                            >
                              {item.fullName}
                            </a>
                            <p className="mt-1 text-xs text-muted-foreground">
                              {item.language ?? "Language not reported"}
                              {item.archived ? " · archived" : ""}
                            </p>
                          </td>
                          <td className="px-4 py-3">
                            <StatusBadge>{item.private ? "private" : "public"}</StatusBadge>
                          </td>
                          <td className="px-4 py-3 font-mono text-xs text-muted-foreground">
                            {item.defaultBranch}
                          </td>
                          <td className="px-4 py-3 text-xs text-muted-foreground">
                            {item.updatedAt ? new Date(item.updatedAt).toLocaleString() : "Not reported"}
                          </td>
                          <td className="px-4 py-3">
                            <a
                              href={`/w/${encodeURIComponent(slug)}/github?owner=${encodeURIComponent(repositoryOwner ?? "")}&repo=${encodeURIComponent(repositoryName ?? "")}&sort=${encodeURIComponent(sort)}`}
                              className="rounded-full border border-border px-3 py-1.5 text-xs font-medium transition hover:bg-muted"
                            >
                              View branches
                            </a>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </>
        ) : (
          <ProviderReadError error={repositories.error} />
        )}
      </SafePanel>

      <SafePanel
        title="Branch inspection"
        description="Select a repository to inspect its bounded branch list. Only the branch name and protection state are displayed."
      >
        <form
          method="get"
          action={`/w/${encodeURIComponent(slug)}/github`}
          className="grid gap-3 rounded-2xl border border-border bg-background/50 p-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] md:items-end"
        >
          <input type="hidden" name="sort" value={sort} />
          <label className="space-y-2 text-sm">
            <span className="font-medium">Owner</span>
            <input name="owner" defaultValue={owner ?? ""} required maxLength={100} placeholder="raj-Anand06" className="w-full rounded-xl border border-border bg-background px-3 py-2 font-mono text-sm outline-none focus:border-ring" />
          </label>
          <label className="space-y-2 text-sm">
            <span className="font-medium">Repository</span>
            <input name="repo" defaultValue={repo ?? ""} required maxLength={100} placeholder="E-Commerce" className="w-full rounded-xl border border-border bg-background px-3 py-2 font-mono text-sm outline-none focus:border-ring" />
          </label>
          <button type="submit" className="rounded-full bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition hover:opacity-90">Inspect branches</button>
        </form>

        {branches?.data ? <BranchResults branches={branches.data} /> : null}
        {branches?.error ? <ProviderReadError error={branches.error} /> : null}
      </SafePanel>

      <SafePanel
        title="Recent commit metadata"
        description="When a repository is selected, DevBridge reads a bounded first page of commit metadata. Commit messages, diffs, file names, and source content are intentionally excluded."
      >
        {!owner || !repo ? (
          <EmptyState
            title="Select a repository first"
            description="Use the repository branch inspector above to load bounded recent-commit metadata."
          />
        ) : commits?.data ? (
          <RecentCommitResults commits={commits.data} />
        ) : commits?.error ? (
          <ProviderReadError error={commits.error} />
        ) : null}
      </SafePanel>

      <SafePanel
        title="Pull-request metadata"
        description="When a repository is selected, DevBridge reads a bounded first page of pull-request metadata. Titles, descriptions, comments, diffs, and changed files are intentionally excluded."
      >
        {!owner || !repo ? (
          <EmptyState
            title="Select a repository first"
            description="Use the repository branch inspector above to load safe pull-request metadata."
          />
        ) : (
          <>
            <form method="get" action={`/w/${encodeURIComponent(slug)}/github`} className="flex flex-wrap items-center gap-3">
              <input type="hidden" name="owner" value={owner} />
              <input type="hidden" name="repo" value={repo} />
              <input type="hidden" name="sort" value={sort} />
              <label className="flex items-center gap-2 text-sm text-muted-foreground">
                State
                <select name="pr_state" defaultValue={pullRequestState} className="rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground outline-none focus:border-ring">
                  {PULL_REQUEST_STATE_OPTIONS.map((state) => (
                    <option key={state} value={state}>{state}</option>
                  ))}
                </select>
              </label>
              <button type="submit" className="rounded-full border border-border px-3 py-2 text-sm font-medium transition hover:bg-muted">Refresh</button>
            </form>
            {pullRequests?.data ? <PullRequestResults pullRequests={pullRequests.data} /> : null}
            {pullRequests?.error ? <ProviderReadError error={pullRequests.error} /> : null}
          </>
        )}
      </SafePanel>
    </div>
  );
}

async function getRepositories(
  ctx: Parameters<typeof listGithubRepositories>[0],
  sort: (typeof SORT_OPTIONS)[number],
): Promise<
  | { data: GithubRepositoryList; error?: never }
  | { data?: never; error: SafeProviderError }
> {
  try {
    const result = await listGithubRepositories(ctx, { sort });
    if (!result.safeResult) return { error: unavailableError(ctx.requestId) };
    return { data: result.safeResult };
  } catch (error) {
    return { error: mapProviderError(error, ctx.requestId) };
  }
}

async function getBranches(
  ctx: Parameters<typeof listGithubRepositoryBranches>[0],
  owner: string,
  repo: string,
): Promise<
  | { data: GithubRepositoryBranches; error?: never }
  | { data?: never; error: SafeProviderError }
> {
  try {
    const result = await listGithubRepositoryBranches(ctx, { owner, repo });
    if (!result.safeResult) return { error: unavailableError(ctx.requestId) };
    return { data: result.safeResult };
  } catch (error) {
    return { error: mapProviderError(error, ctx.requestId) };
  }
}

async function getRecentCommits(
  ctx: Parameters<typeof listGithubRecentCommits>[0],
  owner: string,
  repo: string,
): Promise<
  | { data: GithubRecentCommits; error?: never }
  | { data?: never; error: SafeProviderError }
> {
  try {
    const result = await listGithubRecentCommits(ctx, { owner, repo });
    if (!result.safeResult) return { error: unavailableError(ctx.requestId) };
    return { data: result.safeResult };
  } catch (error) {
    return { error: mapProviderError(error, ctx.requestId) };
  }
}

async function getPullRequests(
  ctx: Parameters<typeof listGithubPullRequests>[0],
  owner: string,
  repo: string,
  state: (typeof PULL_REQUEST_STATE_OPTIONS)[number],
): Promise<
  | { data: GithubPullRequestList; error?: never }
  | { data?: never; error: SafeProviderError }
> {
  try {
    const result = await listGithubPullRequests(ctx, { owner, repo, state });
    if (!result.safeResult) return { error: unavailableError(ctx.requestId) };
    return { data: result.safeResult };
  } catch (error) {
    return { error: mapProviderError(error, ctx.requestId) };
  }
}

function BranchResults({ branches }: Readonly<{ branches: GithubRepositoryBranches }>) {
  return (
    <div aria-live="polite" className="mt-5 rounded-2xl border border-border bg-background/50 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge>{branches.fullName}</StatusBadge>
        <StatusBadge>{branches.branches.length} shown</StatusBadge>
        {branches.mayHaveMore ? <StatusBadge>bounded result</StatusBadge> : null}
      </div>
      {branches.branches.length === 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">No branches were returned by GitHub.</p>
      ) : (
        <ul className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {branches.branches.map((branch) => (
            <li key={branch.name} className="rounded-xl border border-border px-3 py-2 text-sm">
              <p className="font-mono text-xs">{branch.name}</p>
              <p className="mt-1 text-xs text-muted-foreground">{branch.protected ? "protected" : "not protected"}</p>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-4 text-xs leading-5 text-muted-foreground">
        This is a read-only provider lookup. No GitHub branch, repository, or deployment setting was changed.
      </p>
    </div>
  );
}

function RecentCommitResults({ commits }: Readonly<{ commits: GithubRecentCommits }>) {
  return (
    <div aria-live="polite" className="rounded-2xl border border-border bg-background/50 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge>{commits.fullName}</StatusBadge>
        <StatusBadge>{commits.commits.length} shown</StatusBadge>
        {commits.mayHaveMore ? <StatusBadge>bounded result</StatusBadge> : null}
      </div>
      {commits.commits.length === 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">No commits were returned by GitHub.</p>
      ) : (
        <div className="mt-4 overflow-hidden rounded-xl border border-border">
          <table className="w-full border-collapse text-left text-sm">
            <caption className="sr-only">Safe recent commit metadata</caption>
            <thead className="bg-background/70 text-muted-foreground">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">Commit</th>
                <th scope="col" className="px-3 py-2 font-medium">GitHub author</th>
                <th scope="col" className="px-3 py-2 font-medium">Committed</th>
              </tr>
            </thead>
            <tbody>
              {commits.commits.map((commit) => (
                <tr key={commit.shaPrefix} className="border-t border-border">
                  <td className="px-3 py-2 font-mono text-xs">{commit.shaPrefix}</td>
                  <td className="px-3 py-2 text-xs text-muted-foreground">{commit.authorLogin ?? "Not linked"}</td>
                  <td className="px-3 py-2 text-xs text-muted-foreground">
                    {commit.committedAt ? new Date(commit.committedAt).toLocaleString() : "Not reported"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-4 text-xs leading-5 text-muted-foreground">
        GitHub was queried read-only. No commit, branch, repository, or deployment setting was changed.
      </p>
    </div>
  );
}

function PullRequestResults({
  pullRequests,
}: Readonly<{ pullRequests: GithubPullRequestList }>) {
  return (
    <div aria-live="polite" className="mt-5 rounded-2xl border border-border bg-background/50 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge>{pullRequests.fullName}</StatusBadge>
        <StatusBadge>{pullRequests.requestedState}</StatusBadge>
        <StatusBadge>{pullRequests.pullRequests.length} shown</StatusBadge>
        {pullRequests.mayHaveMore ? <StatusBadge>bounded result</StatusBadge> : null}
      </div>
      {pullRequests.pullRequests.length === 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">No pull requests were returned for this state.</p>
      ) : (
        <div className="mt-4 overflow-hidden rounded-xl border border-border">
          <table className="w-full border-collapse text-left text-sm">
            <caption className="sr-only">Safe GitHub pull-request metadata</caption>
            <thead className="bg-background/70 text-muted-foreground">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">PR</th>
                <th scope="col" className="px-3 py-2 font-medium">State</th>
                <th scope="col" className="px-3 py-2 font-medium">Author</th>
                <th scope="col" className="px-3 py-2 font-medium">Updated</th>
              </tr>
            </thead>
            <tbody>
              {pullRequests.pullRequests.map((pullRequest) => (
                <tr key={pullRequest.number} className="border-t border-border">
                  <td className="px-3 py-2 font-mono text-xs">#{pullRequest.number}</td>
                  <td className="px-3 py-2"><StatusBadge>{pullRequest.draft ? "draft" : pullRequest.state}</StatusBadge></td>
                  <td className="px-3 py-2 text-xs text-muted-foreground">{pullRequest.authorLogin ?? "Not linked"}</td>
                  <td className="px-3 py-2 text-xs text-muted-foreground">{new Date(pullRequest.updatedAt).toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-4 text-xs leading-5 text-muted-foreground">
        This is a read-only provider lookup. No pull request was created, modified, merged, reviewed, or commented on.
      </p>
    </div>
  );
}

type SafeProviderError = { code: string; message: string; requestId: string };

function ProviderReadError({ error }: Readonly<{ error: SafeProviderError }>) {
  return (
    <div aria-live="polite" className="mt-5 rounded-2xl border border-border bg-background/50 p-4 text-sm">
      <p className="font-medium">{error.message}</p>
      <p className="mt-2 text-muted-foreground">Code: <span className="font-mono text-xs">{error.code}</span></p>
      <p className="mt-1 text-muted-foreground">Request ID: <span className="font-mono text-xs">{error.requestId}</span></p>
    </div>
  );
}

function mapProviderError(error: unknown, requestId: string): SafeProviderError {
  if (isAppError(error)) {
    return { code: error.code, message: error.message, requestId: error.requestId };
  }
  return unavailableError(requestId);
}

function unavailableError(requestId: string): SafeProviderError {
  return {
    code: "PROVIDER_UNAVAILABLE",
    message: "The GitHub read could not be completed safely.",
    requestId,
  };
}

function firstSearchParam(value: string | string[] | undefined) {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function parseSort(value: string | undefined): (typeof SORT_OPTIONS)[number] {
  return SORT_OPTIONS.includes(value as (typeof SORT_OPTIONS)[number])
    ? (value as (typeof SORT_OPTIONS)[number])
    : "updated";
}

function parsePullRequestState(
  value: string | undefined,
): (typeof PULL_REQUEST_STATE_OPTIONS)[number] {
  return PULL_REQUEST_STATE_OPTIONS.includes(
    value as (typeof PULL_REQUEST_STATE_OPTIONS)[number],
  )
    ? (value as (typeof PULL_REQUEST_STATE_OPTIONS)[number])
    : "open";
}
