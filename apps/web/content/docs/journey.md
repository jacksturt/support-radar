---
title: "Sturt's Station: Building my interpretation of a Discord support ecosystem"
summary: Okay I am writing this off the cuff but intentionally not using AI.
order: -1
---

Okay I am writing this off the cuff but intentionally not using AI. A future pass may be edited by AI, but I wanted this to be in my own words, and follow the conversational style of the [blogs I have been reading on Railway](https://blog.railway.com). So I am just going to detail my journey, and come back to this as I work more. Currently it is Monday and I just scheduled my interview for Friday.

I started ideating on this once Ian sent me the invite for the second round. Obviously the prompt was fairly open ended, and the bare minimum for it was quite minimum. So first I had to set some goals and boundaries for this. I knew I wanted to go above and beyond, but not build features for the sake of building features, or just copy [Central Station](https://station.railway.com) directly. As a rule, I did not look at Central Station or your Discord to draw inspiration, or even read your blogs on support (I do later). I wanted this first version to show what I thought was important based on my experiences supporting developers.

My original feature set:
- [A discord bot that posts messages to a backend and stores them in a database, which can then service multiple clients](/docs/discord-bot) 
- [A frontend that mirrors much of discord's ui for navigating messages](/docs/dashboard) (why reinvent the wheel at this point), but enhanced by below
- [Quick labeling with regexp](/docs/analysis#2-the-pre-filter) to detect common string patterns for scammers/spammers/ill-intended individuals on messages 
- ['Longer' but cheap analysis](/docs/analysis#3-the-classifier) to determine intent of message if not caught by above 
- [A risk score](/docs/analysis#5-risk) for potentially bad actors that flags them as people to be timed out/banned
- [Suggested tickets](/docs/analysis#6-tickets) based on messages that actually need help, with a button to create a ticket
- [Unanswered questions queue](/docs/answers-and-assist#4-the-unanswered-filter) weighted by time and urgency
- [Safeguards for common prompt-injection](/docs/analysis#prompt-injection), sql-injection, etc...
- [Suggested talking points](/docs/answers-and-assist#5-reply-assist), bullets to choose from but not a sentence from AI to just copy paste
- [Outage detection](/docs/analysis#7-incidents) based on multiple different users experiencing the same problems

With these also to support it:
- [Seven other bots linked to claude with various personalities/intents](/docs/simulator-and-eval#1-personas), used to test the server live and simulate various scenarios
- a nice [`npm run setup-server`](/docs/discord-bot#6-building-the-demo-server) that just makes a new discord server with the expected channels
- [tests for the regexp classifiers](/docs/simulator-and-eval#4-the-eval) to see if they can catch common abuse patterns

Next, to start building the architecture. I knew I would want these:
- A deployment for the admin discord bot to live in
- A deployment for the simulator bots to live in
- A psql server for saving all messages, intents, risk scores, etc...
- A backend to sit on top of this that received requests from the 
- A frontend for actually displaying things and taking admin actions as a human
- All of this to live in one typescript react mono repo
- A websocket to talk back and forth between backend/FE on an open channel
- redis for streaming events into the backend from 
- [Everything to be deployed to railway infrastructure](/docs/operations)

Only the last bullet was a bit of an issue. Despite being a huge Railway fan, I had only used your services for deploying simple python bots in the past. So, it was time to learn me some Railway.

Oh you have [[.railway/railway.ts|infrastructure as code]] cool this was very straightforward thank you.

Not to gloss over it, but it was really easy to set everything up. I have used docker yaml files and such in the past, and this just felt like a typescripty version of the same tools. Much nicer than terraform.

So, at this point I take the feature list and architecture to Claude Code plan mode. Here, we solidified the structure as a [TS mono repo](/docs/overview), settled on anthropic api for the simulated chatters (surprised?), and fleshed out the scopes for the discord admin bot. Two main changes were suggested that I accepted: 

- [switching from websocket to SSE](/docs/decisions#sse-to-the-browser) since it's almost all one way comms and has auto-reconnect
- [dropping redis and just using psql NOTIFY/LISTEN](/docs/decisions#postgres-as-the-event-bus)

I had not used these tools before, and thought I may change it later to make things more sophisticated, I wanted to learn these new tools and how they are better in this situation.

So I agentically coded up the MVP, fiddled with the bots and regexp to get things feeling good, then put things down until after the holidays.

Once I was back home, I decided that before picking up the keyboard again, I should do a deep dive into support philosophy, especially at Railway. So I read some general articles online about tech support, but really honed in on the [Railway blogs](https://blog.railway.com), and followed the journey of Railway support from an engineer, a bot, and a dream all the way to Central Station. But, I still did not open Central Station or your discord, but I did note down everything that inspired me and kept it in a "Future Work" part. Your [Linear integration](/docs/linear) and [talk-to-an-engineer in Discord](/docs/discord-bot#4-three-commands-three-jobs) did stand out to me, so I went and implemented those as well. 

Then I went back to the Support Engineering job posting, and saw this little bit "You can, and SHOULD! ask us questions ahead of time. Ask away!".

Well, I just built a pretty big feature set without directly talking to a customer. Egg on my face. So I shot Ian an email basically outlining my approach, and if I am completely off base. 

So, instead of plowing forward with features, which would be breaking both my rule outlined earlier and going against all my product instincts, I decided to focus on documentation and testing. I think these are two areas that historically have been underutilized in the past because of the constant struggle to maintain them. AI has flipped this, making them easy to update, and I think they are one of the best tools out there. 

So first, [documentation](/docs). I think it's important, especially in an interview environment, to not just document what, but [why, and when things should change](/docs/decisions)! For example, highlighting when it would make sense to bring in a websocket/redis over the solutions we have, or if we never should.

Next [testing](/docs/contributing#tests). Unit tests are cheap and easy to make with AI, but I like to step it up by adding in [Playwright](https://playwright.dev) for end to end tests. And, most importantly, the human testing. I now always keep a [running checklist](/dev/checklist) for my projects which I will go through weekly. It is very very tempting to just ship features with AI, but I make sure I know every change that is ever made, and test it by hand, and make sure nothing I didn't ask for was added. 

Then Ian got back to me, and told me to stick to my gut. And my gut says prove I am a good engineer and a good fit. Seems I have a few more days until Friday, so I am going to cut into my backlog of feature ideas!

Ok, picking things back up Tuesday. I decided to go through my list of future features, and add the ones that made sense to be in scope. Mainly:

- [Adding a /ticket function to the bot](/docs/discord-bot#4-three-commands-three-jobs) which is for making tickets by end users, and switching /engineer so it's more for just a new discord thread
- [Adding notifications](/docs/decisions#notifications-in-the-browser-not-push-yet) of outages/spammers/scammers to the web app
- [The bot will now suggest links to railway docs](/docs/discord-bot#5-self-serve-help-docs-and-earlier-answers-first) related to more simple questions
- [IOPS tracking](/docs/decisions#iops-what-human-interactions-means-here) for: time for first human reply, human reply rate, answers per day and resolutions per day
- [The new "Helpers" tab](/docs/answers-and-assist#6-helpers) which highlights users who are giving good answers to questions, and the ability to give them a badge
- [More in depth profile tab](/docs/decisions#risk-history-as-a-ledger), which shows a person's message history, and risk rate over time
- [Trends tab](/docs/decisions#repeat-issues-by-category), which highlights similar issues raised over time. helpful for noting outages, or features that need better docs, etc...
- [edit/delete history of messages](/docs/decisions#edit-history) so someone can't try to hide malicious activity
- [changed from temporary admin token to actual discord sign in](/docs/dashboard#4-moderator-auth), audit log tracks who bans/timeouts/etc... 
- [Added PR environments](/docs/decisions#environments). Not necessary, but I want to expose myself to more Railway features
- [Added linear sign in too](/docs/linear#6-created-by-a-moderator-assigned-to-them), so if I make a linear ticket through the dashboard, it auto assigns to me
- [A changelog](/docs/changelog) for what I have done each day


While specifically not implementing the following features:
- Other platform integrations (Slack, X, etc...). I wanted to keep the scope limited to discord, and setting up the slack to mock enterprise customers seemed like low ROI for this assessment
- [Plain](https://www.plain.com) integration. I think their product is cool, but I feel like I would just be demoing something you already use instead of my own work
- Linking discord accounts to railway accounts. There's no railway o-auth attached, and I would have to make a bunch of railway accounts and deploys, very large scope
- [Organizational aware support](/docs/decisions#organisations-mocked). This would require either the railway accounts above and having various in their own orgs, or other ways of mocking an organization. I may revisit this with just badges on bots

Back at it again Wednesday. A smaller day here, really I just took my local CI/CD and pushed it so that [CI runs on GitHub actions, and the railway deploys wait for this CI to pass](/docs/decisions#ci-and-merge-gates). This may be overkill for smaller projects, but I just wanted to expose myself to more railway features. 

Now it's Thursday, and I am just wrapping up everything here. Going through my whole checklist again, making sure everything runs correctly, fixing a few bugs, and planning to submit here soon!

Alright, as things tend to go, I found a lot of polish when going through the final check of everything. These can all be seen as the actual PRs in the [changelog](/docs/changelog), not just the ones grouped by days, before I added the CI/CD pipeline. They are:

- [Improved my claude code setup](https://github.com/jacksturt/support-radar/pull/4)
- [Opening a ticket thread adds the moderator who clicks the button](https://github.com/jacksturt/support-radar/pull/5)
- [Clicking a person's name in the dashboard opens their profile view](https://github.com/jacksturt/support-radar/pull/7)
- [Better organization setting UI](https://github.com/jacksturt/support-radar/pull/9)
- [Moderator box under scam messages in tickets](https://github.com/jacksturt/support-radar/pull/10)
- [Reworked the unanswered tab to be a filter in the tickets tab](https://github.com/jacksturt/support-radar/pull/11)
- [Ability to sort tickets by time created as well](https://github.com/jacksturt/support-radar/pull/13)
- [Ticket attached threads show in the right side drawer](https://github.com/jacksturt/support-radar/pull/14)
- [Clicking a linear/discord link opens the app, not in browser](https://github.com/jacksturt/support-radar/pull/18)
- Updates to the [README](https://github.com/jacksturt/support-radar/pull/19)/[changelog](https://github.com/jacksturt/support-radar/pull/12)

Now the last thing is to get this hand written stuff put into its own page, ZIP this all up, and submit! I'm looking forward to sharing all this live!
