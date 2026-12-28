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
    contributionsCollection {
      contributionCalendar {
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

// GitHub's own colors, so the charts sit naturally on the page in either theme.
const THEMES = {
  light: { text: "#1f2328", muted: "#59636e", line: "#d1d9e0", bar: "#afb8c1", streak: "#1a7f37" },
  dark: { text: "#f0f6fc", muted: "#9198a1", line: "#3d444d", bar: "#59636e", streak: "#3fb950" },
};

const FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Noto Sans', Helvetica, Arial, sans-serif";
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const HEIGHT = 150;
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

function findStreaks(days) {
  let longest = 0;
  let run = 0;
  for (const { count } of days) {
    run = count ? run + 1 : 0;
    longest = Math.max(longest, run);
  }

  // A day with nothing yet does not break the streak until it is over.
  let end = days.length;
  if (end && !days[end - 1].count) end -= 1;
  let start = end;
  while (start && days[start - 1].count) start -= 1;
  return { current: end - start, longest, since: end > start ? days[start].date : null };
}

export function summarize(user) {
  const days = user.contributionsCollection.contributionCalendar.weeks
    .flatMap((week) => week.contributionDays)
    .map(({ date, contributionCount }) => ({ date, count: contributionCount }));
  return { days, streak: findStreaks(days) };
}

const plural = (count, noun) => `${count.toLocaleString("en-US")} ${noun}${count === 1 ? "" : "s"}`;
const dayAndMonth = (date) => [Number(date.slice(8, 10)), MONTHS[Number(date.slice(5, 7)) - 1]];

function renderSvg({ width, label, theme, body }) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${HEIGHT}" viewBox="0 0 ${width} ${HEIGHT}" fill="none" role="img" aria-label="${escapeXml(label)}">
  <style>
    text { font-family: ${FONT}; font-size: 14px; fill: ${theme.muted}; }
    .strong { font-weight: 600; fill: ${theme.text}; }
    .big { font-size: 48px; font-weight: 600; letter-spacing: -1px; fill: ${theme.text}; }
    .small { font-size: 12px; }
  </style>
${body}
</svg>
`;
}

function renderStreak({ streak: { current, longest, since } }, theme) {
  const body = `  <rect y="4" width="10" height="10" rx="2" fill="${theme.streak}"/>
  <text x="18" y="14" class="strong">Current streak</text>
  <text x="-2" y="70"><tspan class="big">${current}</tspan><tspan dx="6">${current === 1 ? "day" : "days"}</tspan></text>
${since ? `  <text y="100">Since ${dayAndMonth(since).join(" ")}</text>\n` : ""}  <text y="122">Longest in the past year: ${plural(longest, "day")}</text>`;
  const label = `Current streak ${plural(current, "day")}, longest in the past year ${plural(longest, "day")}`;
  return renderSvg({ width: 264, label, theme, body });
}

function renderContributions({ days: allDays, streak }, theme) {
  const width = 560;
  const top = 46;
  const baseline = 122;
  const days = allDays.slice(-CHART_DAYS);
  const total = days.reduce((sum, day) => sum + day.count, 0);
  const peak = Math.max(1, ...days.map((day) => day.count));
  const step = width / CHART_DAYS;
  const barWidth = 12;
  const lastIdx = days.length - 1;

  const bars = days
    .map(({ date, count }, idx) => {
      if (!count) return "";
      const height = Math.max(2, (count / peak) * (baseline - top));
      const fill = streak.since && date >= streak.since ? theme.streak : theme.bar;
      return `  <rect x="${(idx * step + (step - barWidth) / 2).toFixed(1)}" y="${(baseline - height).toFixed(1)}" width="${barWidth}" height="${height.toFixed(1)}" fill="${fill}"/>\n`;
    })
    .join("");

  const dates = days
    .map(({ date }, idx) => {
      if ((lastIdx - idx) % 7) return "";
      const [day, month] = dayAndMonth(date);
      const isLast = idx === lastIdx;
      const x = isLast ? width : (idx + 0.5) * step;
      return `\n  <text x="${x.toFixed(1)}" y="142" text-anchor="${isLast ? "end" : "middle"}" class="small">${day} ${month.slice(0, 3)}</text>`;
    })
    .join("");

  const bestIdx = days.findIndex(({ count }) => count === peak);
  const best = bestIdx < 0 ? "" : `\n  <text x="${((bestIdx + 0.5) * step).toFixed(1)}" y="${top - 6}" text-anchor="middle" class="small strong">${peak}</text>`;

  const body = `  <text y="14" class="strong">Contributions per day</text>
  <text x="${width}" y="14" text-anchor="end">${total.toLocaleString("en-US")} in the last ${plural(days.length, "day")}</text>
${bars}  <path d="M0 ${baseline + 0.5}H${width}" stroke="${theme.line}"/>${best}${dates}`;
  const label = `${plural(total, "contribution")} in the last ${plural(days.length, "day")}, at most ${peak} in one day`;
  return renderSvg({ width, label, theme, body });
}

const CHARTS = { streak: renderStreak, contributions: renderContributions };

export function writeCharts(user) {
  const summary = summarize(user);
  mkdirSync(ASSETS_DIR, { recursive: true });
  for (const [themeName, theme] of Object.entries(THEMES)) {
    for (const [name, render] of Object.entries(CHARTS)) {
      writeFileSync(resolve(ASSETS_DIR, `${name}-${themeName}.svg`), render(summary, theme), "utf8");
    }
  }
  return summary;
}

if (process.argv[1] && resolve(process.argv[1]) === SCRIPT_PATH) {
  fetchGitHubData(USERNAME)
    .then((user) => {
      const { streak } = writeCharts(user);
      console.log("Generated activity charts in assets/", streak);
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
