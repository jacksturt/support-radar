// A small hand-picked index of Railway docs pages for self-serve help: when a
// question comes in, the bot offers the pages whose keywords it mentions. Each
// URL was checked against docs.railway.com (2026-12-01). Keywords are matched
// as whole words (or phrases) in the ticket's title and summary.
//
// Change when: questions often get no match or the wrong page (add keywords or
// pages), or the index outgrows a file (search Railway's docs instead; see
// /docs/decisions#self-serve-help-before-a-human).

export type DocPage = { title: string; url: string; categories: string[]; keywords: string[] };

const D = "https://docs.railway.com/";

export const RAILWAY_DOCS: DocPage[] = [
  { title: "Using variables (and reference variables)", url: `${D}variables`, categories: ["database", "deploy", "build"], keywords: ["variable", "variables", "env", "env var", "environment variable", "database_url", "reference variable", ".env", "secret"] },
  { title: "Reference variables", url: `${D}variables/reference`, categories: ["database"], keywords: ["reference variable", "database_url", "${{", "connection string"] },
  { title: "PostgreSQL", url: `${D}databases/postgresql`, categories: ["database"], keywords: ["postgres", "postgresql", "psql", "pg", "prisma", "database_url", "connection refused", "econnrefused"] },
  { title: "Redis", url: `${D}databases/redis`, categories: ["database"], keywords: ["redis"] },
  { title: "Private networking", url: `${D}networking/private-networking`, categories: ["networking", "database"], keywords: ["private network", "private networking", "railway.internal", "dns", "between services", "not resolving"] },
  { title: "Public networking", url: `${D}networking/public-networking`, categories: ["networking", "deploy"], keywords: ["public url", "port", "expose", "public networking", "tcp proxy", "listen"] },
  { title: "Domains", url: `${D}networking/domains/working-with-domains`, categories: ["networking"], keywords: ["domain", "custom domain", "dns", "cname", "ssl", "certificate", "https"] },
  { title: "Application failed to respond (502)", url: `${D}networking/troubleshooting/application-failed-to-respond`, categories: ["deploy", "networking"], keywords: ["502", "bad gateway", "failed to respond", "application failed", "not responding", "port"] },
  { title: "Healthchecks", url: `${D}deployments/healthchecks`, categories: ["deploy"], keywords: ["healthcheck", "health check", "healthchecks", "unhealthy"] },
  { title: "Start command", url: `${D}deployments/start-command`, categories: ["deploy", "build"], keywords: ["start command", "crash", "crashing", "exited", "npm start", "start script"] },
  { title: "Restart policy", url: `${D}deployments/restart-policy`, categories: ["deploy"], keywords: ["restart", "restarting", "crash loop", "keeps restarting"] },
  { title: "Build configuration", url: `${D}builds/build-configuration`, categories: ["build"], keywords: ["build", "build failed", "build command", "nixpacks", "railpack", "watch paths"] },
  { title: "Dockerfiles", url: `${D}builds/dockerfiles`, categories: ["build"], keywords: ["docker", "dockerfile", "docker image"] },
  { title: "Deploying a monorepo", url: `${D}deployments/monorepo`, categories: ["build", "deploy"], keywords: ["monorepo", "root directory", "workspace", "turborepo"] },
  { title: "Volumes", url: `${D}volumes`, categories: ["database", "deploy"], keywords: ["volume", "volumes", "persist", "persistent", "disk", "storage", "files lost"] },
  { title: "Cron jobs", url: `${D}cron-jobs`, categories: ["deploy"], keywords: ["cron", "schedule", "scheduled", "every hour", "cron job"] },
  { title: "Logs", url: `${D}observability/logs`, categories: ["deploy", "build"], keywords: ["logs", "log", "logging", "where do i see"] },
  { title: "Environments", url: `${D}environments`, categories: ["deploy"], keywords: ["environment", "environments", "staging", "preview", "pr environment"] },
  { title: "Config as code", url: `${D}config-as-code`, categories: ["deploy", "build"], keywords: ["railway.json", "railway.toml", "config as code", "toml"] },
  { title: "Plans", url: `${D}pricing/plans`, categories: ["billing"], keywords: ["plan", "pro plan", "hobby", "trial", "upgrade", "downgrade", "limits"] },
  { title: "Understanding your bill", url: `${D}pricing/understanding-your-bill`, categories: ["billing"], keywords: ["bill", "invoice", "charge", "charged", "usage", "cost", "credits", "pricing"] },
  { title: "Regions", url: `${D}deployments/regions`, categories: ["deploy", "networking"], keywords: ["region", "regions", "us-west", "us-east", "europe", "asia", "latency"] },
  { title: "Railway CLI", url: `${D}cli`, categories: ["deploy", "build"], keywords: ["cli", "railway up", "railway link", "railway run", "command line"] },
];

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const hits = (text: string, keyword: string) => new RegExp(`(^|[^a-z0-9])${escape(keyword)}s?([^a-z0-9]|$)`).test(text);

/**
 * The best docs pages for a question: one point per keyword it mentions, plus
 * one if the page belongs to the ticket's category. Pages need at least one
 * keyword hit (category alone isn't enough), best first.
 */
export function matchDocs(text: string, category: string, limit = 3): DocPage[] {
  const t = text.toLowerCase();
  return RAILWAY_DOCS.map((d) => {
    const keywordHits = d.keywords.filter((k) => hits(t, k)).length;
    return { d, keywordHits, score: keywordHits + (d.categories.includes(category) ? 1 : 0) };
  })
    .filter((x) => x.keywordHits > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.d);
}
