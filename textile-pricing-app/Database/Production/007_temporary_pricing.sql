CREATE TABLE ProductionTemporaryPricing (
    Id INTEGER PRIMARY KEY,
    DraftId INTEGER NOT NULL REFERENCES ProductionProducts(Id) ON DELETE CASCADE,
    RuleKey TEXT NOT NULL,
    MaterialId INTEGER NOT NULL,
    Quantity TEXT NOT NULL,
    UNIQUE(DraftId, RuleKey)
);
