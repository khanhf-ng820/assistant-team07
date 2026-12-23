import type { AppIconName } from '../components/AppIcon';
import type { AppAction } from './commands';

export type AppActionType = AppAction['type'];

interface ActionMeta {
  readonly icon: AppIconName;
  /** Changes the budget or ledger, so it is refused while the server's budget is unavailable. */
  readonly writesBudget?: boolean;
  /** Changes no money and is undone the same way it was done, so it happens without a card to confirm. */
  readonly isInstant?: boolean;
  /** Deletes something; the confirm button warns with its colour. */
  readonly isRemoval?: boolean;
  /** Offered on its own card when it is said to the recorder of the + button, which otherwise drafts an entry. */
  readonly spoken?: { readonly title: string; readonly done: string };
}

/** What the screens need to know about each action. A new action does not compile until it is described here. */
export const ACTION_META: Readonly<Record<AppActionType, ActionMeta>> = {
  navigate: { icon: 'route', isInstant: true },
  set_theme: { icon: 'moon', isInstant: true },
  set_bubble: { icon: 'spark', isInstant: true },
  set_goal: { icon: 'target', writesBudget: true },
  set_daily_limit: { icon: 'wallet', writesBudget: true, spoken: { title: 'Đổi hạn mức', done: 'Đã đổi hạn mức' } },
  set_day_limit: { icon: 'clock', writesBudget: true, spoken: { title: 'Đổi hạn mức', done: 'Đã đổi hạn mức' } },
  save_money: { icon: 'piggy', writesBudget: true, spoken: { title: 'Thêm tiền tiết kiệm', done: 'Đã cất vào heo' } },
  withdraw_savings: { icon: 'piggy', writesBudget: true, spoken: { title: 'Rút tiền tiết kiệm', done: 'Đã rút tiền tiết kiệm' } },
  add_plan: { icon: 'calendar', spoken: { title: 'Đặt lịch thu chi', done: 'Đã đặt lịch thu chi' } },
  update_plan: { icon: 'calendar' },
  remove_plan: { icon: 'trash', isRemoval: true },
  add_habit: { icon: 'repeat', spoken: { title: 'Lưu thói quen', done: 'Đã lưu thói quen' } },
  update_habit: { icon: 'repeat' },
  remove_habit: { icon: 'trash', isRemoval: true },
  record: { icon: 'receipt', writesBudget: true },
  remove_entry: { icon: 'trash', writesBudget: true, isRemoval: true },
};
