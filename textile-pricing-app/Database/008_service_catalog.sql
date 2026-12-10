CREATE TABLE IF NOT EXISTS CatalogServiceDefinitions (
    MaterialId INTEGER PRIMARY KEY REFERENCES Materials(Id) ON DELETE CASCADE,
    ServiceType TEXT NOT NULL,
    IsLegacy INTEGER NOT NULL CHECK (IsLegacy IN (0, 1))
);
