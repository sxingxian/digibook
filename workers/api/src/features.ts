import { appSettings } from '@digibook/db';
import type { Context } from 'hono';
import { fail, type AppEnv } from './http';
import { planFor, type PlanState } from './plan';
import { isStaff } from './policy';

/** Features an admin opens one by one (Admin, Settings, New features). All start off. */
export const FEATURES = ['kindle', 'words', 'audio', 'family', 'clubs', 'authors'] as const;
export type Feature = (typeof FEATURES)[number];
export type Access = 'off' | 'staff' | 'plus' | 'everyone';

export const opens = (access: Access | undefined, role: string, plan: Pick<PlanState, 'plus'>) =>
  access === 'everyone' || (access === 'staff' && isStaff(role)) || (access === 'plus' && (plan.plus || isStaff(role)));

export async function featureSettings(c: Context<AppEnv>): Promise<Partial<Record<Feature, Access>>> {
  const [s] = await c.get('db').select({ features: appSettings.features }).from(appSettings).limit(1);
  return s?.features ?? {};
}
/** The names of what this reader can use. */
export async function featuresFor(c: Context<AppEnv>, role: string, plan: PlanState): Promise<Feature[]> {
  const set = await featureSettings(c);
  return FEATURES.filter((f) => opens(set[f], role, plan));
}
/** Whether this organiser's family is open: Plus, and the feature on for them. When Plus ends, sharing waits. */
export async function familyOpen(c: Context<AppEnv>, owner: { id: string; role: string }): Promise<boolean> {
  const plan = await planFor(c.get('db'), owner);
  return plan.plus && (await featuresFor(c, owner.role, plan)).includes('family');
}
/** Stops the request unless this reader has the feature. */
export async function needFeature(c: Context<AppEnv>, feature: Feature) {
  const { user } = c.get('me')!;
  if (!(await featuresFor(c, user.role, await planFor(c.get('db'), user))).includes(feature)) fail(403, 'not_available', 'This is not available on your account yet.');
}
