// Tests that make a database as an earlier step left it build a current one
// and take later steps off again. This takes step 19 (migration 12) off: run
// it before the SQL that takes off earlier steps. A later migration adds its
// own here, so every such test keeps working.
export const WITHOUT_STEP_19 = `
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
