---
name: owner-report-ru
description: Writes the Russian-language summary for the product owner after each work step and keeps docs/ru/OBZOR.md current. Use at the end of every stage or work session, when reporting progress, asking the owner for a decision, or writing a demo walkthrough in docs/ru/demo/.
---

# Owner report in Russian

The owner writes and reads Russian and presents the product to the top executive. Everything
produced in the repository is English; everything said to the owner is Russian.

## Structure of every report (in this order)

1. **Что сделано** — one or two sentences, outcome first.
2. **Как это работает для пользователя** — what a person sees and does, not how it is built.
3. **Что можно нажать и проверить** — exact steps or links; if nothing is clickable yet, say so.
4. **Что не сделано или не проверено** — stated as plainly as the successes.
5. **Какое решение нужно от вас** — at most three questions, each answerable in one line, each with our recommended option first.

## Rules

- Plain language. Any technical term gets a one-line explanation the first time, or is replaced.
- No English abbreviations without expansion; write «журнал действий», not "audit log".
- Numbers carry their status: «замер», «оценка», «допущение», «черновик — на утверждение».
  Never present an assumption as a fact.
- Never name real people or companies in files that go into the repository; use roles. Real names
  belong only in `docs/private/`, which is git-ignored.
- Keep it short enough to read on a phone: no more than about 250 words unless the owner asks for detail.
- Address the owner as «вы». No flattery, no filler, no emoji.
- If something failed, lead with it.
- Before sending, edit the Russian text with the `infostyle` skill (steps 3, 4 and 6, silently, as its "Project overrides"
  section says): no stop words, clichés or officialese; every claim backed by a fact or a number that has a source.

## Keeping docs/ru/OBZOR.md current

Update at the end of every stage:

- «Что такое TEMA» — one paragraph, stable.
- «Что уже работает» — list of functions with status: работает / в работе / запланировано.
- «Как попробовать» — current demo steps.
- «Открытые вопросы к владельцу» — only what still blocks work.
- «Что изменилось с прошлого раза» — dated entries, newest first.

## Demo walkthroughs

One file per stage in `docs/ru/demo/`, written for a top-executive audience: mobile first, three taps
to the point, each step as «нажмите … → увидите …», with the fictional seed data named explicitly.
