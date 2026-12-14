// Tests that make a database as an earlier step left it build a current one
// and take later steps off again. Each takes one step off; run the later
// ones first (WITHOUT_STEP_19 includes WITHOUT_STEP_39, as later steps
// come). This takes step 19 (migration 12) off: run it before the SQL that
// takes off earlier steps. A later migration adds its
// own here, so every such test keeps working.
export const WITHOUT_STEP_19 = `${WITHOUT_STEP_39_SQL()}
  DROP TRIGGER blocks_kind_known; DROP TRIGGER blocks_kind_known_update; DROP TRIGGER blocks_fixed_kinds;
  DROP TRIGGER blocks_item_made; DROP TRIGGER blocks_response_made;
  DROP TABLE surfacings; DROP TABLE item_blocks; DROP TABLE items; DROP TABLE versions;`;

// Takes step 23 (migration 13) off: a response's props back to fixed for good.
export const WITHOUT_STEP_23 = `
  DROP TRIGGER blocks_fixed_kinds;
  CREATE TRIGGER blocks_fixed_kinds BEFORE UPDATE OF kind, props ON blocks
  WHEN (OLD.kind IN ('item', 'response') OR NEW.kind IN ('item', 'response'))
    AND (NEW.kind IS NOT OLD.kind OR NEW.props IS NOT OLD.props)
  BEGIN SELECT RAISE(ABORT, 'blocks: an item block or a response stays as it was made; delete it instead'); END;`;

// Takes step 39 (migration 14) off: micro-habits. Only on a database with no
// habit or habit log in it (the kinds it knew were the seven before).
export const WITHOUT_STEP_39 = WITHOUT_STEP_39_SQL();
function WITHOUT_STEP_39_SQL(): string {
  return `
  DROP TRIGGER habit_nudges_no_delete; DROP TRIGGER habit_nudges_no_update; DROP TRIGGER habit_nudges_answer; DROP TABLE habit_nudges;
  DROP INDEX blocks_habit_logs; DROP TRIGGER blocks_habit_log_fixed; DROP TRIGGER blocks_habit_log_made;
  DROP TRIGGER blocks_kind_known; DROP TRIGGER blocks_kind_known_update;
  CREATE TRIGGER blocks_kind_known BEFORE INSERT ON blocks
  WHEN NEW.kind NOT IN ('text', 'heading', 'todo', 'quote', 'image', 'item', 'response')
  BEGIN SELECT RAISE(ABORT, 'blocks: unknown kind'); END;
  CREATE TRIGGER blocks_kind_known_update BEFORE UPDATE OF kind ON blocks
  WHEN NEW.kind NOT IN ('text', 'heading', 'todo', 'quote', 'image', 'item', 'response')
  BEGIN SELECT RAISE(ABORT, 'blocks: unknown kind'); END;`;
}
