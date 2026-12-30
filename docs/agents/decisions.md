# Decisions

Choices that later agents must respect, newest first. Three to six lines each. Leave out routine
work, and anything private: this repository is public.

## 2026-12-30: The overdue alert is an email, and free

Liam chose email over paid texts, and wants it free for now. It's a Google Apps Script (`overdue-alert/Code.gs`) in the
user's own Google account, so there's no server, domain or shared secret. The app (`web/src/lib/overdue.ts`) says the alert
is set or cancelled only after the script confirms it. Treat both as safety-critical.

## 2026-12-30: No limit on bug fixes

Liam asked for every bug that can be found to be fixed, with no limit. Claude Code's daily run looks for bugs itself
as well as using Copilot's review, and opens one pull request per confirmed bug however many are waiting. Each bug
must still be shown to be real, and safety-critical changes still need Liam's approval.

## 2026-12-29: Each route gets its own zone's avalanche danger

The detailed forecast (`avyforecast.ts`) is for the Salt Lake mountains only. `forecastForRoute` in
`web/src/lib/dangerZones.ts` keeps it off routes elsewhere, which get their own zone's official rating with every
slope of 25° or more counted as a possible problem. Never show an expired or missing rating as Low.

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
