---
name: pulse-growth
description: Decide the next growth step for a website from its Pulse analytics, then make the change in the project. Use when the user asks where to spend on ads or which channel to grow, how to improve SEO or GEO (being recommended by ChatGPT, Perplexity, Doubao…), why visitors do not convert, or whether a change worked; also when adding Pulse tracking to a project. 适用于：投放怎么调、预算往哪加、SEO/GEO 怎么优化、AI 为什么不推荐我、转化为什么低、改了有没有用、接入 Pulse 埋点。Needs the Pulse MCP server.
---

# Growth decisions with Pulse

Pulse holds the real traffic of the user's site. Its diagnosis tools already do the comparisons and the statistics. Your part is to choose the right question, check the page or code behind a finding, and turn it into a change.

Answer in the user's language and pass it as `lang` (`zh` or `en`).

## Before you start

- If the tools below are missing, Pulse is not connected. Tell the user to open their site in Pulse, go to **Connect** (接入) and copy the command shown there. Do not guess numbers in the meantime.
- If a tool answers that several websites are available, take the one whose domain matches this project. Ask only if none does.

## Which tool

| The user asks | Call |
| --- | --- |
| Ads, budget, channels, "where do I get more users" | `diagnose_acquisition` |
| SEO, GEO, search traffic, being recommended by AI | `diagnose_seo_geo` |
| Low conversion, drop-off, a page that does not work | `diagnose_conversion` |
| "What should I do next?" | all three, then keep the three most important actions |
| "Did it work?" | `list_changes` |

Call `list_changes` once before you recommend anything, so you do not repeat what was already tried.

## Reading a result

- Handle findings with `area: "data"` first. Without a goal, or with too few conversions, every other comparison is weak. Say what is missing and how to fix it.
- `confidence: "high"` can be acted on. `"medium"` is a lead: check it before advising money or a redesign.
- Rows with `verdict: "unknown"` have too few visitors. Never rank them or recommend for or against them, however good the rate looks.
- `impact` is a rough number of extra conversions. Use it to order the work, not as a promise.
- To look closer, use `get_breakdown` (filter by `channel`, `utm_campaign`, `path`, `device`), `get_funnels` with `groupBy`, or `get_report`.

## From finding to change

Open the file behind the page named in the finding and read it before you advise. Then propose the exact edit: old text and new text, not "improve the copy".

**Weak landing page, or a page many people leave from.** Does the first screen answer what the visitor came for, in the words of the ad, post or search that brought them? Is there one obvious next step? What does the form ask that it could ask later?

**Weak device or browser.** Usually a bug. Walk the path to the goal in that browser if you can; otherwise look for unsupported APIs, covered buttons and fixed widths.

**Search (SEO).** For the pages in the finding, fetch the live HTML (`curl -sL <url>`) and check: the main text is in the HTML and not only added by script; the title and description are specific to the page; there is no `noindex` and the canonical points to the page itself; it is in the sitemap and linked from other pages. Queries and rankings are not in Pulse: ask the user for the Search Console report when they matter.

**AI assistants (GEO).**
- Fetch `/robots.txt` and check that `OAI-SearchBot` (ChatGPT search), `PerplexityBot`, `Claude-SearchBot` and `Googlebot` are allowed, and that a CDN or firewall does not block them. `GPTBot` and `ClaudeBot` collect training data; blocking them does not remove a site from answers.
- The page should state its answer near the top, contain something others cannot copy (own data, tests, prices, comparisons), and show when it was updated.
- Do not spend time on `llms.txt`, special schema or cutting text into chunks for AI. [Google says](https://developers.google.com/search/docs/fundamentals/ai-optimization-guide) none of these are needed for its AI features.

**Ads.**
- Without cost, conversion rate alone can mislead. If `acquisition.spend` is null and the user runs ads, ask what each campaign cost in the period, or read an export they give you.
- Record it with `ingest_channel_metrics`: `channel: "ads"`, `sourceKey` = the campaign's `value` in the result, one record per day with `metrics: { "spend": 12.5 }`. Spread a total evenly over the days. Show the user the numbers before sending them. Then run the diagnosis again.
- Move budget in steps of 20–30% and wait a week between steps.
- You advise; the user changes the ad account, unless they ask you to do it.

**Links.** Every link posted outside the site needs `utm_source` and `utm_medium`, ads also `utm_campaign`:

| Where | utm_medium |
| --- | --- |
| Ads | `cpc`, `paid_social`, `display` |
| Newsletter | `email` |
| Own social posts | `social` |
| Partners, creators, everything else | any other word, e.g. `partner` |

## Answering

1. What to do next, at most three items. For each: the action, the evidence with its numbers and sample size, the rough effect.
2. What you could not tell, and what would settle it.
3. The `url` from the result, so the user can see the charts.

Do not claim that one thing caused another from a before/after comparison, and do not forecast exact results.

## After a change is live

- Call `log_change` with a short title and the finding's `segment`. Do it when the change is live, not when the code is written; ask if you are not sure. If the tool is missing, the key is read-only: ask the user to record it in Pulse.
- A full week later, `list_changes` shows visitors and conversion before and after, next to everyone else over the same days. If everyone else moved as well, say so.
- For a risky change on a busy page, suggest an A/B test instead (`list_experiments`, `get_experiment_results`).

## Adding Pulse to a project

Put this in the `<head>` of every page. The website id (`ws_…`) and the exact snippet are on the Connect tab in Pulse:

```html
<script defer src="https://<pulse-host>/script.js" data-website-id="ws_…"></script>
```

Nuxt projects can use the `@akairos/nuxt-pulse` module instead (`pulse: { host, websiteId }`).

Track the action that matters where it succeeds, not on the button click:

```js
window.pulse?.track('signup', { plan: 'pro' })
```

If a backend confirms the conversion (a payment webhook), read `localStorage.getItem('pulse_vid')` in the browser, pass it along with the order, and send it as `visitorId` in `POST /v1/collect`. Without it, the conversion cannot be matched to a source.

Then ask the user to pick the event as the goal in Pulse: **Diagnosis** (诊断) offers it with one click as soon as the first event has arrived.
