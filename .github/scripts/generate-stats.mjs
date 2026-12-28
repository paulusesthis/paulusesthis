import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_PATH = fileURLToPath(import.meta.url);
const ASSETS_DIR = resolve(dirname(SCRIPT_PATH), "../../assets");
const USERNAME = process.env.GITHUB_USERNAME || "paulusesthis";

const QUERY = `
query($login: String!) {
  user(login: $login) {
    repositories(first: 100, ownerAffiliations: OWNER, isFork: false, privacy: PUBLIC) {
      nodes {
        stargazerCount
        languages(first: 10, orderBy: { field: SIZE, direction: DESC }) {
          edges {
            size
            node {
              name
            }
          }
        }
      }
    }
    contributionsCollection {
      totalCommitContributions
      restrictedContributionsCount
      contributionCalendar {
        totalContributions
        weeks {
          contributionDays {
            date
            contributionCount
          }
        }
      }
    }
    pullRequests {
      totalCount
    }
  }
}
`;

// GitHub's own colors, so the cards sit naturally on the page in either theme.
const THEMES = {
  light: { text: "#1f2328", muted: "#59636e", card: "#f6f8fa", line: "#d1d9e0", accent: "#0969da" },
  dark: { text: "#f0f6fc", muted: "#9198a1", card: "#151b23", line: "#3d444d", accent: "#4493f8" },
};

const FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Noto Sans', Helvetica, Arial, sans-serif";
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const CARD = { width: 276, height: 196 };
const CHART_DAYS = 30;

async function fetchGitHubData(username) {
  const token = process.env.GITHUB_TOKEN;
  let payload;

  if (token) {
    const response = await fetch("https://api.github.com/graphql", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        "User-Agent": "profile-stats-generator",
      },
      body: JSON.stringify({ query: QUERY, variables: { login: username } }),
    });

    if (!response.ok) {
      const body = await response.text();
      throw new Error(`GitHub GraphQL API error (${response.status}): ${body}`);
    }
    payload = await response.json();
  } else {
    // Fallback for local runs where gh CLI is authenticated
    const output = execFileSync(
      "gh",
      ["api", "graphql", "-f", `query=${QUERY}`, "-f", `login=${username}`],
      { encoding: "utf8" }
    );
    payload = JSON.parse(output);
  }

  if (payload.errors?.length) {
    throw new Error(`GraphQL errors: ${JSON.stringify(payload.errors)}`);
  }
  return payload.data.user;
}

