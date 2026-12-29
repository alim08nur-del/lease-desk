# Lease Desk

Describe a lease in plain words and get its IFRS 16 accounting: the lease liability, the right-of-use asset, a schedule, totals by lease year with the current and non-current split, and balanced journal entries.

Lease Desk is a static site with an open agent network, `lease_calc`, built for the Open Agentic Web Challenge. The calculator works with no assistant and no key. The agents never do arithmetic: every figure comes from the functions in `calc/`, which the page uses too.

A second site, [`../agentic-partner`](../agentic-partner), is a made-up landlord with offices to let. Its assistant asks Lease Desk what an office lease does to a balance sheet, after the visitor agrees.

## The agents

| Agent | Job | Tools |
| --- | --- | --- |
| calculator (front) | turns words into lease inputs, fills in the page, answers | get_state, fill_form, calculate_lease, journal_entries, calc_vat, auditor, explainer |
| auditor | questions the inputs: errors, short term, odd rates | validate_inputs |
| explainer | says why a figure is what it is | build_schedule, calculate_lease |

`fill_form` is the only tool that changes the page. The change is marked and has Undo. Other sites get the five read tools through `bridge/`, never the visitor's form.

## Files

| Path | What it is |
| --- | --- |
| `calc/` | lease math, VAT, journal entries, input checks. Worked examples: `CALC_NOTES.md` |
| `lease-tools.js` | the five read tools: pure functions with input schemas |
| `site-actions.js` | registers the tools with the runtime, plus the two page tools |
| `index.html`, `style.css`, `app.js`, `site.js` | the page; `site.js` starts the runtime |
| `tools/network_source.mjs` | source of the agent network and the manifest; `tools/build.mjs` writes the public files from it |
| `bridge/` | what other sites may call |
| `runtime/` | the contest's browser runtime, copied unchanged (Apache-2.0) |

## Run it

Node.js 20 or newer, nothing to install.

```
node tools/serve_local.mjs 8080                       # http://127.0.0.1:8080/
node tools/serve_local.mjs 8081 ../agentic-partner    # http://localhost:8081/
node tools/build.mjs                                  # after a change in network_source.mjs
node --test 'tests/*.test.mjs'
```

The browser checks need Chromium and `puppeteer-core`:

```
CHROME=/path/to/chrome node tests/browser/check.mjs           # page, phone widths, contrast, agents
CHROME=/path/to/chrome node tests/browser/check_partner.mjs   # two sites, consent card, bridge
```

They run the real runtime with a scripted stand-in for the AI provider. They show that agents, tools, consent and page work together, not how well a model answers.

## Call it from your site

Add the network's address to an agent's `tools`, and its origin to `allowed_peers` in your manifest:

```
https://<lease-desk-host>/lease_calc
```

## Keys and privacy

Visitors use their own AI provider key, kept in their browser by the runtime. There is no server and no analytics. The calculator sends nothing anywhere; the chat sends messages and the lease to the provider the visitor picked.

## Limits

One lease with fixed payments, lessee side. No modifications, remeasurement, variable payments, foreign currency or lessor accounting. Results are illustrations, not accounting advice.

Built with AI coding assistants. Font: Inter (SIL OFL).
