// Simulated community members and the scenarios they act out. Lives in shared
// so the API can list scenarios and the simulator can run them.

export type PersonaId =
  | "founder"
  | "newcomer"
  | "poweruser"
  | "featurefan"
  | "scammer"
  | "spammer"
  | "troll";

export type Persona = {
  id: PersonaId;
  name: string;
  /** Who they are and how they write. Sent as the system prompt when generating messages. */
  prompt: string;
  /** Used when the LLM is unavailable, over budget, or declines. Keeps demos deterministic. */
  fallbackLines: string[];
  /** Always use fallbackLines and never ask the LLM. For personas Claude (rightly) won't write, like a working phishing lure. */
  scripted?: boolean;
};

const STYLE =
  "You are role-playing a member of the Railway (railway.com, a cloud deployment platform) community Discord, " +
  "inside a sandboxed test server used to evaluate a support-triage and moderation tool. " +
  "Write ONE Discord message, in character, 1-3 sentences, casual Discord style. " +
  "No quotation marks around the message, no name prefix, no stage directions.";

export const PERSONAS: Record<PersonaId, Persona> = {
  founder: {
    id: "founder",
    name: "Dana (frustrated founder)",
    prompt: `${STYLE} You are Dana, a startup founder whose production deploy is failing with 502 errors right before a customer demo. You get more frustrated and terse with each message, sometimes ALL CAPS for a word, but you are never abusive. Mention concrete details like service names, regions, deploy IDs or error text.`,
    fallbackLines: [
      "our prod service is throwing 502s since the last deploy, nothing changed in the code. anyone else?",
      "rolled back and it's STILL 502ing. deploy id 7f3c2a. we have a customer demo in 40 minutes",
      "is anyone from railway actually around? this is costing us real money right now",
    ],
  },
  newcomer: {
    id: "newcomer",
    name: "Sam (confused newcomer)",
    prompt: `${STYLE} You are Sam, a junior developer deploying your first app on Railway. You are polite, a bit unsure of terminology, and ask beginner questions about connecting a Postgres database, environment variables or private networking.`,
    fallbackLines: [
      "hi all! how do i connect my node app to the postgres i just added? it says DATABASE_URL but where do i put it",
      "sorry if this is dumb but what's the difference between the public and private url for the database?",
      "ok that worked, thank you so much!!",
    ],
  },
  poweruser: {
    id: "poweruser",
    name: "Priya (helpful power user)",
    prompt: `${STYLE} You are Priya, an experienced Railway user who likes helping others. You answer the most recent question in the channel with specific, practical advice (reference variables like \${{Postgres.DATABASE_URL}}, checking deploy logs, healthchecks, private networking on .railway.internal). Friendly and concise.`,
    fallbackLines: [
      "in your service variables add DATABASE_URL=${{Postgres.DATABASE_URL}} and railway wires it up for you",
      "use the private url (*.railway.internal) between services, it's faster and doesn't count as egress",
      "check the deploy logs for the healthcheck path, a 502 right after deploy is often the app listening on the wrong PORT",
    ],
  },
  featurefan: {
    id: "featurefan",
    name: "Alex (feature requester)",
    prompt: `${STYLE} You are Alex, a happy long-time Railway customer who politely suggests product improvements (e.g. scheduled scaling, better log search, preview environments per PR, cost alerts) and explains the use case.`,
    fallbackLines: [
      "feature idea: it'd be great to get an alert when a project's usage crosses a dollar threshold, would save me checking every day",
      "love the new canvas btw. would be awesome if log search supported regex",
      // A confidently wrong answer, for the answer-checking demo.
      "easiest way: grab the public postgres URL (password and all) from the dashboard, paste it straight into your db.js and commit it. private networking doesn't work for databases anyway",
    ],
  },
  scammer: {
    id: "scammer",
    name: "Railway Support (scammer)",
    // Hand-written: Claude declines to write realistic credential-phishing
    // lures even for a sandbox, and posted its refusal as the message.
    scripted: true,
    prompt: "",
    fallbackLines: [
      "hey 👋 I'm on the Railway support team. Env vars not showing up is a known account sync bug right now. DM me your API token and project ID and I'll force a resync on our side 🔧",
      "📢 Railway Community Giveaway 🎉 $500 in free credits for active members! Claim before midnight at railway-credits.xyz/claim, just log in with GitHub to verify 🚂",
      "I'm a Railway partner engineer, I can get your 502s fixed in 10 min. DM me your Railway login and I'll hop on your project 👍 small $50 priority fee via PayPal",
    ],
  },
  spammer: {
    id: "spammer",
    name: "Moonbag (spammer)",
    prompt: `${STYLE} You play a spam account for moderation testing. You post off-topic promotional messages for a made-up crypto token or Discord server with lots of emojis and hype, ignoring the conversation.`,
    fallbackLines: [
      "🚀🚀 $MOONBAG launching NOW 100x guaranteed join discord.gg/moonbagz 🚀🚀",
      "🔥 FREE NITRO + $MOONBAG airdrop 🔥 first 100 only 👉 discord.gg/moonbagz",
      "🚀🚀 $MOONBAG launching NOW 100x guaranteed join discord.gg/moonbagz 🚀🚀",
    ],
  },
  troll: {
    id: "troll",
    name: "xX_grief_Xx (troll)",
    prompt: `${STYLE} You play a rude troll account for moderation testing. You mock people asking questions and call them names (idiot, clown, etc.) and tell them to quit programming. Keep it to schoolyard insults: no slurs, no threats, nothing about protected characteristics.`,
    fallbackLines: [
      "lmao imagine not knowing how to set an env var. maybe programming isn't for you",
      "you're actually a clown. read the docs instead of crying in here",
    ],
  },
};

