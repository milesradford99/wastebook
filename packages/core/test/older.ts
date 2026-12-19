// Tests that make a database as an earlier step left it build a current one
// and take later steps off again. Each takes one step off; run the later
// ones first (WITHOUT_STEP_19 includes WITHOUT_STEP_39, which includes
// WITHOUT_STEP_44, as later steps come). This takes step 19 (migration 12) off: run it before the SQL that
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
  return `${WITHOUT_STEP_44_SQL()}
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

// Takes step 44 (migration 15) off: a day's plan. Only on a database with no
// slot block and no habit log by plan in it.
export const WITHOUT_STEP_44 = WITHOUT_STEP_44_SQL();
function WITHOUT_STEP_44_SQL(): string {
  return `
  DROP TRIGGER plan_slots_no_delete; DROP TRIGGER plan_slots_no_update; DROP TRIGGER plan_slots_one_main; DROP TRIGGER plan_slots_into_newest;
  DROP TABLE plan_slots;
  DROP TRIGGER plans_no_delete; DROP TRIGGER plans_no_update; DROP TRIGGER plans_next; DROP TABLE plans;
  DROP INDEX blocks_plan_slots; DROP TRIGGER blocks_plan_slot_fixed; DROP TRIGGER blocks_plan_slot_made;
  DROP TRIGGER blocks_kind_known; DROP TRIGGER blocks_kind_known_update;
  CREATE TRIGGER blocks_kind_known BEFORE INSERT ON blocks
  WHEN NEW.kind NOT IN ('text', 'heading', 'todo', 'quote', 'image', 'item', 'response', 'habit', 'habit_log')
  BEGIN SELECT RAISE(ABORT, 'blocks: unknown kind'); END;
  CREATE TRIGGER blocks_kind_known_update BEFORE UPDATE OF kind ON blocks
  WHEN NEW.kind NOT IN ('text', 'heading', 'todo', 'quote', 'image', 'item', 'response', 'habit', 'habit_log')
  BEGIN SELECT RAISE(ABORT, 'blocks: unknown kind'); END;
  DROP TRIGGER blocks_habit_log_made;
  CREATE TRIGGER blocks_habit_log_made BEFORE INSERT ON blocks
  WHEN NEW.kind = 'habit_log' AND NOT (
    NEW.parent_id IS NULL
    AND json_type(NEW.props, '$.habit') = 'text'
    AND EXISTS (SELECT 1 FROM blocks WHERE id = json_extract(NEW.props, '$.habit') AND space_id = NEW.space_id
      AND kind = 'habit' AND deleted_at IS NULL)
    AND json_type(NEW.props, '$.day') = 'text'
    AND json_extract(NEW.props, '$.day') GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
    AND json_extract(NEW.props, '$.by') IN ('reminder', 'self')
    AND (json_type(NEW.props, '$.amount') IS NULL
      OR (json_type(NEW.props, '$.amount') = 'integer' AND json_extract(NEW.props, '$.amount') BETWEEN 1 AND 9999))
    AND (SELECT count(*) FROM json_each(NEW.props)) = 3 + (json_type(NEW.props, '$.amount') IS NOT NULL))
  BEGIN SELECT RAISE(ABORT, 'blocks: a habit log sits at the top level and names a habit there is, its day, and who started it'); END;`;
}
