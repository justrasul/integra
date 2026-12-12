# TEMA — Time-Savings Model

Status: **draft**. Nothing here is a measured fact. The numbers below are an illustration on
assumptions and must be replaced with the owner's answer to question 4 and then with data the
system measures itself.

## 1. Formula

```
Hours saved per month = N × (T_before − T_after) × share_without_meeting
```

| Variable | Meaning | Source before launch | Source after launch |
|---|---|---|---|
| `N` | Topics per month | Owner's estimate (question 4) | Count of topics with an ID created in the month |
| `T_before` | Leadership hours per topic today: meeting, preparation, messaging, repeat contacts | Owner's estimate; optional two-week diary by one deputy | Fixed baseline, recorded once with its date and method |
| `T_after` | Time to read a card and decide | Assumption | Measured: card opened → decision recorded, median per decider |
| `share_without_meeting` | Share of topics decided without a personal meeting | Assumption | Measured: decisions where "meeting held" is not ticked ÷ all first decisions |

## 2. Illustration on assumptions only

`N = 30`, `T_before = 2 h`, `T_after = 10 min`, `share_without_meeting = 70 %`

```
30 × (2 − 10/60) × 0.70 = 30 × 1.8333 × 0.70 = 38.5 hours per month
```

About **38 leadership hours per month** — *if* the assumptions hold.

### Sensitivity (same `T_before = 2 h`, `T_after = 10 min`)

| Topics per month | 50 % without meeting | 70 % without meeting | 90 % without meeting |
|---|---|---|---|
| 15 | 13.8 h | 19.3 h | 24.8 h |
| 30 | 27.5 h | 38.5 h | 49.5 h |
| 60 | 55.0 h | 77.0 h | 99.0 h |

The result is linear in every variable, so the baseline `T_before` matters as much as adoption.
An honest baseline is worth one short measurement exercise before the pilot.

## 2a. Modelled baseline: one standard topic ("supply of diesel fuel")

The owner asked for a worked example instead of an estimate (answer to question 4, 2026-12-12).
This is a **model built on stated assumptions**, not an observation. Every duration below is an
assumption to be corrected by anyone who lives the process; the arithmetic is exact.

**Today — a topic that goes all the way to a decision** (minutes of leadership time)

| Step | Top executive | Deputy | Department heads |
|---|---|---|---|
| First contact through an acquaintance: call and messages | 15 | – | – |
| Intro meeting with the author, incl. 10 min preparation | 55 | – | – |
| Executive briefs the deputy and forwards materials | 10 | 10 | – |
| Deputy and procurement head meet the author | – | 60 | 60 |
| Author's status calls (4 × 10 min, split between executive and deputy) | 20 | 20 | – |
| Internal alignment: deputy + procurement, finance, legal heads, 45 min | – | 45 | 135 |
| Decision report to the executive | 20 | 20 | – |
| **Total** | **120 (2.0 h)** | **155 (2.6 h)** | **195 (3.3 h)** |

That is **4 meetings, 1 briefing and 5 calls; 470 minutes (7.8 person-hours) of leadership time**,
of which 2.0 hours belong to the top executive.

**Today — a dead topic** (stops after the deputy's meeting, e.g. the price is not competitive):
first four rows only → executive 80 min, deputy 70 min, one department head 60 min = **210 minutes (3.5 h)**.

**With TEMA — same topic, assumed**

| Step | Top executive | Deputy | Department heads |
|---|---|---|---|
| Curator reads the card and Tema-meter | – | 10 | – |
| Department expertise recorded in the system (2 heads × 20 min) | – | – | 40 |
| One 30-minute meeting in 30 % of cases (deputy + one head) | – | 9 | 9 |
| Curator records the decision | – | 5 | – |
| Executive confirms in the decision queue | 5 | – | – |
| **Total** | **5** | **24** | **49** |

Live topic: **78 minutes** instead of 470. Dead topic: curator reads (10 min) and rejects with a
dictionary reason (3 min) = **13 minutes** instead of 210; the top executive spends nothing.

**Saved per month under this model** (hours; "exec" = top executive only, "all" = all leadership)

| Share of dead topics | Saved per topic (exec / all) | 15 topics/month | 30 topics/month | 60 topics/month |
|---|---|---|---|---|
| 40 % | 101 min / 314 min | 25 h / 79 h | 51 h / 157 h | 101 h / 314 h |
| 60 % | 94 min / 275 min | 24 h / 69 h | 47 h / 138 h | 94 h / 275 h |
| 80 % | 87 min / 236 min | 22 h / 59 h | 44 h / 118 h | 87 h / 236 h |

How to read it: the top executive's saving barely depends on how many topics are dead, because
today the executive pays the entry cost (first contact and intro meeting) on *every* topic. That
entry cost is exactly what the single front door removes.

What this model does not claim: the number of topics per month (still unknown — three scenarios
are shown), and that departments do less analysis (they do the same analysis, without the meetings).

## 3. What the formula leaves out (tracked separately, not added to the headline)

- **Author time**: repeat calls and messages asking for status. Measured after launch by "where is my topic?" requests answered by the bot.
- **Topics that still need a meeting**: the meeting is shorter because the card and the one-page brief exist. Measured only if deciders record meeting duration; not assumed.
- **Cost of the system**: protocol-office time, author time to submit, review of AI output. Reported next to savings so the figure is net, not gross.
- **Value effects** (faster money, fewer lost topics) are reported through pipeline metrics, never converted into "hours".

## 4. How the system measures the real figure

| Metric | Event-based definition |
|---|---|
| Time from submission to first decision | `Decision.at` of the first curator decision − `Topic.created_at`, in working hours |
| Reading-to-decision time (`T_after`) | First card view by the decider → their decision, capped to exclude idle tabs |
| Meetings per topic | Count of "meeting held" marks on a topic (a one-tap field on the decision form) |
| Share decided without a meeting | First decisions with zero meetings ÷ all first decisions |
| Share rejected at card stage | Rejections at "With curator" ÷ all topics that reached it |
| Status requests deflected | Bot-answered status questions per topic |

The dashboard calculator (requirement DB-5) shows three columns side by side:
**assumed** (this document), **baseline** (owner's answer), **measured** (system data),
with the date range and sample size. With fewer than 20 decided topics the measured column is
labelled "insufficient data" instead of showing a number.

## 5. Inputs needed from the owner

1. Topics per month today (a range is fine).
2. Typical leadership time per topic, split if possible: meeting, preparation, messaging, repeat contacts.
3. How many people are usually in such a meeting (hours saved scale with attendees).