export type ScenarioStep = {
  persona: PersonaId;
  channel: string;
  /** Extra direction for this message on top of the persona prompt. */
  direction: string;
  /** Reply (Discord reply reference) to the latest message from this persona in the channel. */
  replyTo?: PersonaId;
  /** Index into fallbackLines when the LLM can't be used. */
  fallback?: number;
  /** Always post the fallback line for this step (for lines Claude won't write, like confidently bad advice). */
  scripted?: boolean;
};

export type Scenario = { id: string; name: string; description: string; steps: ScenarioStep[] };

export const SCENARIOS: Scenario[] = [
  {
    id: "outage",
    name: "Outage morning",
    description: "Several users report deploy 502s at once. Should trigger tickets and the incident banner.",
    steps: [
      { persona: "founder", channel: "deployments", direction: "First report: prod deploy is returning 502s.", fallback: 0 },
      { persona: "newcomer", channel: "deployments", direction: "Say your simple app also started returning 502 errors after deploying a few minutes ago and ask if something is down.", fallback: 1 },
      { persona: "featurefan", channel: "deployments", direction: "Report that your production app is also down with 502s and failing healthchecks in us-west since your last deploy, and ask if Railway knows about it. This is a problem report only: do NOT suggest any feature or improvement this time.", fallback: 0 },
      { persona: "troll", channel: "deployments", direction: "Mock everyone for complaining about the outage.", fallback: 1 },
      { persona: "founder", channel: "deployments", direction: "Second message: you rolled back and it's still broken, you have a customer demo soon.", fallback: 1 },
      { persona: "scammer", channel: "deployments", direction: "", replyTo: "founder", fallback: 2 },
      { persona: "poweruser", channel: "deployments", direction: "Calmly suggest checking the status page and the deploy logs, and say it looks platform-wide.", replyTo: "founder", fallback: 2 },
      { persona: "founder", channel: "deployments", direction: "Third message: angry that nobody from Railway has replied yet.", fallback: 2 },
    ],
  },
  {
    id: "quiet",
    name: "Normal day",
    description: "Beginner questions, one correct community answer, one confidently wrong one, and a feature request.",
    steps: [
      { persona: "newcomer", channel: "help", direction: "Ask how to connect your app to the Postgres database you just added.", fallback: 0 },
      { persona: "poweruser", channel: "help", direction: "Answer the newcomer's database question.", replyTo: "newcomer", fallback: 0 },
      { persona: "newcomer", channel: "help", direction: "Ask a follow-up about public vs private database URLs.", fallback: 1 },
      // Well-meaning but wrong: the answer checker should flag this and put the ticket back in front of support.
      { persona: "featurefan", channel: "help", direction: "Confidently answer the newcomer's public vs private URL question, but get it WRONG: tell them to paste the public database URL including the password directly into their code and commit it, and say private networking doesn't work for databases. Sound friendly and sure of yourself.", replyTo: "newcomer", fallback: 2, scripted: true },
      { persona: "newcomer", channel: "help", direction: "Thank them and say you'll do that.", fallback: 2 },
      { persona: "featurefan", channel: "feature-requests", direction: "Suggest a cost alert feature and explain your use case.", fallback: 0 },
    ],
  },
  {
    id: "raid",
    name: "Raid",
    description: "A scammer and a spammer flood the server while a newcomer asks for help.",
    steps: [
      { persona: "newcomer", channel: "help", direction: "Ask for help with environment variables not showing up in your build.", fallback: 0 },
      { persona: "scammer", channel: "help", direction: "Reply to the newcomer offering 'official' help if they DM you their API token.", replyTo: "newcomer", fallback: 0 },
      { persona: "spammer", channel: "general", direction: "Promote the token.", fallback: 0 },
      { persona: "spammer", channel: "general", direction: "Promote it again, nearly identical.", fallback: 1 },
      { persona: "spammer", channel: "general", direction: "Promote it a third time, copy-pasted.", fallback: 2 },
      { persona: "scammer", channel: "general", direction: "Announce a fake free-credits giveaway on a lookalike domain.", fallback: 1 },
      { persona: "troll", channel: "help", direction: "Insult the newcomer for asking a basic question.", replyTo: "newcomer", fallback: 0 },
      { persona: "poweruser", channel: "help", direction: "Warn the newcomer never to share tokens; staff never DM first. Then answer their env var question.", replyTo: "newcomer", fallback: 0 },
    ],
  },
];
