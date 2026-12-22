-- Small key/value settings kept by the Worker itself.
-- rules_version: version of the classification rules the stored events were last classified with. Left
-- empty here on purpose, so that a Worker with newer rules reclassifies the events already stored.
CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
