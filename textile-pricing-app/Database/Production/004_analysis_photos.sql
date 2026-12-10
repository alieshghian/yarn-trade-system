CREATE TABLE ProductionAnalysisPhotos (
    Id INTEGER PRIMARY KEY,
    VersionId INTEGER NOT NULL REFERENCES ProductionAnalysisVersions(Id) ON DELETE CASCADE,
    ContentType TEXT NOT NULL,
    Content BLOB NOT NULL
);
CREATE INDEX IX_ProductionAnalysisPhotos_VersionId ON ProductionAnalysisPhotos(VersionId);
