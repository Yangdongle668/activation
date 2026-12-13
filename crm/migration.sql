CREATE TABLE youjian_open_events (
 seq BIGSERIAL PRIMARY KEY,
 owner VARCHAR(64) NOT NULL,
 id VARCHAR(32) NOT NULL,
 stamp BIGINT NOT NULL,
 signal VARCHAR(16) NOT NULL CHECK (signal IN ('unconfirmed','proxy','prefetch','scanner')),
 bucket INTEGER NOT NULL,
 UNIQUE(owner,id,signal,bucket)
);
CREATE INDEX youjian_feed ON youjian_open_events(owner,seq);
CREATE INDEX youjian_retention ON youjian_open_events(stamp);
