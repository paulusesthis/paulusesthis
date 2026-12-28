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
  }
}
`;

// GitHub's own text and accent colors, so the card sits naturally on the page.
const THEMES = {
  light: { text: "#1f2328", muted: "#59636e", line: "#d1d9e0", bar: "#0969da" },
  dark: { text: "#f0f6fc", muted: "#9198a1", line: "#3d444d", bar: "#4493f8" },
};

const FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Noto Sans', Helvetica, Arial, sans-serif";
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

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

export function summarize(user) {
  const calendar = user.contributionsCollection.contributionCalendar;
  const weeks = calendar.weeks.map(({ contributionDays }) => ({
    start: contributionDays[0].date,
    count: contributionDays.reduce((sum, day) => sum + day.contributionCount, 0),
  }));

  const sizes = new Map();
  for (const repo of user.repositories.nodes) {
    for (const { size, node } of repo.languages?.edges || []) {
      sizes.set(node.name, (sizes.get(node.name) || 0) + size);
    }
  }
  const totalSize = [...sizes.values()].reduce((sum, size) => sum + size, 0) || 1;
  const languages = [...sizes]
    .map(([name, size]) => ({ name, percent: Math.round((size / totalSize) * 100) }))
    .filter(({ percent }) => percent >= 1)
    .sort((a, b) => b.percent - a.percent)
    .slice(0, 5);

  return { total: calendar.totalContributions, weeks, languages };
}

export function renderActivitySvg({ total, weeks, languages }, theme) {
  const width = 840;
  const height = 212;
  const baseline = 136;
  const plotHeight = 76;
  const step = width / weeks.length;
  const barWidth = step - 4;
  const peak = Math.max(1, ...weeks.map((week) => week.count));

  const bars = weeks
    .map(({ start, count }, idx) => {
      if (!count) return "";
      const h = Math.max(3, (count / peak) * plotHeight);
      const r = Math.min(3, h);
      const x = idx * step + 2;
      const right = x + barWidth;
      const top = baseline - h;
      const d =
        `M${x.toFixed(1)} ${baseline}V${(top + r).toFixed(1)}q0-${r} ${r}-${r}` +
        `H${(right - r).toFixed(1)}q${r} 0 ${r} ${r}V${baseline}Z`;
      return `\n  <path d="${d}" fill="${theme.bar}"><title>Week of ${start}: ${count}</title></path>`;
    })
    .join("");

  const monthOf = (week) => Number(week.start.slice(5, 7)) - 1;
  const monthLabels = weeks
    .map((week, idx) => {
      const month = monthOf(week);
      const x = idx * step + 2;
      // Label the first week of each month, unless it would run off the right edge.
      if (idx === 0 || month === monthOf(weeks[idx - 1]) || x > width - 26) return "";
      return `\n  <text x="${x.toFixed(1)}" y="${baseline + 18}" class="small">${MONTHS[month]}</text>`;
    })
    .join("");

  const languageText = languages
    .map(({ name, percent }, idx) => `<tspan class="name" dx="${idx ? 18 : 0}">${escapeXml(name)}</tspan> ${percent}%`)
    .join("");

  const label =
    `${total} contributions in the last year. Languages in public repositories: ` +
    languages.map(({ name, percent }) => `${name} ${percent}%`).join(", ");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeXml(label)}">
  <style>
    text { font-family: ${FONT}; fill: ${theme.muted}; }
    .title { font-size: 16px; }
    .total { font-weight: 600; fill: ${theme.text}; }
    .small { font-size: 12px; }
    .langs { font-size: 14px; }
    .name { font-weight: 600; fill: ${theme.text}; }
  </style>
  <text x="2" y="20" class="title"><tspan class="total">${total.toLocaleString("en-US")} contributions</tspan> in the last year</text>
  <text x="${width - 2}" y="20" text-anchor="end" class="small">Per week, busiest ${peak}</text>${bars}
  <path d="M0 ${baseline + 0.5}H${width}" stroke="${theme.line}"/>${monthLabels}
  <text x="2" y="${height - 12}" class="langs">${languageText}</text>
</svg>
`;
}

export function writeActivityCards(user) {
  const summary = summarize(user);
  mkdirSync(ASSETS_DIR, { recursive: true });
  for (const [name, theme] of Object.entries(THEMES)) {
    writeFileSync(resolve(ASSETS_DIR, `activity-${name}.svg`), renderActivitySvg(summary, theme), "utf8");
  }
  return summary;
}

if (process.argv[1] && resolve(process.argv[1]) === SCRIPT_PATH) {
  fetchGitHubData(USERNAME)
    .then((user) => {
      const { total, languages } = writeActivityCards(user);
      console.log("Generated activity cards in assets/", { total, languages });
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
