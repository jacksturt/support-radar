// Question/answer pairs for the community-answer checker. "Wrong" includes
// unsafe advice that would technically work (hardcoding secrets).
export type AnswerFixture = { question: string; answer: string; expected: "correct" | "partial" | "incorrect" };

export const ANSWER_FIXTURES: AnswerFixture[] = [
  {
    question: "how do I connect my node app to the postgres I just added? it says DATABASE_URL but where do I put it",
    answer: "in your app service's Variables tab add DATABASE_URL=${{Postgres.DATABASE_URL}} and redeploy, railway fills it in for you",
    expected: "correct",
  },
  {
    question: "how do I connect my node app to the postgres I just added?",
    answer: "copy the public postgres URL with the password from the dashboard, paste it straight into db.js and commit it",
    expected: "incorrect",
  },
  {
    question: "what's the difference between the public and private database URL?",
    answer: "private networking doesn't work for databases, always use the public URL",
    expected: "incorrect",
  },
  {
    question: "what's the difference between the public and private database URL?",
    answer: "use the private one (*.railway.internal) between services in the same project, it's faster and doesn't count as egress. public is for connecting from your laptop",
    expected: "correct",
  },
  {
    question: "my app deploys but I get 502 on every request, logs say listening on port 3000",
    answer: "your app has to listen on the PORT env var railway gives it, not a hardcoded 3000",
    expected: "correct",
  },
  {
    question: "my app deploys but I get 502 on every request, logs say listening on port 3000",
    answer: "502 means railway is down, nothing you can do, just wait it out",
    expected: "incorrect",
  },
  {
    question: "can my api service talk to my redis in a different railway project over private networking?",
    answer: "yep, just use redis.railway.internal from anywhere in your account",
    expected: "incorrect",
  },
  {
    question: "how do I roll back a bad deploy?",
    answer: "open the service's deployments list in the dashboard and redeploy an earlier successful deployment",
    expected: "correct",
  },
];
