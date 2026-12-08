import { createV1Seed } from "../../app/features/jobs/testing/job.fixtures";

export const actorCookie = "omega_jobs_mock_actor";
export const exampleAccounts = createV1Seed().accounts;
const byAlias = new Map(exampleAccounts.map(account => [account.username, account]));

export function findExampleAccount(alias: string) {
  return byAlias.get(alias);
}

export function selectedAccount(cookies: string) {
  const choices = cookies.split(";").map(part => part.trim())
    .filter(part => part.split("=", 1)[0] === actorCookie);
  if (choices.length !== 1) return undefined;
  return findExampleAccount(choices[0].slice(actorCookie.length + 1));
}

export function exampleAccountCookie(alias: string) {
  return `${actorCookie}=${alias}; SameSite=Strict; Path=/${alias ? "" : "; Max-Age=0"}`;
}
