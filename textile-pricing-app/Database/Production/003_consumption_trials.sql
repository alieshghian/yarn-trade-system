ALTER TABLE ProductionAnalysisVersions ADD COLUMN WorkflowStatus TEXT NOT NULL DEFAULT 'Review'
    CHECK (WorkflowStatus IN ('Review', 'Estimated'));

CREATE TABLE ProductionConsumptionTrials (
    Id INTEGER PRIMARY KEY,
    VersionId INTEGER NOT NULL REFERENCES ProductionAnalysisVersions(Id),
    RequestKey TEXT NOT NULL UNIQUE,
    InputJson TEXT NOT NULL,
    ResultJson TEXT NOT NULL,
    VerifiedBy INTEGER NOT NULL,
    VerifiedAt TEXT NOT NULL
);
CREATE INDEX IX_ProductionConsumptionTrials_Version ON ProductionConsumptionTrials(VersionId, Id DESC);
