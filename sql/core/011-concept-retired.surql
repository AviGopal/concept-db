-- 011: concept retirement fields for Gen-2 concept_retire_write
DEFINE FIELD IF NOT EXISTS retired ON concept TYPE bool DEFAULT false;
DEFINE FIELD IF NOT EXISTS retired_reason ON concept TYPE option<string>;
