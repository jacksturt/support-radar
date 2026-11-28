# Future work

Features I would add with more time but deliberately haven't built yet. Newest ideas go at the bottom of their section.

## Community

- **Helper badges.** Track which members keep giving correct answers to other users. The answer checker already grades each community reply (correct / partial / incorrect / unsure) and links it to a ticket. Roll those verdicts up per author into a helpfulness score, which would mirror the decaying risk score used for bad actors. Above a threshold, suggest a "Helper" badge or Discord role to a moderator. It stays a suggestion and is never granted automatically. Recognising helpers is the positive half of the bad-actor panel.
- **Point people to existing docs and threads.** When a question matches something already answered, have the bot (or reply assist) surface links to the relevant Railway docs page or past Discord threads. That needs an index of docs and resolved tickets to search. It stays a suggestion for the human replying, in line with the no-auto-reply rule.
- **Slash and hash commands in Discord.** Add commands such as `#help` (start a help thread or ticket) and `/team` (request a Railway team member). These would give users an explicit way to escalate instead of relying on the classifier to notice.

## Support workflow

- **From tickets to a customer timeline, integrated with Plain.** Replace standalone tickets with a per-customer timeline that covers every question, answer, incident and mod action for that person across channels. Sync it with Plain so Discord conversations appear alongside email and in-app support.
- **Keep the human in the loop.** As more automation is added, make sure it doesn't replace person-to-person contact. Railway's own framing is that support engineers increase "the IOPS between human interactions". Automation should remove internal toil so people have more time to talk to users, not stand in for those conversations. Every new feature should be checked against this. It's also why reply assist has no send button.
- **Track IOPS.** Find a concrete way to measure the "IOPS between human interactions" idea from [Support Engineering is Engineering](https://blog.railway.com/p/support-engineering-is-engineering). The post uses the term loosely and gives no metric. Candidates: human replies per hour, time from question to first human reply, conversations resolved per support engineer, and the share of issues that led to a product or docs fix ("users should never have to reach out for support").

## Platform

- **SSE to WebSocket.** Switch the dashboard stream from SSE to WebSockets for true two-way communication: live presence (seeing that a teammate already has a ticket open), collaborative triage and pushing actions without separate REST calls. The current SSE replay via Last-Event-ID would need an equivalent resume protocol.
- **Notifications in the web app.** Ping the on-call person through browser and PWA push notifications for incidents, urgent tickets, wrong community answers and flagged users. These need per-user notification preferences.
- **More platforms.** Ingest from X, Slack, GitHub Discussions, Reddit and similar sources into the same pipeline. The outbox and analysis path are already independent of the source; each platform needs its own ingest adapter and author identity mapping, so the same customer shows up as one person across platforms.
