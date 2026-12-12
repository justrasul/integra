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
