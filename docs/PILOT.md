# TEMA — Pilot Design (proposal)

Status: **proposal — pending owner approval**. The owner delegated the pilot design on 2026-12-12 and
asked to model it on the largest group's public management structure, small enough to change fast.
Real company and people names are kept in the git-ignored `docs/private/` folder; this document uses
neutral labels. Everything here is dictionary data: changing it needs no code.

## 1. Routable units (four)

| Unit | What it covers |
|---|---|
| Construction group | Rail, road, industrial and civil construction |
| Mining and metals group (Kazakhstan business) | Ferroalloys, iron ore, alumina and aluminium, energy and coal, logistics, group procurement and sales |
| Gold mining company | Gold mining, processing, exploration, reagents |
| Holding / unassigned | Anything the system cannot place; holding-level matters |

Operating companies inside the mining and metals group are stored as synonyms that resolve to the
group, so an author can name any of them. A fourth large metals asset that may join later is loaded
as "planned": visible in the dictionary, not routable.

## 2. Curators (five roles)

1. **Commercial** — sales, procurement, logistics.
2. **Mining and metallurgy operations** — ferroalloys, iron ore, aluminium, gold.
3. **Energy and coal** — can be combined with role 2 if only four curators are available.
4. **Construction and capital projects.**
5. **Strategy and investments** — investment projects, joint ventures, acquisitions.

## 3. Executing departments (six)

Sales and marketing · Procurement and supply · Production and technical · Finance and treasury ·
Legal · Security and compliance (counterparty checks, sanctions screening).

## 4. Routing table (draft)

| # | Proposal type | Curator | First department |
|---|---|---|---|
| 1 | Diesel fuel supply to a mine or fleet | Commercial | Procurement and supply |
| 2 | "Where to sell coal", coal offtake | Energy and coal | Sales and marketing |
| 3 | Reagents and chemicals | Commercial | Procurement and supply |
| 4 | Mining or processing equipment and spare parts | Mining and metallurgy operations | Production and technical |
| 5 | Contractor works and services | Mining and metallurgy operations | Procurement and supply |
| 6 | Construction subcontract or materials | Construction and capital projects | Procurement and supply |
| 7 | New construction contract or tender invitation | Construction and capital projects | Sales and marketing |
| 8 | Metal or concentrate offtake | Commercial | Sales and marketing |
| 9 | Rail logistics, wagons, freight | Commercial | Procurement and supply |
| 10 | Electricity supply or purchase, power equipment | Energy and coal | Production and technical |
| 11 | Investment project, joint venture, asset sale or purchase | Strategy and investments | Finance and treasury |
| 12 | Technology, digital or IT solution | Mining and metallurgy operations | Production and technical |
| 13 | Financing, banking, leasing, insurance | Strategy and investments | Finance and treasury |

Legal and Security and compliance are second-step departments on every row.

## 5. Rules for the pilot

- One curator and one first department per topic; others join as co-executors.
- Every topic gets a company, a line and a status within one working day; anything unplaced goes to
  "Holding / unassigned" with the Commercial curator.
- Security and compliance check before any meeting with a new counterparty.
- Baseline captured from day one: days to first response, number of meetings, days to decision.

## 6. A constraint the owner should know about: regulated procurement

Purchases by subsoil users in Kazakhstan (fuel, reagents, equipment, works and services — rows 1, 3,
4, 5 and 6) fall under statutory procurement rules and a dedicated register. TEMA must not become a
way around them. Proposed handling: the first department marks whether the purchase must go through
the regulated procedure; if so, the topic is closed with the outcome "redirected to regulated
procurement", the author receives the instructions, and the curator is notified. The holding's lawyers
should confirm this handling before the pilot.

## 7. Questions for the owner

1. Do curators sit at holding level across all companies, or does each company keep its own deputies?
2. Is there one shared procurement and sales function, or one per company? This decides the "first department" column.
3. Which of the five curator roles and six departments exist today, and which should be merged for the pilot?
4. Who receives holding-level topics (acquisitions, financing)?
5. Should the planned fourth asset be loaded now as "planned", or only after a signed deal?
6. For the mining and metals group: Kazakhstan business only, with the international assets excluded?
