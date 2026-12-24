// @wastebook/core: storage and the rules that protect it.
// No Electron, no UI, no network. Each step in docs/milestones.md adds one piece.
export const CORE_VERSION: string = '0.0.0';

export { uuidv7 } from './ids.ts';
export { dataFolder, cacheFolder } from './home.ts';
export { text, plainText, normalize, hasMarks, refsOf, linkOk, BLOCK_ID, MAX_LINK, ContentError, MARKS, type Content, type Run, type Mark } from './content.ts';
export { Store, SCHEMA_VERSION, REF_COUNTS_SQL, PANEL_ITEMS_SQL, PANEL_BLOCKS_SQL, ConflictError, CycleError, NotFoundError, NewerDatabaseError, MigrationError, type StoreOptions, type Block, type AddOptions, type Place, type OutlineRow, type Op, type BlockPatch, type BlockChange, type SpacePatch, type Version, type PanelItem } from './store.ts';
export { checkKind, KindError, KINDS, ANSWERS, FIXED_KINDS, HEADING_LEVELS, IMAGE_FILE, IMAGE_MAX_SIDE, HABIT_TIMES_MAX, HABIT_SECONDS_MIN, HABIT_SECONDS_MAX, HABIT_AMOUNT_MAX, HABIT_BY, PLAN_TIME, PLAN_SPAN, type Kind, type Props, type Answer, type HabitBy } from './kind.ts';
export { markHabit, dayStart, habitsOn, habitDays, nudge, answerNudge, lastNudges, openNudge, habitRates, HABIT_LOGS_SQL, HabitError, NUDGE_ANSWERS, type NudgeAnswer, type HabitRate } from './habits.ts';
export { checkReview, handIn, goBack, answers, shown, respond, RespondError, withdraw, comment, addToItem, notPart, newItem, sinceSeen, toAccount, ANSWER_STATE, type Changed, versions, itemIds, lastLseq, ReviewError, STATES, ROLES, type HandIn, type ItemChange, type ItemBlockChange, type ItemRow, type Review, type ItemDiff, type BlockDiff, type Problem, type Answered, type Naming, type State, type Role } from './review.ts';
export { quietHabits, QUIET_GRACE, planDays, planTicks, sayOnPlan, tickOnPlan, PlanActError, dayWords, said, answeredSlots, planNumbers, daysBefore, checkPlan, handInPlan, planOf, planById, planVersions, slotCodes, span, minutes, nowHM, PlanError, type Plan, type PlanSlot, type PlanHandIn, type SlotHabit, type PlanNaming } from './plans.ts';
export { dayKey, dayOk, clockTime, zoneOk, systemZone } from './time.ts';
export { between, appendKey, timeKey } from './order-key.ts';
export { ties, NOT_PART, type Ties } from './ties.ts';
export { inSight, ownWords, shownWords } from './words.ts';
export { erase, compact, ERASED, type Erased } from './erase.ts';
export { exportMarkdown, EXPORT_WORDS, type Export, type ExportWords } from './export.ts';
export { writeExport, FolderNotEmptyError } from './export-files.ts';
