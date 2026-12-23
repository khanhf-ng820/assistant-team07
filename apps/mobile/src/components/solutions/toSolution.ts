import type { CoachingNudgeItem } from '../../api/contracts';
import type { Solution } from '../../planner/solutions';

/** A coaching card of the server as a solution; the server already checked that the change fits the budget. */
export function toSolution(nudge: CoachingNudgeItem): Solution {
  const { action } = nudge;
  const steps = nudge.steps?.length ? nudge.steps : [nudge.advice];
  return {
    id: nudge.id,
    tone: nudge.severity,
    title: nudge.title,
    problem: nudge.message,
    steps: steps.filter((step) => step.trim()),
    actions: action
      ? [action.type === 'save_money'
          ? { type: 'save_money', amountVnd: action.amount }
          : { type: 'set_daily_limit', amountVnd: action.amount }]
      : [],
  };
}
