ALTER TABLE ProductRecipes ADD COLUMN ProductionBomStem TEXT;
ALTER TABLE ProductRecipes ADD COLUMN ProductionBomRootId INTEGER REFERENCES ProductRecipes(Id);
ALTER TABLE ProductRecipes ADD COLUMN ProductionBomNumber INTEGER CHECK (ProductionBomNumber BETWEEN 1 AND 9);
CREATE UNIQUE INDEX IX_ProductRecipes_ProductionBomNumber
    ON ProductRecipes(ProductionBomRootId, ProductionBomNumber)
    WHERE ProductionBomRootId IS NOT NULL;
