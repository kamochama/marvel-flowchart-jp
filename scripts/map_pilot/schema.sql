CREATE TABLE works (
    work_id TEXT PRIMARY KEY,
    title_ja TEXT NOT NULL,
    year INTEGER,
    release_label TEXT
);
CREATE TABLE lanes (
    lane_id TEXT PRIMARY KEY,
    label_ja TEXT NOT NULL,
    entry_work_id TEXT NOT NULL REFERENCES works
);
CREATE TABLE lane_works (
    lane_id TEXT NOT NULL REFERENCES lanes,
    position INTEGER NOT NULL CHECK (position >= 0),
    work_id TEXT NOT NULL UNIQUE REFERENCES works,
    PRIMARY KEY (lane_id, position)
);
CREATE TABLE relations (
    relation_id TEXT PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN ('sequel', 'crossover', 'assembly', 'series', 'story', 'lore', 'side_story', 'bridge', 'spinoff', 'callback', 'character_link')),
    source_work_id TEXT REFERENCES works,
    target_work_id TEXT NOT NULL REFERENCES works,
    source_continuity_id TEXT,
    destination_continuity_id TEXT,
    entity_id TEXT,
    CHECK (
        (kind <> 'crossover' AND source_work_id IS NOT NULL AND source_continuity_id IS NULL
            AND destination_continuity_id IS NULL AND entity_id IS NULL)
        OR
        (kind = 'crossover' AND source_work_id IS NULL AND source_continuity_id IS NOT NULL
            AND destination_continuity_id IS NOT NULL AND entity_id IS NOT NULL)
    )
);
CREATE TABLE relation_facts (
    relation_id TEXT NOT NULL REFERENCES relations,
    fact_table TEXT NOT NULL,
    fact_id TEXT NOT NULL,
    role TEXT NOT NULL,
    verification_status TEXT NOT NULL,
    sources_json TEXT NOT NULL,
    reviews_json TEXT NOT NULL,
    PRIMARY KEY (relation_id, fact_table, fact_id, role)
);
CREATE TABLE edges (
    edge_id TEXT PRIMARY KEY,
    source_work_id TEXT NOT NULL REFERENCES works,
    target_work_id TEXT NOT NULL REFERENCES works,
    kind TEXT NOT NULL CHECK (kind IN ('sequel', 'crossover', 'assembly', 'series', 'story', 'lore', 'side_story', 'bridge', 'spinoff', 'callback', 'character_link')),
    relation_id TEXT NOT NULL REFERENCES relations,
    explanation_ja TEXT NOT NULL,
    anchor_note_ja TEXT NOT NULL,
    CHECK (source_work_id <> target_work_id)
);
CREATE TABLE watch_guidance (
    target_work_id TEXT NOT NULL REFERENCES works,
    lane_id TEXT NOT NULL REFERENCES lanes,
    role TEXT NOT NULL CHECK (role IN ('continue_series', 'optional_context')),
    note_ja TEXT NOT NULL,
    PRIMARY KEY (target_work_id, lane_id)
);
CREATE TABLE inventory (
    kind TEXT NOT NULL,
    id TEXT NOT NULL,
    disposition TEXT NOT NULL CHECK (disposition IN ('from_existing_fact', 'editorial', 'unmapped')),
    note_ja TEXT NOT NULL,
    status TEXT,
    PRIMARY KEY (kind, id)
);
