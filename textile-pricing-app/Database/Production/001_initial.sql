CREATE TABLE ProductionProducts (
    Id INTEGER PRIMARY KEY,
    LegacyRecipeId INTEGER UNIQUE,
    Code TEXT NOT NULL COLLATE NOCASE UNIQUE
);
CREATE TABLE ProductionYarnRequests (
    Id INTEGER PRIMARY KEY,
    Description TEXT NOT NULL,
    RequestedBy INTEGER NOT NULL,
    RequestedAt TEXT NOT NULL
);
CREATE TABLE ProductionYarns (
    Id INTEGER PRIMARY KEY,
    RequestId INTEGER NOT NULL UNIQUE REFERENCES ProductionYarnRequests(Id),
    MaterialId INTEGER NOT NULL,
    Name TEXT NOT NULL,
    YarnType TEXT NOT NULL,
    CountSystem TEXT NOT NULL,
    CountValue TEXT NOT NULL,
    Plies INTEGER NOT NULL,
    SinglePlyCount INTEGER NOT NULL,
    ApprovedBy INTEGER NOT NULL,
    ApprovedAt TEXT NOT NULL
);
CREATE TABLE ProductionAnalysisVersions (
    Id INTEGER PRIMARY KEY,
    ProductId INTEGER NOT NULL REFERENCES ProductionProducts(Id),
    Version INTEGER NOT NULL,
    InputJson TEXT NOT NULL,
    EstimateJson TEXT,
    Source TEXT NOT NULL CHECK(Source = 'theoretical'),
    SavedBy INTEGER NOT NULL,
    SavedAt TEXT NOT NULL,
    UNIQUE(ProductId, Version)
);
CREATE TABLE ProductionWarpBeams (
    VersionId INTEGER NOT NULL REFERENCES ProductionAnalysisVersions(Id),
    Slot TEXT NOT NULL,
    Ends INTEGER,
    PRIMARY KEY(VersionId, Slot)
);
CREATE TABLE ProductionWarpSteps (
    VersionId INTEGER NOT NULL,
    Slot TEXT NOT NULL,
    Position INTEGER NOT NULL,
    YarnId INTEGER REFERENCES ProductionYarns(Id),
    Repeats INTEGER,
    ExtraPercent TEXT NOT NULL,
    PRIMARY KEY(VersionId, Slot, Position),
    FOREIGN KEY(VersionId, Slot) REFERENCES ProductionWarpBeams(VersionId, Slot)
);
CREATE TABLE ProductionWeftSteps (
    VersionId INTEGER NOT NULL REFERENCES ProductionAnalysisVersions(Id),
    Position INTEGER NOT NULL,
    YarnId INTEGER REFERENCES ProductionYarns(Id),
    Repeats INTEGER,
    PRIMARY KEY(VersionId, Position)
);
