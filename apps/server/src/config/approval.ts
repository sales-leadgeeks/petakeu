import { envFlag } from './env-flag';

/** On unless switched off: whoever brings figures in does not also approve them, as long as there is another administrator. */
export function approvalNeedsSecondPerson(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.APPROVAL_BY_SECOND_PERSON?.trim() ? envFlag('APPROVAL_BY_SECOND_PERSON', env) : true;
}
