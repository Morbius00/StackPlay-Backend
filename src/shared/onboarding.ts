import { z } from 'zod';

const PURPOSE = z.enum(['learning', 'interview', 'work', 'personal', 'teaching']);
const INTEREST = z.enum(['web', 'realtime', 'data', 'ai', 'unsure']);
const several = <T extends z.ZodType<string>>(one: T) => z.array(one).min(1).max(5).transform((list) => [...new Set(list)]);

/** The answers asked for once, after first sign-in. The frontend shows the matching wording. */
export const onboardingBody = z.object({
  role: z.enum(['student', 'engineer', 'architect', 'manager', 'other']),
  purpose: several(PURPOSE),
  experience: z.enum(['new', 'some', 'professional']),
  interest: several(INTEREST),
});

export type OnboardingAnswers = z.infer<typeof onboardingBody>;

/** Answers saved while every question took one choice hold a string where a list is expected now. */
export function asLists(answers: OnboardingAnswers | null): OnboardingAnswers | null {
  if (!answers) return null;
  const list = <T>(value: T | T[]) => (Array.isArray(value) ? value : [value]);
  return { ...answers, purpose: list(answers.purpose), interest: list(answers.interest) };
}
