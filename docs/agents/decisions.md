# Decisions

Choices that later agents must respect, newest first. Three to six lines each. Leave out routine
work, and anything private: this repository is public.

## 2026-12-28: Pull requests can be judged from a phone

Liam reviews in the GitHub app and can't easily open files. The description itself shows the actual wording,
numbers and behavior that change, with real app screenshots, so he can decide without the diff. The rules are in `AGENTS.md`.

## 2026-12-28: Claude Code leads, and every day runs the same

Liam asked for the same automation every day, with Claude Code deciding between agents. Claude Code's daily
run starts Copilot's review, so the two always happen in that order. Copilot finds and comments; it doesn't
change code, approve or block. Safety-critical changes still need Liam's approval.

## 2026-12-28: Missing avalanche data is shown as unknown

When elevation data doesn't load, exposure is class 3, "unknown" (`web/src/lib/exposureClass.ts`), never 0.
Show it in gray with words that say it wasn't checked. Routing, ranking and face finding avoid it like
avalanche terrain. Any new code that reads exposure must handle class 3. Liam asked for this in #12.

## 2026-12-25: Start with two agents

Copilot reviews this repository on weeknights and files issues. Claude Code works on them during the
day and opens pull requests. Liam merges.
Other agents join when there is worthwhile work for them. They follow `AGENTS.md` from day one.
