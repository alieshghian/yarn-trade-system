CREATE TABLE IF NOT EXISTS CatalogServiceCodes (
    Code INTEGER PRIMARY KEY AUTOINCREMENT CHECK (Code >= 11),
    MaterialId INTEGER NOT NULL UNIQUE REFERENCES Materials(Id) ON DELETE CASCADE
);

INSERT INTO sqlite_sequence (name, seq)
SELECT 'CatalogServiceCodes', 10
WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'CatalogServiceCodes');

INSERT INTO CatalogServiceCodes (MaterialId)
SELECT m.Id FROM Materials m
WHERE trim(m.Kind) = 'خدمت'
  AND NOT EXISTS (SELECT 1 FROM CatalogServiceCodes c WHERE c.MaterialId = m.Id)
ORDER BY m.Id DESC;

CREATE TRIGGER IF NOT EXISTS CatalogServiceCodeAfterInsert
AFTER INSERT ON Materials
WHEN trim(NEW.Kind) = 'خدمت'
BEGIN
    INSERT INTO CatalogServiceCodes (MaterialId) VALUES (NEW.Id);
END;

CREATE TRIGGER IF NOT EXISTS CatalogServiceCodeAfterKindChange
AFTER UPDATE OF Kind ON Materials
WHEN trim(NEW.Kind) = 'خدمت'
  AND NOT EXISTS (SELECT 1 FROM CatalogServiceCodes WHERE MaterialId = NEW.Id)
BEGIN
    INSERT INTO CatalogServiceCodes (MaterialId) VALUES (NEW.Id);
END;