function escapeXml(str) {
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function countStreaks(days) {
  let longest = 0;
  let run = 0;
  for (const { count } of days) {
    run = count ? run + 1 : 0;
    longest = Math.max(longest, run);
  }

  // A day with nothing yet does not break the streak until it is over.
  let idx = days.length - 1;
  if (idx >= 0 && !days[idx].count) idx -= 1;
  let current = 0;
  while (idx >= 0 && days[idx].count) {
    current += 1;
    idx -= 1;
  }
  return { current, longest };
}

export function summarize(user) {
  const { contributionCalendar: calendar, ...collection } = user.contributionsCollection;
  const days = calendar.weeks
    .flatMap((week) => week.contributionDays)
    .map(({ date, contributionCount }) => ({ date, count: contributionCount }));

  const sizes = new Map();
  for (const repo of user.repositories.nodes) {
    for (const { size, node } of repo.languages?.edges || []) {
      sizes.set(node.name, (sizes.get(node.name) || 0) + size);
    }
  }
  const totalSize = [...sizes.values()].reduce((sum, size) => sum + size, 0) || 1;

  return {
    days,
    contributions: calendar.totalContributions,
    commits: collection.totalCommitContributions + collection.restrictedContributionsCount,
    pullRequests: user.pullRequests.totalCount,
    stars: user.repositories.nodes.reduce((sum, repo) => sum + repo.stargazerCount, 0),
    streak: countStreaks(days),
    languages: [...sizes]
      .map(([name, size]) => ({ name, percent: Math.round((size / totalSize) * 100) }))
      .filter(({ percent }) => percent >= 1)
      .sort((a, b) => b.percent - a.percent)
      .slice(0, 4),
  };
}

function renderCard({ width, height, title, label, theme, body }) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" fill="none" role="img" aria-label="${escapeXml(label)}">
  <style>
    text { font-family: ${FONT}; font-size: 13px; fill: ${theme.muted}; }
    .title { font-size: 14px; font-weight: 600; fill: ${theme.text}; }
    .value { font-weight: 600; fill: ${theme.text}; }
    .big { font-size: 44px; font-weight: 600; letter-spacing: -1px; fill: ${theme.text}; }
    .small { font-size: 12px; }
  </style>
  <rect x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" rx="12" fill="${theme.card}" stroke="${theme.line}"/>
  <text x="20" y="33" class="title">${title}</text>
${body}
</svg>
`;
}

function renderStats({ contributions, commits, pullRequests, stars }, theme) {
  const rows = [
    ["Contributions, past year", contributions],
    ["Commits, past year", commits],
    ["Pull requests", pullRequests],
    ["Stars earned", stars],
  ];
  const body = rows
    .map(([name, value], idx) => {
      const y = 72 + idx * 32;
      const rule = idx ? `  <path d="M20 ${y - 20.5}H${CARD.width - 20}" stroke="${theme.line}"/>\n` : "";
      return `${rule}  <text x="20" y="${y}">${name}</text><text x="${CARD.width - 20}" y="${y}" text-anchor="end" class="value">${value.toLocaleString("en-US")}</text>`;
    })
    .join("\n");
  const label = `GitHub stats: ${rows.map(([name, value]) => `${name} ${value}`).join(", ")}`;
  return renderCard({ ...CARD, title: "Stats", label, theme, body });
}

function renderStreak({ streak: { current, longest } }, theme) {
  const barWidth = CARD.width - 40;
  const filled = longest ? (current / longest) * barWidth : 0;
  const plural = (n) => (n === 1 ? "day" : "days");
  const body = `  <text x="20" y="98" class="big">${current}</text>
  <text x="20" y="122">${plural(current)} in a row</text>
  <rect x="20" y="142" width="${barWidth}" height="6" rx="3" fill="${theme.line}"/>
${filled ? `  <rect x="20" y="142" width="${Math.max(6, filled).toFixed(1)}" height="6" rx="3" fill="${theme.accent}"/>\n` : ""}  <text x="20" y="171">Longest, past year</text><text x="${CARD.width - 20}" y="171" text-anchor="end" class="value">${longest} ${plural(longest)}</text>`;
  const label = `Current streak ${current} ${plural(current)}, longest in the last year ${longest} ${plural(longest)}`;
  return renderCard({ ...CARD, title: "Current streak", label, theme, body });
}

function renderLanguages({ languages }, theme) {
  const barWidth = CARD.width - 40;
  const body = languages
    .map(({ name, percent }, idx) => {
      const y = 63 + idx * 33;
      return `  <text x="20" y="${y}">${escapeXml(name)}</text><text x="${CARD.width - 20}" y="${y}" text-anchor="end" class="value">${percent}%</text>
  <rect x="20" y="${y + 8}" width="${barWidth}" height="4" rx="2" fill="${theme.line}"/>
  <rect x="20" y="${y + 8}" width="${Math.max(4, (percent / 100) * barWidth).toFixed(1)}" height="4" rx="2" fill="${theme.accent}"/>`;
    })
    .join("\n");
  const label = `Most used languages: ${languages.map(({ name, percent }) => `${name} ${percent}%`).join(", ")}`;
  return renderCard({ ...CARD, title: "Languages", label, theme, body });
}

function renderContributions({ days: allDays }, theme) {
  const width = 840;
  const height = 230;
  const days = allDays.slice(-CHART_DAYS);
  const total = days.reduce((sum, day) => sum + day.count, 0);
  const peak = Math.max(1, ...days.map((day) => day.count));
  const left = 24;
  const right = width - 24;
  const top = 78;
  const baseline = 188;
  const points = days.map(({ date, count }, idx) => ({
    date,
    count,
    x: left + (idx / Math.max(1, days.length - 1)) * (right - left),
    y: baseline - (count / peak) * (baseline - top),
  }));
  const dayLabel = (date) => `${Number(date.slice(8, 10))} ${MONTHS[Number(date.slice(5, 7)) - 1]}`;

  // Control points at the midpoint keep the curve from rising above or dipping below the data.
  const line = points
    .map(({ x, y }, idx) => {
      if (!idx) return `M${x.toFixed(1)} ${y.toFixed(1)}`;
      const previous = points[idx - 1];
      const middle = ((previous.x + x) / 2).toFixed(1);
      return `C${middle} ${previous.y.toFixed(1)} ${middle} ${y.toFixed(1)} ${x.toFixed(1)} ${y.toFixed(1)}`;
    })
    .join("");

  const lastIdx = points.length - 1;
  const dates = points
    .map(({ date, x }, idx) => {
      if ((lastIdx - idx) % 7) return "";
      const anchor = idx === lastIdx ? "end" : idx === 0 ? "start" : "middle";
      return `\n  <text x="${x.toFixed(1)}" y="${baseline + 22}" text-anchor="${anchor}" class="small">${dayLabel(date)}</text>`;
    })
    .join("");

  const best = points.find(({ count }) => count === peak);
  const marker = best
    ? `\n  <circle cx="${best.x.toFixed(1)}" cy="${best.y.toFixed(1)}" r="4.5" fill="${theme.accent}" stroke="${theme.card}" stroke-width="2"/>
  <text x="${Math.min(right - 12, Math.max(left + 12, best.x)).toFixed(1)}" y="${(best.y - 12).toFixed(1)}" text-anchor="middle" class="value">${best.count}</text>`
    : "";

  const body = `  <defs><linearGradient id="area" x1="0" y1="${top}" x2="0" y2="${baseline}" gradientUnits="userSpaceOnUse"><stop stop-color="${theme.accent}" stop-opacity="0.28"/><stop offset="1" stop-color="${theme.accent}" stop-opacity="0"/></linearGradient></defs>
  <text x="${width - 20}" y="33" text-anchor="end"><tspan class="value">${total.toLocaleString("en-US")}</tspan> in the last ${days.length} days</text>
  <path d="M${left} ${baseline + 0.5}H${right}" stroke="${theme.line}"/>
  <path d="${line}V${baseline}H${left}Z" fill="url(#area)"/>
  <path d="${line}" stroke="${theme.accent}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>${marker}${dates}`;
  const label = `${total} contributions in the last ${days.length} days, at most ${peak} in one day`;
  return renderCard({ width, height, title: "Contributions", label, theme, body });
}

const CARDS = {
  contributions: renderContributions,
  stats: renderStats,
  streak: renderStreak,
  languages: renderLanguages,
};

export function writeCards(user) {
  const summary = summarize(user);
  mkdirSync(ASSETS_DIR, { recursive: true });
  for (const [themeName, theme] of Object.entries(THEMES)) {
    for (const [name, render] of Object.entries(CARDS)) {
      writeFileSync(resolve(ASSETS_DIR, `${name}-${themeName}.svg`), render(summary, theme), "utf8");
    }
  }
  return summary;
}

if (process.argv[1] && resolve(process.argv[1]) === SCRIPT_PATH) {
  fetchGitHubData(USERNAME)
    .then((user) => {
      const { days, ...summary } = writeCards(user);
      console.log("Generated profile cards in assets/", summary);
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
