-- iCord Profiles database (Cloudflare D1). Safe to run again: only creates what's missing.
CREATE TABLE IF NOT EXISTS profiles (
    id TEXT PRIMARY KEY,          -- Discord user id
    updated INTEGER NOT NULL,     -- ms since 1970
    data TEXT NOT NULL            -- Custom Profile settings (JSON); images as "img:<sha256>"
);
CREATE TABLE IF NOT EXISTS images (
    owner TEXT NOT NULL,          -- Discord user id
    hash TEXT NOT NULL,           -- sha256 of the data: URL
    data TEXT NOT NULL,           -- data: URL
    PRIMARY KEY (owner, hash)
);
CREATE TABLE IF NOT EXISTS config (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
